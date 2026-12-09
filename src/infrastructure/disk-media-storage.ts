import { mkdirSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaFiles } from '../common/media-files.interface';
import { MediaStorage } from '../common/media-storage.interface';

export class DiskMediaStorage implements MediaStorage, MediaFiles {
    constructor(private directory: string) {
        mkdirSync(directory, { recursive: true });
    }

    write(filename: string, content: Buffer): Promise<void> {
        return writeFile(join(this.directory, filename), content);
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
