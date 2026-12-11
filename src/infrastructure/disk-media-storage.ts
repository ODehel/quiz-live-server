import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaFiles } from '../common/media-files.interface';
import { MediaStorage } from '../common/media-storage.interface';

export class DiskMediaStorage implements MediaStorage, MediaFiles {
    constructor(private directory: string) {
        mkdirSync(directory, { recursive: true });
    }

    // The bytes go to a temporary file of the same directory, of a name of its own (two writes of the same name at once), that follows neither the pattern of the media of the questions nor that of the jingles
    // (never served), then the file is renamed over the final name. The temporary file is removed, at best, when either step fails.
    async write(filename: string, content: Buffer): Promise<void> {
        const temporary = join(this.directory, `${filename}.${randomUUID()}.tmp`);
        try {
            await writeFile(temporary, content);
            await rename(temporary, join(this.directory, filename));
        } catch (error) {
            await unlink(temporary).catch(() => undefined);
            throw error;
        }
    }

    remove(filename: string): Promise<void> {
        return unlink(join(this.directory, filename));
    }

    read(filename: string): Promise<Buffer | undefined> {
        return readFile(join(this.directory, filename)).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') {
                return undefined;
            }
            throw error;
        });
    }
}
