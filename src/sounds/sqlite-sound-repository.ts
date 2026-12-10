import { Database } from 'better-sqlite3';
import { pageOffset } from "../common/page-offset";
import { SoundRepository } from "./sound-repository.interface";
import { StoredSound } from "./sound.interface";

const COLUMNS = "SND_ID as id, SND_NAME as name, SND_FILENAME as filename, SND_CREATED_AT as created_at";

export class SqliteSoundRepository implements SoundRepository {
    constructor(private db: Database) {
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_SOUND_SND
        (
            SND_ID         TEXT PRIMARY KEY,
            SND_NAME       TEXT NOT NULL UNIQUE COLLATE NOCASE,
            SND_FILENAME   TEXT NOT NULL UNIQUE,
            SND_CREATED_AT TEXT NOT NULL
        )`).run();
    }

    // A name taken (COLLATE NOCASE, US-017/CA-9) stores nothing and answers false; any other refusal of the database is thrown.
    insert(sound: StoredSound): boolean {
        return this.db.prepare("INSERT INTO T_SOUND_SND (SND_ID, SND_NAME, SND_FILENAME, SND_CREATED_AT) VALUES (?, ?, ?, ?) ON CONFLICT (SND_NAME) DO NOTHING")
            .run(sound.id, sound.name, sound.filename, sound.created_at).changes > 0;
    }

    getById(id: string): StoredSound | undefined {
        return this.db.prepare(`SELECT ${COLUMNS} FROM T_SOUND_SND WHERE SND_ID = ?`).get(id) as StoredSound | undefined;
    }

    getAll(page: number, limit: number): StoredSound[] {
        return this.db.prepare(`SELECT ${COLUMNS} FROM T_SOUND_SND ORDER BY SND_CREATED_AT DESC, SND_ID DESC LIMIT ? OFFSET ?`).all(limit, pageOffset(page, limit)) as StoredSound[];
    }

    count(): number {
        return this.db.prepare("SELECT COUNT(SND_ID) FROM T_SOUND_SND").pluck().get() as number;
    }

    // The column compares with COLLATE NOCASE: the case of the ASCII letters only is ignored (US-017/CA-9).
    isNameTaken(name: string): boolean {
        return this.db.prepare("SELECT COUNT(SND_ID) FROM T_SOUND_SND WHERE SND_NAME = ?").pluck().get(name) as number > 0;
    }

    delete(id: string): void {
        this.db.prepare("DELETE FROM T_SOUND_SND WHERE SND_ID = ?").run(id);
    }
}
