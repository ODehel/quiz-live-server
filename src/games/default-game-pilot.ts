import { Clock } from "../common/clock.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { BuzzerUsernames } from "./buzzer-usernames.interface";
import { BuzzerSub, BuzzingBuzzer } from "./buzzer-sub";
import { ConnectedBuzzers } from "./connected-buzzers.interface";
import { isCorrectMcqAnswer, isCorrectSpeedAnswer } from "./correct-answer";
import { GameId } from "./game-id";
import { GameMemory } from "./game-memory.interface";
import { AdminGameState, AnnouncedMedia, AnswerIgnoredReason, AnswerRecording, MediaLookup, BuzzHolder, BuzzIgnoredReason, BuzzOutcome, ChoicesRevelation, GamePilot, GameState, QuestionChoices, QuestionOpen, QuestionProgress, QuestionTitle, QuestionMediaFile, ReplayedMessage, ResumedGame, IgnoredMessage, OpenQuestion, NextQuestionMove, ParticipantOutcome, QuestionCorrection, ClosedSpeedQuestion, CorrectedQuestion, McqResultSummary, SpeedResultSummary, IntermediateRankingRow, IntermediateRankingOutcome, SpeedAnswerInvalidation, SpeedAnswerValidation, SpeedQuestionClosing, TitleAnnouncement } from "./game-pilot.interface";
import { PilotedGame, BuzzerParticipant, GamePilotRepository, ParticipantScore, QuestionResult } from "./game-pilot-repository.interface";
import { GameStatus } from "./game-status.interface";
import { AnswerValue, correctAnswerOf, GivenAnswer, isAnswerValue, QuestionAnswers } from "./question-answers";
import { FinalRankingRow, finalRankingOf, usernameOfBuzzer } from "./final-ranking";
import { placeParticipants, rankingOf, rankParticipants, standingOf } from "./ranking";
import { QuestionId } from "../questions/question-id";
import { QuizQuestion, QuizQuestions } from "./quiz-questions.interface";
import { questionResultIdOf } from "./question-result-id";
import { mcqQuestionResultOf, speedQuestionResultOf } from "./question-result";
import { mcqResultSummaryOf, speedResultSummaryOf } from "./question-result-summary";
import { letterOf, RecordedAnswer, recordedAnswerOf } from "./recorded-answer";
import { ParticipantOrder } from "./participant-order";
import { speedResultOf } from "./speed-result";
import { Buzz, SpeedQuestion } from "./speed-question";
import { TimeLimit } from "./time-limit";

export class DefaultGamePilot implements GamePilot, GameMemory {
    private question: QuestionAnswers | undefined;
    private speed: SpeedQuestion | undefined;
    // Whether this hub announced a title: a hub restarted since does not remember the one that the game is at.
    private titleAnnounced = false;
    // The media that this hub announced last, with the game and the index of the question to come it was announced for.
    private announcedMedia: OpenQuestion & { media: AnnouncedMedia } | undefined;
    // The last ranking shown to the buzzers, with the game, the question and the status it was shown at: replayed to a buzzer that authenticates while they are unchanged.
    private shownRanking: OpenQuestion & { status: GameStatus, ranking: IntermediateRankingRow[] } | undefined;
    // The result of the question that this hub closed last, with the game and the index of that question: told to an admin that comes back while the game is still at it.
    private closedQuestion: OpenQuestion & { summary: McqResultSummary | SpeedResultSummary } | undefined;

    constructor(private readonly clock: Clock, private readonly games: GamePilotRepository, private readonly quizQuestions: QuizQuestions,
        private readonly connectedBuzzers: ConnectedBuzzers, private readonly uuids: UuidGenerator, private readonly buzzerUsernames: BuzzerUsernames) {
    }

    // The memory is the one of the active game, read from the database: the caller deletes the game after this.
    forgetGame(gameId: GameId): void {
        if (this.games.getActive()?.id === gameId) {
            this.question = undefined;
            this.speed = undefined;
        }
    }

    async gameState(): Promise<GameState | undefined> {
        const game = this.games.getActive();
        if (game === undefined || game.status === "PENDING") {
            return undefined;
        }
        const timing = this.timingOfOpenQuestion(game);
        return { ...await this.stateOf(game, this.games.participantScores(game.id)), ...timing };
    }

    async adminGameState(): Promise<AdminGameState | undefined> {
        const active = this.games.getActive();
        if (active !== undefined) {
            // Read in the same step as the state, which waits for the usernames of the buzzers only afterwards.
            const progress = this.progressOf(active);
            const state = await this.gameState();
            return state === undefined ? undefined : { ...state, ...progress };
        }
        const game = this.games.getLast();
        if (game === undefined) {
            return undefined;
        }
        const scores = this.games.participantScores(game.id);
        const state = await this.stateOf(game, scores);
        return game.status === "COMPLETED" ? { ...state, ranking: rankingOf(scores) } : state;
    }

    resumptionOf(sub: BuzzerSub): ResumedGame | undefined {
        const game = this.games.getActive();
        if (game === undefined || game.status === "PENDING") {
            return undefined;
        }
        const seat = this.seatOf(game, sub);
        return {
            game_id: game.id,
            resumption: { question_index: game.current_question_index, cumulative_score: seat?.score ?? 0, status: game.status, participant_name: seat?.name ?? null }
        };
    }

    replayOf(sub: BuzzerSub): ReplayedMessage[] {
        const game = this.games.getActive();
        return [...this.replayedQuestion(game, sub), ...this.replayedRanking(game)];
    }

    // The final ranking of the last game once it is over, as game_completed sent it, read from the scores saved: it survives a restart of the hub.
    async completionReplay(): Promise<ReplayedMessage | undefined> {
        const game = this.games.getLast();
        return game?.status === "COMPLETED" ? { type: "game_completed", ranking: await this.finalRankingOf(game.id) } : undefined;
    }

    // The ranking that the master had shown, while the game is still in the status and at the question where it was shown; nothing once either has changed.
    private replayedRanking(game: PilotedGame | undefined): ReplayedMessage[] {
        const shown = this.shownRanking;
        if (game === undefined || shown === undefined || game.status !== shown.status || !isAt(game, shown)) {
            return [];
        }
        return [{ type: "intermediate_ranking", ranking: shown.ranking }];
    }

    private replayedQuestion(game: PilotedGame | undefined, sub: BuzzerSub): ReplayedMessage[] {
        if (game?.status === "QUESTION_TITLE" && this.titleAnnounced) {
            return [{ type: "question_title", ...titleOf(game, this.quizQuestions.questionAt(game.quiz_id, game.current_question_index)) }];
        }
        if (game?.status === "QUESTION_CLOSED") {
            return this.replayedResult(game, sub);
        }
        return hasQuestionOpen(game) ? this.replayedOpenQuestion(game, sub) : [];
    }

    // The participant of the game that the buzzer was assigned to, with its score; undefined for a buzzer without a seat.
    private seatOf(game: PilotedGame, sub: BuzzerSub): ParticipantScore | undefined {
        return this.games.participantScores(game.id).find(({ buzzer_sub }) => buzzer_sub === sub);
    }

    // The result of the question closed, as the participant of the buzzer was sent it, rebuilt from what is saved and from the quiz; nothing for a buzzer without a seat.
    private replayedResult(game: PilotedGame, sub: BuzzerSub): ReplayedMessage[] {
        const seat = this.seatOf(game, sub);
        if (seat === undefined) {
            return [];
        }
        const question = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const saved = this.games.savedResultOf(game.id, question.id, seat.order);
        if (question.type === "SPEED") {
            return [speedQuestionResultOf(question.correct_answer, { correct: isCorrectSpeedAnswer(saved.answer), points_earned: saved.points_earned, cumulative_score: seat.score })];
        }
        const correctAnswer = correctAnswerOf(question.choices, question.correct_answer);
        const answer = letterOf(saved.answer);
        return [mcqQuestionResultOf(correctAnswer ?? null, { answer, correct: isCorrectMcqAnswer(answer, correctAnswer), points_earned: saved.points_earned, cumulative_score: seat.score })];
    }

    // The question open as this hub opened it; nothing when the hub did not open it (it was restarted since).
    private replayedOpenQuestion(game: PilotedGame, sub: BuzzerSub): ReplayedMessage[] {
        if (this.question !== undefined) {
            return this.replayedMcq(game, this.question, sub);
        }
        if (this.speed !== undefined) {
            return this.replayedSpeed(game, this.speed, sub);
        }
        return [];
    }

    // The SPEED question as it was opened, with the seconds left on its timer, then whether the buzzer was invalidated on it.
    private replayedSpeed(game: PilotedGame, speed: SpeedQuestion, sub: BuzzerSub): ReplayedMessage[] {
        const { title } = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const open: ReplayedMessage = { type: "question_open", ...speedOpenOf(game, title, speed), remaining_seconds: this.remainingSecondsOf(speed) };
        const invalidated: ReplayedMessage[] = speed.hasInvalidated(sub) ? [{ type: "buzz_invalidated" }] : [];
        return [open, ...invalidated, ...lockReplayedTo(sub, speed.lockedOn(), this.remainingSecondsOf(speed))];
    }

    // The MCQ open as it was announced and revealed, with the seconds left on its timer, then whether the participant of the buzzer answered it.
    private replayedMcq(game: PilotedGame, question: QuestionAnswers, sub: BuzzerSub): ReplayedMessage[] {
        const quizQuestion = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const replayed: ReplayedMessage[] = [
            { type: "question_title", ...titleOf(game, quizQuestion) },
            { type: "question_choices", ...choicesOf(game, quizQuestion, question), remaining_seconds: this.remainingSecondsOfMcq(quizQuestion, question) }
        ];
        const participant = this.games.participantOfBuzzer(game.id, sub);
        return participant !== undefined && question.hasAnswered(participant.order) ? [...replayed, { type: "answer_received" }] : replayed;
    }

    // The game, its participants with their score and the username of their buzzer, whatever the status of the game.
    private async stateOf(game: PilotedGame, scores: ParticipantScore[]): Promise<GameState> {
        return {
            game_id: game.id, status: game.status, question_index: game.current_question_index, quiz_id: game.quiz_id,
            participants: await Promise.all(scores.map(async ({ order, name, score, buzzer_sub }) => ({
                order, name, cumulative_score: score, buzzer_username: await usernameOfBuzzer(buzzer_sub, this.buzzerUsernames)
            })))
        };
    }

    private finalRankingOf(gameId: GameId): Promise<FinalRankingRow[]> {
        return finalRankingOf(this.games.participantScores(gameId), this.buzzerUsernames);
    }

    // What the hub remembers of the question that is open; nothing when no question is open, or when the hub did not open it (it was restarted since).
    private timingOfOpenQuestion(game: PilotedGame): Pick<GameState, "started_at" | "time_limit" | "remaining_seconds"> {
        if (!hasQuestionOpen(game)) {
            return {};
        }
        if (this.speed !== undefined) {
            return { started_at: this.speed.startedAt.toISOString(), time_limit: this.speed.timeLimit.seconds, remaining_seconds: this.remainingSecondsOf(this.speed) };
        }
        if (this.question === undefined) {
            return {};
        }
        const quizQuestion = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        return { started_at: this.question.startedAt.toISOString(), time_limit: quizQuestion.time_limit, remaining_seconds: this.remainingSecondsOfMcq(quizQuestion, this.question) };
    }

    // How far the question of the game is; nothing when the hub does not remember it (it was restarted since).
    private progressOf(game: PilotedGame): QuestionProgress {
        if (game.status === "QUESTION_CLOSED") {
            const closed = this.closedQuestion;
            return closed !== undefined && isAt(game, closed) ? { question_result_summary: closed.summary } : {};
        }
        if (!hasQuestionOpen(game)) {
            return {};
        }
        if (this.speed !== undefined) {
            return speedProgressOf(this.speed);
        }
        return this.question === undefined ? {} : this.mcqProgressOf(game, this.question);
    }

    private mcqProgressOf(game: PilotedGame, question: QuestionAnswers): QuestionProgress {
        const answers = this.games.participantScores(game.id).flatMap(({ order, name }) => {
            const given = question.answerOf(order);
            return given === undefined ? [] : [{ participant_order: order, participant_name: name, ...given }];
        });
        return { player_answers: answers, all_answered: this.hasEveryAnswer(game, question) };
    }

    // The seconds left on the timer of the MCQ, rounded up; 0 once it is over.
    private remainingSecondsOfMcq({ time_limit }: QuizQuestion, question: QuestionAnswers): number {
        const remainingMs = TimeLimit.ofSeconds(time_limit).milliseconds - question.elapsedAt(this.clock.now());
        return question.isExpired() ? 0 : Math.max(0, secondsLeftOf(remainingMs));
    }

    // The seconds left on the timer of the SPEED question, rounded up; the timer is suspended while a buzzer holds the question.
    private remainingSecondsOf(speed: SpeedQuestion): number {
        return secondsLeftOf(speed.remainingMs(this.clock.now()));
    }

    announceTitle(): TitleAnnouncement {
        const coming = this.questionToCome();
        if (coming.kind !== "coming") {
            return coming;
        }
        const { game, question: { type, title, time_limit } } = coming;
        if (type === "SPEED") {
            const now = this.clock.now();
            this.games.transition(game.id, "QUESTION_OPEN", now.toISOString());
            this.question = undefined;
            this.speed = new SpeedQuestion(now, TimeLimit.ofSeconds(time_limit));
            return { kind: "opened", question: speedOpenOf(game, title, this.speed), open: openQuestionOf(game) };
        }
        this.games.transition(game.id, "QUESTION_TITLE", this.clock.now().toISOString());
        this.titleAnnounced = true;
        return { kind: "announced", question: titleOf(game, coming.question) };
    }

    revealChoices(): ChoicesRevelation {
        const game = this.activeGameIn("QUESTION_TITLE");
        if (game === undefined) {
            return { kind: "invalid_state" };
        }
        const quizQuestion = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const now = this.clock.now();
        this.games.transition(game.id, "QUESTION_OPEN", now.toISOString());
        this.question = new QuestionAnswers(now);
        this.speed = undefined;
        return { kind: "revealed", question: choicesOf(game, quizQuestion, this.question), open: openQuestionOf(game) };
    }

    recordAnswer(sub: BuzzerSub, value: unknown): AnswerRecording {
        const seat = this.seatInOpenQuestion(sub, this.question);
        if (seat.kind === "refused") {
            return seat.ignored;
        }
        const { game, participant, memory: question } = seat;
        if (!isAnswerValue(value)) {
            return ignored("INVALID_VALUE", game, participant.order);
        }
        if (question.isExpired()) {
            return ignored("TIMER_EXPIRED", game, participant.order);
        }
        if (question.hasAnswered(participant.order)) {
            return ignored("DUPLICATE_ANSWER", game, participant.order);
        }
        const timeMs = question.elapsedAt(this.clock.now());
        question.recordAnswerOf(participant.order, value, timeMs);
        return { kind: "recorded", participant_order: participant.order, participant_name: participant.name, answer: value, time_ms: timeMs };
    }

    buzz(buzzer: BuzzingBuzzer): BuzzOutcome {
        const { sub } = buzzer;
        const seat = this.seatInOpenQuestion(sub, this.speed);
        if (seat.kind === "refused") {
            return seat.ignored;
        }
        const { game, participant, memory: speed } = seat;
        if (speed.hasInvalidated(sub)) {
            return ignored("ALREADY_INVALIDATED", game, participant.order);
        }
        const now = this.clock.now();
        this.games.transition(game.id, "QUESTION_BUZZED", now.toISOString());
        const lock = speed.lock(buzzer, participant, now);
        return {
            kind: "locked", game_id: game.id, question_index: game.current_question_index, participant_order: participant.order, participant_name: participant.name,
            time_ms: lock.time_ms, remaining_seconds: secondsLeftOf(speed.remainingMsAt(lock))
        };
    }

    validateAnswer(): SpeedAnswerValidation {
        const locked = this.lockedSpeedQuestion();
        if (locked === undefined) {
            return { kind: "invalid_state" };
        }
        const { game, speed, buzz } = locked;
        return { kind: "validated", question: this.closeSpeedQuestion(game, speed.invalidatedBuzzes(), buzz) };
    }

    invalidateAnswer(heldBy?: BuzzerSub): SpeedAnswerInvalidation {
        const locked = this.lockedSpeedQuestion();
        if (locked === undefined || (heldBy !== undefined && locked.buzz.sub !== heldBy)) {
            return { kind: "invalid_state" };
        }
        const { game, speed, buzz } = locked;
        const now = this.clock.now();
        const invalidated = [...speed.invalidatedBuzzes(), buzz];
        const remainingMs = speed.remainingMsAt(buzz);
        const playerAvailable = this.requiredParticipants(game.id).some(order => invalidated.every(({ participant_order }) => participant_order !== order));
        if (!playerAvailable || remainingMs <= 0) {
            return { kind: "closed", invalidated_sub: buzz.sub, question: this.closeSpeedQuestion(game, invalidated, undefined) };
        }
        this.games.transition(game.id, "QUESTION_OPEN", now.toISOString());
        speed.reopen(buzz, now);
        return { kind: "reopened", invalidated_sub: buzz.sub, invalidated_subs: invalidated.map(({ sub }) => sub), remaining_ms: remainingMs, remaining_seconds: secondsLeftOf(remainingMs), open: openQuestionOf(game) };
    }

    closeExpiredSpeedQuestion(open: OpenQuestion): SpeedQuestionClosing {
        const game = this.gameOpenAt(open);
        if (game === undefined || this.speed === undefined) {
            return { kind: "invalid_state" };
        }
        return { kind: "closed", question: this.closeSpeedQuestion(game, this.speed.invalidatedBuzzes(), undefined) };
    }

    expireQuestion(open: OpenQuestion): boolean {
        const question = this.question;
        if (question === undefined || this.gameOpenAt(open) === undefined) {
            return false;
        }
        question.expire();
        return true;
    }

    secondsLeft(open: OpenQuestion): number | undefined {
        const game = this.gameOpenAt(open);
        const remainingMs = game === undefined ? undefined : this.remainingMsOfOpenQuestion(game);
        return remainingMs === undefined || remainingMs <= 0 ? undefined : secondsLeftOf(remainingMs);
    }

    // What is left on the timer of the question open now, whichever its type; undefined when the hub did not open it, or when its timer is over (MCQ).
    private remainingMsOfOpenQuestion(game: PilotedGame): number | undefined {
        if (this.question !== undefined) {
            const limit = TimeLimit.ofSeconds(this.quizQuestions.questionAt(game.quiz_id, game.current_question_index).time_limit);
            return this.question.isExpired() ? undefined : limit.milliseconds - this.question.elapsedAt(this.clock.now());
        }
        return this.speed?.remainingMs(this.clock.now());
    }

    announceAllAnswered(): boolean {
        const game = this.activeGameIn("QUESTION_OPEN");
        const question = this.question;
        if (game === undefined || question === undefined || question.isExpired()) {
            return false;
        }
        return this.hasEveryAnswer(game, question) && question.announceCompletion();
    }

    // Whether every player required has answered the MCQ; false when no player is required.
    private hasEveryAnswer(game: PilotedGame, question: QuestionAnswers): boolean {
        const required = this.requiredParticipants(game.id);
        return required.length > 0 && question.haveAllAnswered(required);
    }

    correctQuestion(): QuestionCorrection {
        const game = this.activeGameIn("QUESTION_OPEN");
        const question = this.question;
        if (game === undefined || question === undefined) {
            return { kind: "invalid_state" };
        }
        if (!question.isExpired() && !question.haveAllAnswered(this.requiredParticipants(game.id))) {
            return { kind: "answers_pending" };
        }
        const quizQuestion = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const correctAnswer = correctAnswerOf(quizQuestion.choices, quizQuestion.correct_answer);
        const rows = this.games.participantScores(game.id).map(standing => outcomeOf(standing, question.answerOf(standing.order), correctAnswer, quizQuestion));
        this.games.closeQuestion(game.id, rows.map(({ outcome }) => this.resultOf(outcome, recordedAnswerOf(outcome.answer), quizQuestion.id)), this.clock.now().toISOString());
        const correction: CorrectedQuestion = {
            kind: "corrected", game_id: game.id, question_index: game.current_question_index, participants_count: rows.length,
            correct_answer: correctAnswer ?? null, results: rows.map(({ outcome }) => outcome),
            ranking: rankParticipants(rows.map(({ outcome, total_time_ms }) => ({ ...outcome, total_time_ms })))
        };
        this.closedQuestion = { ...openQuestionOf(game), summary: mcqResultSummaryOf(correction) };
        return correction;
    }

    async moveToNextQuestion(): Promise<NextQuestionMove> {
        const game = this.activeGameIn("QUESTION_CLOSED");
        if (game === undefined) {
            return { kind: "invalid_state" };
        }
        const nextIndex = game.current_question_index + 1;
        if (this.quizQuestions.hasQuestionAt(game.quiz_id, nextIndex)) {
            this.games.moveToQuestion(game.id, nextIndex, this.clock.now().toISOString());
            return { kind: "moved" };
        }
        // The scores are saved by the correction, so they are read, and the usernames of the buzzers with them, before the write: a read that fails leaves the game QUESTION_CLOSED.
        const ranking = await this.finalRankingOf(game.id);
        // Another ask may have completed the game while the usernames were read: the status is judged again, without waiting, before the write.
        if (this.activeGameIn("QUESTION_CLOSED")?.id !== game.id) {
            return { kind: "invalid_state" };
        }
        this.games.transition(game.id, "COMPLETED", this.clock.now().toISOString());
        return { kind: "completed", ranking };
    }

    async intermediateRanking(): Promise<IntermediateRankingOutcome> {
        const game = this.games.getActive();
        if (game?.status !== "OPEN" && game?.status !== "QUESTION_CLOSED") {
            return { kind: "invalid_state" };
        }
        const placed = placeParticipants(this.games.participantScores(game.id).map(score => ({ ...standingOf(score), buzzer_sub: score.buzzer_sub })));
        const ranking = await Promise.all(placed.map(async ({ standing, rank }) => ({
            rank, participant_name: standing.participant_name, participant_order: standing.participant_order,
            buzzer_username: await usernameOfBuzzer(standing.buzzer_sub, this.buzzerUsernames),
            cumulative_score: standing.cumulative_score, total_time_ms: standing.total_time_ms
        })));
        this.shownRanking = { ...openQuestionOf(game), status: game.status, ranking };
        return { kind: "ranked", game_id: game.id, game_status: game.status, ranking };
    }

    announceMedia(media: AnnouncedMedia): MediaLookup {
        const coming = this.questionToCome();
        if (coming.kind !== "coming") {
            return coming;
        }
        const { game, question } = coming;
        const path = pathOf(question, media);
        if (path === null) {
            return { kind: "media_not_found" };
        }
        this.announcedMedia = { ...openQuestionOf(game), media };
        return { kind: "found", question_index: game.current_question_index, path };
    }

    mediaToReplay(): QuestionMediaFile | undefined {
        const coming = this.questionToCome();
        const announced = this.announcedMedia;
        if (coming.kind !== "coming" || announced === undefined || !isAt(coming.game, announced)) {
            return undefined;
        }
        const path = pathOf(coming.question, announced.media);
        return path === null ? undefined : { question_index: announced.question_index, media: announced.media, path };
    }

    // The question to come, the one at the current index of the quiz of the active game, while that game is OPEN (between two questions, before the title);
    // refused in any other status or without an active game, and none when the quiz has no question at that index.
    private questionToCome(): { kind: "coming", game: PilotedGame, question: QuizQuestion } | { kind: "invalid_state" } | { kind: "no_more_questions" } {
        const game = this.activeGameIn("OPEN");
        if (game === undefined) {
            return { kind: "invalid_state" };
        }
        if (!this.quizQuestions.hasQuestionAt(game.quiz_id, game.current_question_index)) {
            return { kind: "no_more_questions" };
        }
        return { kind: "coming", game, question: this.quizQuestions.questionAt(game.quiz_id, game.current_question_index) };
    }

    // The active game when it is QUESTION_BUZZED, with the SPEED question this hub knows and the buzz that holds it; undefined when the game is in another status or
    // when this hub knows no buzz that holds a SPEED question (the game is read from the database, the buzz from memory).
    private lockedSpeedQuestion(): { game: PilotedGame, speed: SpeedQuestion, buzz: Buzz } | undefined {
        const game = this.activeGameIn("QUESTION_BUZZED");
        const buzz = this.speed?.lockedOn();
        return game === undefined || this.speed === undefined || buzz === undefined ? undefined : { game, speed: this.speed, buzz };
    }

    // The SPEED question is closed: what its buzzers got is saved, the winner's row if there is one, and the game moves to QUESTION_CLOSED, both or neither.
    private closeSpeedQuestion(game: PilotedGame, invalidated: readonly Buzz[], winner: Buzz | undefined): ClosedSpeedQuestion {
        const question = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const closed = speedResultOf(game.id, game.current_question_index, this.games.participantScores(game.id), question, invalidated, winner);
        const saved = closed.winner === null ? [] : [this.resultOf(closed.winner, { kind: "speed_win" }, question.id)];
        this.games.closeQuestion(game.id, saved, this.clock.now().toISOString());
        this.closedQuestion = { ...openQuestionOf(game), summary: speedResultSummaryOf(closed) };
        return closed;
    }

    // What is saved for a participant of the game, with the answer recorded for it, under the question and with an id of its own.
    private resultOf(outcome: Omit<QuestionResult, "id" | "question_id" | "answer">, answer: RecordedAnswer, questionId: QuestionId): QuestionResult {
        return {
            id: questionResultIdOf(this.uuids.generate()), question_id: questionId, participant_order: outcome.participant_order, answer,
            time_ms: outcome.time_ms, points_earned: outcome.points_earned, cumulative_score: outcome.cumulative_score
        };
    }

    // The participants whose buzzer is connected now: the players the question waits for.
    private requiredParticipants(gameId: GameId): ParticipantOrder[] {
        return this.connectedBuzzers.inConnectionOrder().flatMap(({ sub }) => this.games.participantOfBuzzer(gameId, sub)?.order ?? []);
    }

    // The participant of the buzzer in the active game whose question is open, with what the hub remembers of that question; refused when the game is not
    // QUESTION_OPEN, when the hub remembers no such question (it did not open it), or when the buzzer is no participant of the game.
    private seatInOpenQuestion<Memory>(sub: BuzzerSub, memory: Memory | undefined): Seat<Memory> {
        const game = this.games.getActive();
        if (game?.status !== "QUESTION_OPEN" || memory === undefined) {
            return { kind: "refused", ignored: ignored("INVALID_STATE", game, null) };
        }
        const participant = this.games.participantOfBuzzer(game.id, sub);
        return participant === undefined ? { kind: "refused", ignored: ignored("UNKNOWN_PARTICIPANT", game, null) } : { kind: "seated", game, participant, memory };
    }

    // The active game when it is the game of the question a timer was started for, at that question and QUESTION_OPEN; undefined for a timer that is late: its game
    // was deleted, or the game moved to another question.
    private gameOpenAt(open: OpenQuestion): PilotedGame | undefined {
        const game = this.activeGameIn("QUESTION_OPEN");
        return game !== undefined && isAt(game, open) ? game : undefined;
    }

    // The active game when it is in the given status; undefined when there is none or it is in another one.
    private activeGameIn(status: GameStatus): PilotedGame | undefined {
        const game = this.games.getActive();
        return game?.status === status ? game : undefined;
    }
}

// The seconds left on a timer, rounded up (decision #152), for the MCQ and the SPEED question alike, buzz_unlocked included.
function secondsLeftOf(remainingMs: number): number {
    return Math.ceil(remainingMs / 1000);
}

// Whether a question of the game is open, to the answers or the buzzes, or held by a buzzer.
function hasQuestionOpen(game: PilotedGame | undefined): game is PilotedGame {
    return game?.status === "QUESTION_OPEN" || game?.status === "QUESTION_BUZZED";
}

// The title of an MCQ that the game is at, as the buzzers are told it.
function titleOf(game: PilotedGame, { title, time_limit }: QuizQuestion): QuestionTitle {
    return { question_index: game.current_question_index, question_type: "MCQ", title, time_limit };
}

// The choices of an MCQ that the game is at, as the buzzers are told them: when they were revealed and how long the question lasts, in seconds.
function choicesOf(game: PilotedGame, { choices, time_limit }: QuizQuestion, question: QuestionAnswers): QuestionChoices {
    return { question_index: game.current_question_index, choices, started_at: question.startedAt.toISOString(), time_limit };
}

// A SPEED question that the game is at, as the buzzers are told it is open: when it was opened and how long it lasts, in seconds.
function speedOpenOf(game: PilotedGame, title: string, speed: SpeedQuestion): QuestionOpen {
    return { question_index: game.current_question_index, question_type: "SPEED", title, started_at: speed.startedAt.toISOString(), time_limit: speed.timeLimit.seconds };
}

// Who holds the SPEED question, as the buzzer was told when it was locked: buzz_accepted for the holder, buzz_locked for any other buzzer, both with the time left at the buzz; nothing while nobody holds it.
function lockReplayedTo(sub: BuzzerSub, holder: Buzz | undefined, remainingSeconds: number): ReplayedMessage[] {
    if (holder === undefined) {
        return [];
    }
    if (holder.sub === sub) {
        return [{ type: "buzz_accepted", remaining_seconds: remainingSeconds }];
    }
    return [{ type: "buzz_locked", ...buzzHolderOf(holder), remaining_seconds: remainingSeconds }];
}

function buzzHolderOf({ username, participant_order, participant_name }: Buzz): BuzzHolder {
    return { buzzer_username: username, participant_order, participant_name };
}

// Who holds the SPEED question, null while nobody does, and who is out of it.
function speedProgressOf(speed: SpeedQuestion): QuestionProgress {
    const holder = speed.lockedOn();
    return { buzz_holder: holder === undefined ? null : buzzHolderOf(holder), invalidated_orders: speed.invalidatedBuzzes().map(buzz => buzz.participant_order) };
}

// The path of the file of the image or of the sound of the question, as stored; null when the question has none.
function pathOf(question: QuizQuestion, media: AnnouncedMedia): string | null {
    return media === "image" ? question.image_path : question.audio_path;
}

// Whether the game is the one named and is at the question named: neither deleted and replaced by another game, nor moved to another question since.
function isAt(game: PilotedGame, { game_id, question_index }: OpenQuestion): boolean {
    return game.id === game_id && game.current_question_index === question_index;
}

// The question open in the game now, as the timer that is started for it names it.
function openQuestionOf(game: PilotedGame): OpenQuestion {
    return { game_id: game.id, question_index: game.current_question_index };
}

// What a participant of the game gets for the question: what it answered, or nothing, the points that earns and its place in the total of the game.
function outcomeOf(standing: ParticipantScore, given: GivenAnswer | undefined, correctAnswer: AnswerValue | undefined, question: QuizQuestion): { outcome: ParticipantOutcome, total_time_ms: number } {
    const correct = isCorrectMcqAnswer(given?.answer, correctAnswer);
    const points = correct ? question.points : 0;
    const timeMs = given?.time_ms ?? TimeLimit.ofSeconds(question.time_limit).milliseconds;
    return {
        outcome: {
            participant_order: standing.order, participant_name: standing.name, buzzer_sub: standing.buzzer_sub, answer: given?.answer ?? null, time_ms: timeMs,
            correct, points_earned: points, cumulative_score: standing.score + points
        },
        total_time_ms: standing.total_time_ms + timeMs
    };
}

// A message that is not taken, whatever the reason.
function ignored<Reason extends string>(reason: Reason, game: PilotedGame | undefined, participantOrder: ParticipantOrder | null): IgnoredMessage<Reason> {
    return { kind: "ignored", reason, game_id: game?.id ?? null, participant_order: participantOrder };
}

// The reasons a buzz and an answer are both refused for when the sender has no seat in the game.
type SeatRefusal = Extract<BuzzIgnoredReason, AnswerIgnoredReason>;

type Seat<Memory> =
    | { kind: "seated", game: PilotedGame, participant: BuzzerParticipant, memory: Memory }
    | { kind: "refused", ignored: IgnoredMessage<SeatRefusal> };
