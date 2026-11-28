import { Database } from 'better-sqlite3'
import { Quiz } from "./quiz.interface";
import { QuizRepository } from "./quiz-repository.interface";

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
            const insertLink = this.db.prepare("INSERT INTO T_QUIZ_QUESTION_QQN (QQN_QUIZ_ID, QQN_QUESTION_ID, QQN_ORDER) VALUES (?, ?, ?)");
            quiz.question_ids.forEach((questionId, order) => insertLink.run(quiz.id, questionId, order));
        })();
    }

    isNameTaken(name: string): boolean {
        const count = this.db.prepare("SELECT COUNT(QUZ_ID) FROM T_QUIZ_QUZ WHERE QUZ_NAME = ? COLLATE NOCASE").pluck().get(name) as number;
        return count > 0;
    }

    private createTablesIfNotExist() {
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_QUIZ_QUZ
(
    QUZ_ID              TEXT PRIMARY KEY,
    QUZ_NAME            TEXT NOT NULL UNIQUE COLLATE NOCASE,
    QUZ_CREATED_AT      TEXT NOT NULL,
    QUZ_LAST_UPDATED_AT TEXT DEFAULT NULL
)`).run();
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_QUIZ_QUESTION_QQN
(
    QQN_QUIZ_ID     TEXT    NOT NULL REFERENCES T_QUIZ_QUZ (QUZ_ID),
    QQN_QUESTION_ID TEXT    NOT NULL REFERENCES T_QUESTION_QST (QST_ID),
    QQN_ORDER       INTEGER NOT NULL,
    PRIMARY KEY (QQN_QUIZ_ID, QQN_ORDER)
)`).run();
    }
}
