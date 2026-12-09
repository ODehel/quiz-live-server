import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiskMediaStorage } from './disk-media-storage';

let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'quiz-media-storage-'));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('US-016 (directory of the uploads) - The directory is created when the storage is built', () => {
    it('creates the directory, and the directories above it, when they do not exist', () => {
        const directory = join(root, 'uploads', 'questions');

        new DiskMediaStorage(directory);

        expect(statSync(directory).isDirectory()).toBe(true);
    });

    it('keeps the files of a directory that exists already', () => {
        const directory = join(root, 'questions');
        new DiskMediaStorage(directory);
        writeFileSync(join(directory, 'kept.jpg'), 'kept');

        new DiskMediaStorage(directory);

        expect(readFileSync(join(directory, 'kept.jpg'), 'utf8')).toBe('kept');
    });
});

describe('US-016/CA-1, CA-2 and CA-5 - The storage writes a file by its name', () => {
    it('writes the bytes of the content in a file of the directory', async () => {
        const storage = new DiskMediaStorage(root);

        await storage.write('id-image.jpg', Buffer.from([0xff, 0xd8, 0xff, 0x00]));

        expect([...readFileSync(join(root, 'id-image.jpg'))]).toEqual([0xff, 0xd8, 0xff, 0x00]);
    });

    it('replaces the content of a file that exists', async () => {
        const storage = new DiskMediaStorage(root);
        await storage.write('id-audio.wav', Buffer.from('first'));

        await storage.write('id-audio.wav', Buffer.from('second'));

        expect(readFileSync(join(root, 'id-audio.wav'), 'utf8')).toBe('second');
    });
});

describe('US-016/CA-3, CA-4, CA-15 and CA-16 - The storage removes a file by its name', () => {
    it('removes the file', async () => {
        const storage = new DiskMediaStorage(root);
        await storage.write('id-image.jpg', Buffer.from('content'));

        await storage.remove('id-image.jpg');

        expect(existsSync(join(root, 'id-image.jpg'))).toBe(false);
    });

    it('keeps the other files', async () => {
        const storage = new DiskMediaStorage(root);
        await storage.write('a-image.jpg', Buffer.from('a'));
        await storage.write('b-image.jpg', Buffer.from('b'));

        await storage.remove('a-image.jpg');

        expect(existsSync(join(root, 'b-image.jpg'))).toBe(true);
    });

    it('refuses a file that does not exist', async () => {
        const storage = new DiskMediaStorage(root);

        await expect(storage.remove('missing-image.jpg')).rejects.toMatchObject({ code: 'ENOENT' });
    });
});

describe('US-016/CA-31, CA-32 and CA-38 - The storage reads a file by its name', () => {
    it('reads the bytes of the file', async () => {
        writeFileSync(join(root, 'id-image.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0x01]));

        const content = await new DiskMediaStorage(root).read('id-image.jpg');

        expect([...content ?? []]).toEqual([0xff, 0xd8, 0xff, 0x01]);
    });

    it('reads nothing, without refusing, when no file has that name', async () => {
        await expect(new DiskMediaStorage(root).read('missing-image.jpg')).resolves.toBeUndefined();
    });

    it('refuses a name that cannot be read for another reason than its absence: a directory', async () => {
        mkdirSync(join(root, 'id-image.jpg'));

        await expect(new DiskMediaStorage(root).read('id-image.jpg')).rejects.toMatchObject({ code: 'EISDIR' });
    });
});
