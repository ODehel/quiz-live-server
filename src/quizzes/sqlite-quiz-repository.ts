import { Database } from 'better-sqlite3'
import { isSameName } from "../common/is-same-name";
import { pageOffset } from "../common/page-offset";
import { buildQuestionSummary } from "./question-summary";
import { QuestionCount, QuestionSummary, QuizListItem } from "./quiz-list-item.interface";
import { QuestionId, questionIdOf } from "../questions/question-id";
import { QuizId, quizIdOf } from "./quiz-id";
import { Quiz } from "./quiz.interface";
import { QuizRepository } from "./quiz-repository.interface";

// A hidden quiz keeps its name in QUZ_HIDDEN_NAME and holds its id in QUZ_NAME, which is unique: its name is free for another quiz.
const IS_LISTED = "QUZ_HIDDEN_NAME IS NULL";
const IS_HIDDEN = "QUZ_HIDDEN_NAME IS NOT NULL";
const IS_FOUND_BY_NAME = `${IS_LISTED} AND instr(lower(QUZ_NAME), lower(?)) > 0`;

export class SqliteQuizRepository implements QuizRepository {
    private db: Database;

    constructor(db: Database) {
        this.db = db;
        this.createTablesIfNotExist();
    }

    insert(quiz: Quiz): void {
        this.db.transaction(() => {
            this.db.prepare("INSERT INTO T_QUIZ_QUZ (QUZ_ID, QUZ_NAME, QUZ_CREATED_AT, QUZ_LAST_UPDATED_AT) VALUES (?, ?, ?, ?)")
                .run(quiz.id, quiz.name, quiz.created_at, quiz.last_updated_at);
            this.insertLinks(quiz);
        })();
    }

    update(quiz: Quiz): void {
        this.db.transaction(() => {
            this.db.prepare("UPDATE T_QUIZ_QUZ SET QUZ_NAME = ?, QUZ_LAST_UPDATED_AT = ? WHERE QUZ_ID = ?").run(quiz.name, quiz.last_updated_at, quiz.id);
            this.db.prepare("DELETE FROM T_QUIZ_QUESTION_QQN WHERE QQN_QUIZ_ID = ?").run(quiz.id);
            this.insertLinks(quiz);
        })();
    }

    delete(id: QuizId): void {
        this.db.transaction(() => {
            this.db.prepare("DELETE FROM T_QUIZ_QUESTION_QQN WHERE QQN_QUIZ_ID = ?").run(id);
            this.db.prepare("DELETE FROM T_QUIZ_QUZ WHERE QUZ_ID = ?").run(id);
        })();
    }

    hide(id: QuizId): void {
        this.db.prepare("UPDATE T_QUIZ_QUZ SET QUZ_HIDDEN_NAME = QUZ_NAME, QUZ_NAME = QUZ_ID WHERE QUZ_ID = ?").run(id);
    }

    purgeHidden(id: QuizId): void {
        if (this.read(id, IS_HIDDEN) !== undefined) {
            this.delete(id);
        }
    }

    isNameTaken(name: string, exceptQuizId: QuizId): boolean {
        // COLLATE NOCASE folds the ASCII letters only: the names are compared here (#319).
        const names = this.db.prepare(`SELECT QUZ_NAME FROM T_QUIZ_QUZ WHERE ${IS_LISTED} AND QUZ_ID != ?`).pluck().all(exceptQuizId) as string[];
        return names.some(stored => isSameName(stored, name));
    }

    containsQuestion(questionId: QuestionId): boolean {
        return this.isQuestionOfQuiz(questionId, IS_LISTED);
    }

    isInHiddenQuiz(questionId: QuestionId): boolean {
        return this.isQuestionOfQuiz(questionId, IS_HIDDEN);
    }

    count(name: string): number {
        return this.db.prepare(`SELECT COUNT(QUZ_ID) FROM T_QUIZ_QUZ WHERE ${IS_FOUND_BY_NAME}`).pluck().get(name) as number;
    }

    getAll(page: number, limit: number, name: string): QuizListItem[] {
        const rows = this.db.prepare(`SELECT QUZ_ID as id, QUZ_NAME as name, QUZ_CREATED_AT as created_at, QUZ_LAST_UPDATED_AT as last_updated_at FROM T_QUIZ_QUZ
            WHERE ${IS_FOUND_BY_NAME} ORDER BY QUZ_CREATED_AT DESC, QUZ_ID DESC LIMIT ? OFFSET ?`)
            .all(name, limit, pageOffset(page, limit)) as (Omit<QuizListItem, "question_summary" | "id"> & { id: string })[];
        return rows.map(row => ({ ...row, id: quizIdOf(row.id), question_summary: this.summariseQuestions(row.id) }));
    }

    getById(id: QuizId): Quiz | undefined {
        return this.read(id, IS_LISTED);
    }

    getEvenHidden(id: QuizId): Quiz | undefined {
        return this.read(id, "TRUE");
    }

    // The quiz of the id, if the condition holds for it.
    private read(id: QuizId, condition: string): Quiz | undefined {
        const row = this.db.prepare(`SELECT QUZ_ID as id, COALESCE(QUZ_HIDDEN_NAME, QUZ_NAME) as name, QUZ_CREATED_AT as created_at, QUZ_LAST_UPDATED_AT as last_updated_at
            FROM T_QUIZ_QUZ WHERE QUZ_ID = ? AND ${condition}`).get(id) as (Omit<Quiz, "question_ids" | "id"> & { id: string }) | undefined;
        if (row === undefined) {
            return undefined;
        }
        const questionIds = this.db.prepare("SELECT QQN_QUESTION_ID FROM T_QUIZ_QUESTION_QQN WHERE QQN_QUIZ_ID = ? ORDER BY QQN_ORDER").pluck().all(id) as string[];
        return { ...row, id: quizIdOf(row.id), question_ids: questionIds.map(questionIdOf) };
    }

    private isQuestionOfQuiz(questionId: QuestionId, condition: string): boolean {
        return this.db.prepare(`SELECT EXISTS (SELECT 1 FROM T_QUIZ_QUESTION_QQN JOIN T_QUIZ_QUZ ON QUZ_ID = QQN_QUIZ_ID WHERE QQN_QUESTION_ID = ? AND ${condition})`)
            .pluck().get(questionId) === 1;
    }

    private insertLinks(quiz: Quiz): void {
        const insertLink = this.db.prepare("INSERT INTO T_QUIZ_QUESTION_QQN (QQN_QUIZ_ID, QQN_QUESTION_ID, QQN_ORDER) VALUES (?, ?, ?)");
        quiz.question_ids.forEach((questionId, order) => insertLink.run(quiz.id, questionId, order));
    }

    private summariseQuestions(quizId: string): QuestionSummary {
        const counts = this.db.prepare(`SELECT QST_LEVEL as level, QST_TYPE as type, COUNT(QST_ID) as count FROM T_QUIZ_QUESTION_QQN
            JOIN T_QUESTION_QST ON QST_ID = QQN_QUESTION_ID WHERE QQN_QUIZ_ID = ? GROUP BY QST_LEVEL, QST_TYPE`).all(quizId) as QuestionCount[];
        return buildQuestionSummary(counts);
    }

    private createTablesIfNotExist() {
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_QUIZ_QUZ
(
    QUZ_ID              TEXT PRIMARY KEY,
    QUZ_NAME            TEXT NOT NULL UNIQUE COLLATE NOCASE,
    QUZ_CREATED_AT      TEXT NOT NULL,
    QUZ_LAST_UPDATED_AT TEXT DEFAULT NULL
)`).run();
        this.addHiddenNameIfMissing();
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_QUIZ_QUESTION_QQN
(
    QQN_QUIZ_ID     TEXT    NOT NULL REFERENCES T_QUIZ_QUZ (QUZ_ID),
    QQN_QUESTION_ID TEXT    NOT NULL REFERENCES T_QUESTION_QST (QST_ID),
    QQN_ORDER       INTEGER NOT NULL,
    PRIMARY KEY (QQN_QUIZ_ID, QQN_ORDER)
)`).run();
    }

    // The column came after the first databases: it is added to the table, whether the table was just created or was already there.
    private addHiddenNameIfMissing(): void {
        const columns = this.db.prepare("SELECT name FROM pragma_table_info('T_QUIZ_QUZ')").pluck().all();
        if (!columns.includes("QUZ_HIDDEN_NAME")) {
            this.db.prepare("ALTER TABLE T_QUIZ_QUZ ADD COLUMN QUZ_HIDDEN_NAME TEXT DEFAULT NULL").run();
        }
    }
}
