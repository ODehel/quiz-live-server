import { isSameName } from "../common/is-same-name";
import { pageOffset } from "../common/page-offset";
import { QuestionFilter } from "./question-filter.interface";
import { QuestionId, questionIdOf } from "./question-id";
import { QuestionRepository } from "./question-repository.interface";
import { Question } from "./question.interface";
import { Database } from 'better-sqlite3'

type QuestionRow = {
    id: string;
    type: string;
    theme_id: string;
    title: string;
    choices: string | null;
    correct_answer: string;
    level: number;
    time_limit: number;
    points: number;
    image_path: string | null;
    audio_path: string | null;
    created_at: string;
    last_updated_at: string | null;
};

// The SQL condition of each filter, in the order of the WHERE clause.
const CONDITIONS: ReadonlyArray<[keyof QuestionFilter, string]> = [
    ["theme_id", "QST_THEME_ID = ?"], ["type", "QST_TYPE = ?"], ["level", "QST_LEVEL = ?"],
    ["level_min", "QST_LEVEL >= ?"], ["level_max", "QST_LEVEL <= ?"],
    ["time_limit_min", "QST_TIME_LIMIT >= ?"], ["time_limit_max", "QST_TIME_LIMIT <= ?"],
    ["points_min", "QST_POINTS >= ?"], ["points_max", "QST_POINTS <= ?"]
];

// The WHERE clause that keeps the questions of every filter given (logical AND), with the values of its parameters.
function whereClauseOf(filter: QuestionFilter): { where: string, values: Array<string | number> } {
    const given = CONDITIONS.flatMap(([key, condition]) => filter[key] === undefined ? [] : [{ condition, value: filter[key] }]);
    const where = given.length === 0 ? "" : `WHERE ${given.map(({ condition }) => condition).join(" AND ")}`;
    return { where, values: given.map(({ value }) => value) };
}

export class SqliteQuestionRepository implements QuestionRepository {
    private db: Database;
    private static readonly selectFrom: string = `SELECT QST_ID as id, QST_TYPE as type, QST_THEME_ID as theme_id, QST_TITLE as title, QST_CHOICES as choices, QST_CORRECT_ANSWER as correct_answer, QST_LEVEL as level,
            QST_TIME_LIMIT as time_limit, QST_POINTS as points, QST_IMAGE_PATH as image_path, QST_AUDIO_PATH as audio_path, QST_CREATED_AT as created_at, QST_LAST_UPDATED_AT as last_updated_at
            FROM T_QUESTION_QST`;

    constructor(db: Database) {
        this.db = db;
        this.createTableIfNotExists();
    }

    insert(question: Question): void {
        const choices = question.type === 'MCQ' ? JSON.stringify(question.choices) : null;
        const stmt = this.db.prepare(`INSERT INTO T_QUESTION_QST (QST_ID, QST_TYPE, QST_THEME_ID, QST_TITLE, QST_CHOICES,
            QST_CORRECT_ANSWER, QST_LEVEL, QST_TIME_LIMIT, QST_POINTS, QST_IMAGE_PATH, QST_AUDIO_PATH, QST_CREATED_AT, QST_LAST_UPDATED_AT)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        stmt.run(question.id, question.type, question.theme_id, question.title, choices, question.correct_answer, question.level, question.time_limit,
            question.points, question.image_path, question.audio_path, question.created_at, question.last_updated_at);
    }

    getByTitle(title: string): Question | undefined {
        // COLLATE NOCASE folds the ASCII letters only: the titles are compared here, on the two columns that name a question (#319).
        const titles = this.db.prepare("SELECT QST_ID as id, QST_TITLE as title FROM T_QUESTION_QST").all() as { id: string, title: string }[];
        const found = titles.find(stored => isSameName(stored.title, title));

        if (found === undefined)
            return undefined;

        return this.getById(questionIdOf(found.id));
    }

    update(question: Question): void {
        const choices = question.type === 'MCQ' ? JSON.stringify(question.choices) : null;
        this.db.prepare(`UPDATE T_QUESTION_QST SET QST_THEME_ID = ?, QST_TITLE = ?, QST_CHOICES = ?, QST_CORRECT_ANSWER = ?, QST_LEVEL = ?,
            QST_TIME_LIMIT = ?, QST_POINTS = ?, QST_IMAGE_PATH = ?, QST_AUDIO_PATH = ?, QST_LAST_UPDATED_AT = ? WHERE QST_ID = ?`)
            .run(question.theme_id, question.title, choices, question.correct_answer, question.level, question.time_limit, question.points, question.image_path, question.audio_path, question.last_updated_at, question.id);
    }

    delete(id: QuestionId): void {
        this.db.prepare("DELETE FROM T_QUESTION_QST WHERE QST_ID = ?").run(id);
    }

    getById(id: QuestionId): Question | undefined {
        const row = this.db.prepare(`${SqliteQuestionRepository.selectFrom} WHERE QST_ID = ?`).get(id) as QuestionRow | undefined;

        if (row === undefined)
            return undefined;

        return this.rowToQuestion(row);
    }

    getAll(page: number, limit: number, filter: QuestionFilter): Question[] {
        const { where, values } = whereClauseOf(filter);
        const rows = this.db.prepare(`${SqliteQuestionRepository.selectFrom} ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...values, limit, pageOffset(page, limit)) as QuestionRow[];

        return rows.map(r => this.rowToQuestion(r));
    }

    count(filter: QuestionFilter): number {
        const { where, values } = whereClauseOf(filter);
        const row = this.db.prepare(`SELECT COUNT(QST_ID) as count FROM T_QUESTION_QST ${where}`).get(...values) as { count: number };
        return row.count;
    }

    private createTableIfNotExists() {
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_QUESTION_QST
(
    QST_ID              TEXT PRIMARY KEY,
    QST_TYPE            TEXT NOT NULL,
    QST_THEME_ID        TEXT NOT NULL REFERENCES T_THEME_THM (THM_ID),
    QST_TITLE           TEXT NOT NULL UNIQUE COLLATE NOCASE,
    QST_CHOICES         TEXT DEFAULT NULL,
    QST_CORRECT_ANSWER  TEXT NOT NULL,
    QST_LEVEL           INTEGER NOT NULL,
    QST_TIME_LIMIT      INTEGER NOT NULL,
    QST_POINTS          INTEGER NOT NULL,
    QST_IMAGE_PATH      TEXT DEFAULT NULL,
    QST_AUDIO_PATH      TEXT DEFAULT NULL,
    QST_CREATED_AT      TEXT NOT NULL,
    QST_LAST_UPDATED_AT TEXT DEFAULT NULL
);`).run();
    }

    private rowToQuestion(row: QuestionRow): Question {
        const { type, choices, id, ...rest } = row;
        const base = { ...rest, id: questionIdOf(id) };
        if (type === "MCQ")
            return { ...base, type: "MCQ", choices: JSON.parse(choices!) as string[] };

        return { ...base, type: "SPEED" };
    }
}
