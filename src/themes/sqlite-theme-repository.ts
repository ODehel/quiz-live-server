import { pageOffset } from "../common/page-offset";
import { isSameThemeName } from "./is-same-theme-name";
import { ThemeRepository } from "./theme-repository.interface";
import { Theme } from "./theme.interface";
import { Database } from 'better-sqlite3'

export class SqliteThemeRepository implements ThemeRepository {
    private db: Database;

    constructor(db: Database) {
        this.db = db;
        this.createTableIfNotExists();
    }

    getAll(page: number, limit: number): Theme[] {
        const themes = this.db.prepare("SELECT THM_ID as id, THM_NAME as name, THM_CREATED_AT as created_at, THM_LAST_UPDATED_AT as last_updated_at FROM T_THEME_THM ORDER BY THM_CREATED_AT DESC, THM_ID DESC LIMIT ? OFFSET ?").all(limit, pageOffset(page, limit)) as Theme[];
        return themes;
    }

    getById(id: string): Theme | undefined {
        const theme = this.db.prepare("SELECT THM_ID as id, THM_NAME as name, THM_CREATED_AT as created_at, THM_LAST_UPDATED_AT as last_updated_at FROM T_THEME_THM WHERE THM_ID = ?").get(id) as Theme | undefined;
        return theme;
    }

    count(): number {
        const row = this.db.prepare("SELECT COUNT(THM_ID) as count FROM T_THEME_THM").get() as { count: number };
        return row.count;
    }

    insert(theme: Theme): void {
        const stmt = this.db.prepare("INSERT INTO T_THEME_THM (THM_ID, THM_NAME, THM_CREATED_AT, THM_LAST_UPDATED_AT) VALUES (?, ?, ?, ?)");
        stmt.run(theme.id, theme.name, theme.created_at, theme.last_updated_at);
    }

    update(theme: Theme): void {
        const statement = this.db.prepare("UPDATE T_THEME_THM SET THM_NAME = ?, THM_LAST_UPDATED_AT = ? WHERE THM_ID = ?");
        statement.run(theme.name, theme.last_updated_at, theme.id);
    }

    delete(id: string): void {
        const statement = this.db.prepare("DELETE FROM T_THEME_THM WHERE THM_ID = ?");
        statement.run(id);
    }

    getByName(name: string): Theme | undefined {
        // COLLATE NOCASE folds the ASCII letters only: the names are compared here (#318).
        const themes = this.db.prepare("SELECT THM_ID as id, THM_NAME as name, THM_CREATED_AT as created_at, THM_LAST_UPDATED_AT as last_updated_at FROM T_THEME_THM").all() as Theme[];
        return themes.find(theme => isSameThemeName(theme.name, name));
    }

    isUsedInQuestions(id: string): boolean {
        const count = this.db.prepare("SELECT COUNT(QST_ID) FROM T_QUESTION_QST WHERE QST_THEME_ID = ?").pluck().get(id) as number;
        return count > 0;
    }

    private createTableIfNotExists() {
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_THEME_THM (
            THM_ID TEXT NOT NULL PRIMARY KEY,
            THM_NAME TEXT NOT NULL,
            THM_CREATED_AT TEXT NOT NULL,
            THM_LAST_UPDATED_AT TEXT
        )`).run();
    }
}
