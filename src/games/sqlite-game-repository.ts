import { Database } from 'better-sqlite3'
import { BuzzerAssignment } from "./buzzer-assignment.interface";
import { BuzzerSub, buzzerSubOf } from "./buzzer-sub";
import { GameId, gameIdOf } from "./game-id";
import { GamePilotRepository, PilotedGame, BuzzerParticipant, ParticipantScore, QuestionResult, SavedResult } from "./game-pilot-repository.interface";
import { GameRepository } from "./game-repository.interface";
import { GameRecoveryRepository, InterruptedGame } from "./game-recovery-repository.interface";
import { Game } from "./game.interface";
import { GameStatus, TransitionTarget } from "./game-status.interface";
import { InvalidTransitionError } from "./invalid-transition-error";
import { NotFoundError } from "../common/not-found-error";
import { QuestionId, questionIdOf } from "../questions/question-id";
import { GameResultsReader, SavedAnswer } from "./game-results-reader.interface";
import { QuizId, quizIdOf } from "../quizzes/quiz-id";
import { ParticipantOrder, participantOrderOf } from "./participant-order";
import { isAnswerValue } from "./question-answers";
import { RecordedAnswer, recordedAnswerOf } from "./recorded-answer";
import { pageOffset } from "../common/page-offset";

// An active game is one that is neither COMPLETED nor IN_ERROR (decision #117).
const IS_ACTIVE = "GAM_STATUS NOT IN ('COMPLETED', 'IN_ERROR')";

// The statuses in which a game is in the middle of a question (US-019 CA-1).
const INTERRUPTED: readonly GameStatus[] = ["QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"];

// The statuses that a game can leave for each status set by transition() (US-010 CA-25 to CA-29, US-011 CA-1, US-012 CA-1). The other three are set by a write of their own.
const STATUSES_BEFORE: Record<TransitionTarget, readonly GameStatus[]> = {
    QUESTION_TITLE: ["OPEN"],
    QUESTION_OPEN: ["OPEN", "QUESTION_TITLE", "QUESTION_BUZZED"],
    QUESTION_BUZZED: ["QUESTION_OPEN"],
    COMPLETED: ["OPEN", "QUESTION_CLOSED"],
    IN_ERROR: ["PENDING", "OPEN", ...INTERRUPTED]
};

// What GAA_ANSWER holds for the winner of a SPEED question, which has no letter to give (US-012 CA-27).
const SPEED_WIN = "SPEED_WIN";

// The identifiers of a game row: the only place where the ids read from the base become a GameId and a QuizId.
interface GameIdentifiersRow {
    GAM_ID: string;
    GAM_QUIZ_ID: string;
}

function identifiersOf(row: GameIdentifiersRow): { id: GameId, quiz_id: QuizId } {
    return { id: gameIdOf(row.GAM_ID), quiz_id: quizIdOf(row.GAM_QUIZ_ID) };
}

interface GameRow extends GameIdentifiersRow {
    GAM_STATUS: GameStatus;
    GAM_CREATED_AT: string;
    GAM_LAST_UPDATED_AT: string | null;
}

interface PilotedGameRow extends GameIdentifiersRow {
    GAM_STATUS: GameStatus;
    GAM_CURRENT_QUESTION_INDEX: number;
}

interface ParticipantRow {
    GPA_ORDER: number;
    GPA_NAME: string;
}

// A participant with its score as the database gives it: the subject of its buzzer is read as a string.
type ParticipantScoreRow = Omit<ParticipantScore, "order" | "buzzer_sub"> & { order: number, buzzer_sub: string | null };

interface SavedAnswerRow {
    GAA_QUESTION_ID: string;
    GAA_PARTICIPANT_ORDER: number;
    GAA_ANSWER: string | null;
    GAA_TIME_MS: number;
    GAA_POINTS_EARNED: number;
    GAA_CUMULATIVE_SCORE: number;
}

interface SavedResultRow {
    GAA_ANSWER: string | null;
    GAA_POINTS_EARNED: number;
}

export class SqliteGameRepository implements GameRepository, GamePilotRepository, GameResultsReader, GameRecoveryRepository {
    private db: Database;

    constructor(db: Database) {
        this.db = db;
        this.createTablesIfNotExist();
    }

    insertIfNoActiveGame(game: Game): boolean {
        return this.db.transaction(() => {
            if (this.hasActiveGame()) {
                return false;
            }
            this.db.prepare("INSERT INTO T_GAME_GAM (GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT, GAM_LAST_UPDATED_AT) VALUES (?, ?, ?, ?, ?)")
                .run(game.id, game.quiz_id, game.status, game.created_at, game.last_updated_at);
            this.insertParticipants(game.id, game.participants);
            return true;
        })();
    }

    getById(id: GameId): Game | undefined {
        const row = this.db.prepare("SELECT GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT, GAM_LAST_UPDATED_AT FROM T_GAME_GAM WHERE GAM_ID = ?").get(id) as GameRow | undefined;
        return row === undefined ? undefined : this.toGame(row);
    }

    getAll(page: number, limit: number): Game[] {
        const rows = this.db.prepare("SELECT GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CREATED_AT, GAM_LAST_UPDATED_AT FROM T_GAME_GAM ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT ? OFFSET ?")
            .all(limit, pageOffset(page, limit)) as GameRow[];
        return rows.map(row => this.toGame(row));
    }

    start(id: GameId, startedAt: string, assignments: BuzzerAssignment[]): void {
        this.db.transaction(() => {
            this.changeStatus(id, ["PENDING"], "OPEN", startedAt);
            const assign = this.db.prepare("UPDATE T_GAME_PARTICIPANT_GPA SET GPA_BUZZER_SUB = ? WHERE GPA_GAME_ID = ? AND GPA_ORDER = ?");
            assignments.forEach(assignment => assign.run(assignment.sub, id, assignment.order));
        })();
    }

    replaceParticipants(id: GameId, participants: Game["participants"], updatedAt: string): void {
        this.db.transaction(() => {
            this.db.prepare("DELETE FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ?").run(id);
            this.insertParticipants(id, participants);
            this.db.prepare("UPDATE T_GAME_GAM SET GAM_LAST_UPDATED_AT = ? WHERE GAM_ID = ?").run(updatedAt, id);
        })();
    }

    // The participants renamed are removed, then written again with their new names: SQLite judges the unique name of the game row by row, an exchange
    // of two names would fail one update at a time.
    renameParticipants(id: GameId, participants: Game["participants"], updatedAt: string): void {
        this.db.transaction(() => {
            const remove = this.db.prepare("DELETE FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ? AND GPA_ORDER = ?");
            participants.forEach(participant => remove.run(id, participant.order));
            this.insertParticipants(id, participants);
            this.db.prepare("UPDATE T_GAME_GAM SET GAM_LAST_UPDATED_AT = ? WHERE GAM_ID = ?").run(updatedAt, id);
        })();
    }

    delete(id: GameId): boolean {
        return this.db.prepare("DELETE FROM T_GAME_GAM WHERE GAM_ID = ?").run(id).changes > 0;
    }

    hasGameOf(quizId: QuizId): boolean {
        return this.db.prepare("SELECT EXISTS (SELECT 1 FROM T_GAME_GAM WHERE GAM_QUIZ_ID = ?)").pluck().get(quizId) === 1;
    }

    hasActiveGameOf(quizId: QuizId): boolean {
        return this.db.prepare(`SELECT EXISTS (SELECT 1 FROM T_GAME_GAM WHERE GAM_QUIZ_ID = ? AND ${IS_ACTIVE})`).pluck().get(quizId) === 1;
    }

    isInActiveGame(questionId: QuestionId): boolean {
        return this.db.prepare(`SELECT EXISTS (SELECT 1 FROM T_GAME_GAM JOIN T_QUIZ_QUESTION_QQN ON QQN_QUIZ_ID = GAM_QUIZ_ID WHERE QQN_QUESTION_ID = ? AND ${IS_ACTIVE})`).pluck().get(questionId) === 1;
    }

    hasAnswerFor(questionId: QuestionId): boolean {
        return this.db.prepare("SELECT EXISTS (SELECT 1 FROM T_GAME_ANSWER_GAA WHERE GAA_QUESTION_ID = ?)").pluck().get(questionId) === 1;
    }

    count(): number {
        return this.db.prepare("SELECT COUNT(GAM_ID) FROM T_GAME_GAM").pluck().get() as number;
    }

    getActive(): PilotedGame | undefined {
        return this.readPilotedGame(`WHERE ${IS_ACTIVE}`);
    }

    getLast(): PilotedGame | undefined {
        return this.readPilotedGame("ORDER BY GAM_CREATED_AT DESC, GAM_ID DESC LIMIT 1");
    }

    getInterrupted(): InterruptedGame | undefined {
        return this.readPilotedGame(`WHERE GAM_STATUS IN (${placeholdersFor(INTERRUPTED)})`, ...INTERRUPTED);
    }

    // The game keeps the index of its current question: a question that was being played is played again, and a closed one is not, whether or not it saved answers
    // (a SPEED question that nobody won saves none).
    reopen(id: GameId, updatedAt: string): number {
        return this.db.transaction(() => {
            const game = this.readPilotedGame("WHERE GAM_ID = ?", id) as PilotedGame;
            const index = game.current_question_index + (game.status === "QUESTION_CLOSED" ? 1 : 0);
            this.openAt(id, INTERRUPTED, index, updatedAt);
            return index;
        })();
    }

    // The first game that the clause leaves, as the pilot reads it: the only place where the index of the current question is read.
    private readPilotedGame(clause: string, ...parameters: string[]): PilotedGame | undefined {
        const row = this.db.prepare(`SELECT GAM_ID, GAM_QUIZ_ID, GAM_STATUS, GAM_CURRENT_QUESTION_INDEX FROM T_GAME_GAM ${clause}`).get(...parameters) as PilotedGameRow | undefined;
        return row === undefined ? undefined : { ...identifiersOf(row), status: row.GAM_STATUS, current_question_index: row.GAM_CURRENT_QUESTION_INDEX };
    }

    transition(id: GameId, status: TransitionTarget, updatedAt: string): void {
        this.changeStatus(id, STATUSES_BEFORE[status], status, updatedAt);
    }

    moveToQuestion(id: GameId, index: number, updatedAt: string): void {
        this.openAt(id, ["QUESTION_CLOSED"], index, updatedAt);
    }

    private openAt(id: GameId, from: readonly GameStatus[], index: number, updatedAt: string): void {
        this.db.transaction(() => {
            this.changeStatus(id, from, "OPEN", updatedAt);
            this.db.prepare("UPDATE T_GAME_GAM SET GAM_CURRENT_QUESTION_INDEX = ? WHERE GAM_ID = ?").run(index, id);
        })();
    }

    // The only place where the status of a game changes: the UPDATE itself leaves a game that is not in one of the statuses given as it is.
    private changeStatus(id: GameId, from: readonly GameStatus[], to: GameStatus, updatedAt: string): void {
        const { changes } = this.db.prepare(`UPDATE T_GAME_GAM SET GAM_STATUS = ?, GAM_LAST_UPDATED_AT = ? WHERE GAM_ID = ? AND GAM_STATUS IN (${placeholdersFor(from)})`)
            .run(to, updatedAt, id, ...from);
        if (changes === 0) {
            throw this.refusalOf(id, to);
        }
    }

    private refusalOf(id: GameId, to: GameStatus): InvalidTransitionError | NotFoundError {
        const current = this.db.prepare("SELECT GAM_STATUS FROM T_GAME_GAM WHERE GAM_ID = ?").pluck().get(id) as GameStatus | undefined;
        return current === undefined ? new NotFoundError() : new InvalidTransitionError(current, to);
    }

    participantOfBuzzer(gameId: GameId, sub: BuzzerSub): BuzzerParticipant | undefined {
        const row = this.db.prepare("SELECT GPA_ORDER, GPA_NAME FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ? AND GPA_BUZZER_SUB = ?").get(gameId, sub) as ParticipantRow | undefined;
        return row === undefined ? undefined : { order: participantOrderOf(row.GPA_ORDER), name: row.GPA_NAME };
    }

    participantScores(gameId: GameId): ParticipantScore[] {
        const rows = this.db.prepare(`SELECT GPA_ORDER AS "order", GPA_NAME AS name, GPA_BUZZER_SUB AS buzzer_sub, COALESCE(SUM(GAA_POINTS_EARNED), 0) AS score,
            COALESCE(SUM(GAA_TIME_MS), 0) AS total_time_ms FROM T_GAME_PARTICIPANT_GPA
            LEFT JOIN T_GAME_ANSWER_GAA ON GAA_GAME_ID = GPA_GAME_ID AND GAA_PARTICIPANT_ORDER = GPA_ORDER
            WHERE GPA_GAME_ID = ? GROUP BY GPA_ORDER ORDER BY GPA_ORDER`).all(gameId) as ParticipantScoreRow[];
        return rows.map(row => ({ ...row, order: participantOrderOf(row.order), buzzer_sub: row.buzzer_sub === null ? null : buzzerSubOf(row.buzzer_sub) }));
    }

    answersOf(gameId: GameId): SavedAnswer[] {
        const rows = this.db.prepare(`SELECT GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS, GAA_POINTS_EARNED, GAA_CUMULATIVE_SCORE FROM T_GAME_ANSWER_GAA
            WHERE GAA_GAME_ID = ? ORDER BY GAA_PARTICIPANT_ORDER`).all(gameId) as SavedAnswerRow[];
        return rows.map(row => ({
            question_id: questionIdOf(row.GAA_QUESTION_ID), participant_order: participantOrderOf(row.GAA_PARTICIPANT_ORDER), answer: recordedAnswerOfColumn(row.GAA_ANSWER),
            time_ms: row.GAA_TIME_MS, points_earned: row.GAA_POINTS_EARNED, cumulative_score: row.GAA_CUMULATIVE_SCORE
        }));
    }

    currentQuestionIndexOf(gameId: GameId): number {
        return this.readPilotedGame("WHERE GAM_ID = ?", gameId)?.current_question_index as number;
    }

    savedResultOf(gameId: GameId, questionId: QuestionId, participantOrder: ParticipantOrder): SavedResult {
        const row = this.db.prepare(`SELECT GAA_ANSWER, GAA_POINTS_EARNED FROM T_GAME_ANSWER_GAA
            WHERE GAA_GAME_ID = ? AND GAA_QUESTION_ID = ? AND GAA_PARTICIPANT_ORDER = ?`).get(gameId, questionId, participantOrder) as SavedResultRow | undefined;
        return row === undefined ? { answer: { kind: "none" }, points_earned: 0 } : { answer: recordedAnswerOfColumn(row.GAA_ANSWER), points_earned: row.GAA_POINTS_EARNED };
    }

    closeQuestion(gameId: GameId, results: QuestionResult[], closedAt: string): void {
        this.db.transaction(() => {
            // First, so that a question already closed is refused as such, and not by the unique answer of its participants.
            this.changeStatus(gameId, ["QUESTION_OPEN", "QUESTION_BUZZED"], "QUESTION_CLOSED", closedAt);
            const insert = this.db.prepare(`INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_ANSWER, GAA_TIME_MS,
                GAA_POINTS_EARNED, GAA_CUMULATIVE_SCORE, GAA_CREATED_AT) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
            results.forEach(result => insert.run(result.id, gameId, result.question_id, result.participant_order, columnOf(result.answer), result.time_ms,
                result.points_earned, result.cumulative_score, closedAt));
        })();
    }

    private toGame(row: GameRow): Game {
        const participants = this.db.prepare("SELECT GPA_ORDER, GPA_NAME FROM T_GAME_PARTICIPANT_GPA WHERE GPA_GAME_ID = ? ORDER BY GPA_ORDER").all(row.GAM_ID) as ParticipantRow[];
        return {
            ...identifiersOf(row), status: row.GAM_STATUS, created_at: row.GAM_CREATED_AT, last_updated_at: row.GAM_LAST_UPDATED_AT,
            participants: participants.map(participant => ({ order: participant.GPA_ORDER, name: participant.GPA_NAME }))
        };
    }

    private insertParticipants(gameId: GameId, participants: Game["participants"]): void {
        const insertParticipant = this.db.prepare("INSERT INTO T_GAME_PARTICIPANT_GPA (GPA_GAME_ID, GPA_NAME, GPA_ORDER) VALUES (?, ?, ?)");
        participants.forEach(participant => insertParticipant.run(gameId, participant.name, participant.order));
    }

    private hasActiveGame(): boolean {
        const count = this.db.prepare(`SELECT COUNT(GAM_ID) FROM T_GAME_GAM WHERE ${IS_ACTIVE}`).pluck().get() as number;
        return count > 0;
    }

    private createTablesIfNotExist() {
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_GAME_GAM
(
    GAM_ID                      TEXT PRIMARY KEY,
    GAM_QUIZ_ID                 TEXT NOT NULL REFERENCES T_QUIZ_QUZ (QUZ_ID),
    GAM_STATUS                  TEXT NOT NULL DEFAULT 'PENDING'
                                    CHECK (GAM_STATUS IN (
                                        'PENDING',
                                        'OPEN',
                                        'QUESTION_TITLE',
                                        'QUESTION_OPEN',
                                        'QUESTION_BUZZED',
                                        'QUESTION_CLOSED',
                                        'COMPLETED',
                                        'IN_ERROR'
                                    )),
    GAM_CURRENT_QUESTION_INDEX  INTEGER NOT NULL DEFAULT 0,
    GAM_CREATED_AT              TEXT NOT NULL,
    GAM_LAST_UPDATED_AT         TEXT DEFAULT NULL
)`).run();
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_GAME_PARTICIPANT_GPA
(
    GPA_GAME_ID    TEXT    NOT NULL REFERENCES T_GAME_GAM (GAM_ID) ON DELETE CASCADE,
    GPA_NAME       TEXT    NOT NULL,
    GPA_ORDER      INTEGER NOT NULL CHECK (GPA_ORDER BETWEEN 1 AND 10),
    GPA_BUZZER_SUB TEXT    DEFAULT NULL,
    PRIMARY KEY (GPA_GAME_ID, GPA_ORDER),
    UNIQUE (GPA_GAME_ID, GPA_NAME),
    UNIQUE (GPA_GAME_ID, GPA_BUZZER_SUB)
)`).run();
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_GAME_ANSWER_GAA
(
    GAA_ID                TEXT    PRIMARY KEY,
    GAA_GAME_ID           TEXT    NOT NULL REFERENCES T_GAME_GAM (GAM_ID) ON DELETE CASCADE,
    GAA_QUESTION_ID       TEXT    NOT NULL REFERENCES T_QUESTION_QST (QST_ID),
    GAA_PARTICIPANT_ORDER INTEGER NOT NULL,
    GAA_ANSWER            TEXT    DEFAULT NULL,
    GAA_TIME_MS           INTEGER NOT NULL,
    GAA_POINTS_EARNED     INTEGER NOT NULL DEFAULT 0,
    GAA_CUMULATIVE_SCORE  INTEGER NOT NULL DEFAULT 0,
    GAA_CREATED_AT        TEXT    NOT NULL,
    UNIQUE (GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER)
)`).run();
    }
}

function placeholdersFor(values: readonly unknown[]): string {
    return values.map(() => "?").join(", ");
}

// GAA_ANSWER for the answer recorded: the letter, SPEED_WIN, or NULL for no answer.
function columnOf(answer: RecordedAnswer): string | null {
    switch (answer.kind) {
        case "letter":
            return answer.letter;
        case "speed_win":
            return SPEED_WIN;
        case "none":
            return null;
    }
}

// The answer recorded that GAA_ANSWER holds; any other value is refused, the hub never saves it (decision #236).
function recordedAnswerOfColumn(column: string | null): RecordedAnswer {
    if (column === SPEED_WIN) {
        return { kind: "speed_win" };
    }
    if (column === null || isAnswerValue(column)) {
        return recordedAnswerOf(column);
    }
    throw new Error(`Unreadable answer saved: ${JSON.stringify(column)}`);
}
