import { Database } from 'better-sqlite3';
import { StoredSound } from "./sound.interface";

const COLUMNS = "SND_ID as id, SND_NAME as name, SND_FILENAME as filename, SND_CREATED_AT as created_at";

export class SqliteSoundRepository {
    constructor(private db: Database) {
        this.db.prepare(`CREATE TABLE IF NOT EXISTS T_SOUND_SND
        (
            SND_ID         TEXT PRIMARY KEY,
            SND_NAME       TEXT NOT NULL UNIQUE COLLATE NOCASE,
            SND_FILENAME   TEXT NOT NULL UNIQUE,
            SND_CREATED_AT TEXT NOT NULL
        )`).run();
    }

    insert(sound: StoredSound): void {
        this.db.prepare("INSERT INTO T_SOUND_SND (SND_ID, SND_NAME, SND_FILENAME, SND_CREATED_AT) VALUES (?, ?, ?, ?)").run(sound.id, sound.name, sound.filename, sound.created_at);
    }

    getById(id: string): StoredSound | undefined {
        return this.db.prepare(`SELECT ${COLUMNS} FROM T_SOUND_SND WHERE SND_ID = ?`).get(id) as StoredSound | undefined;
    }
}
