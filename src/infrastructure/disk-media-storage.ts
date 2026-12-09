import { mkdirSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaStorage } from '../common/media-storage.interface';

export class DiskMediaStorage implements MediaStorage {
    constructor(private directory: string) {
        mkdirSync(directory, { recursive: true });
    }

    write(filename: string, content: Buffer): Promise<void> {
        return writeFile(join(this.directory, filename), content);
    }

    remove(filename: string): Promise<void> {
        return unlink(join(this.directory, filename));
    }
}
