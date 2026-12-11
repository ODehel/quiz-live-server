import { mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEDIA_FILENAME_PATTERN } from '../questions/media-format';
import { SOUND_FILENAME_PATTERN } from '../sounds/sound-file';
import { DiskMediaStorage } from './disk-media-storage';

// The real disk, except when a test fills it: a write then puts the first half of its bytes, keeps its path in refused, and refuses with ENOSPC.
const disk = vi.hoisted(() => ({ full: false, refused: '' }));

vi.mock('node:fs/promises', async (importOriginal) => {
    const fs = await importOriginal<typeof import('node:fs/promises')>();
    const writeFile = async (path: string, content: Buffer): Promise<void> => {
        if (!disk.full) {
            return fs.writeFile(path, content);
        }
        await fs.writeFile(path, content.subarray(0, content.length / 2));
        disk.refused = path;
        throw Object.assign(new Error(`ENOSPC: no space left on device, write '${path}'`), { code: 'ENOSPC' });
    };
    return { ...fs, writeFile };
});

let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'quiz-media-storage-'));
    disk.full = false;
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

describe('US-016/CA-3 and CA-4 (decision #208) - A write that fails keeps the previous file of that name', () => {
    it('refuses, and keeps the previous content, when the disk fills up during the write', async () => {
        const storage = new DiskMediaStorage(root);
        await storage.write('id-image.jpg', Buffer.from('previous'));
        disk.full = true;

        await expect(storage.write('id-image.jpg', Buffer.from('replacement'))).rejects.toMatchObject({ code: 'ENOSPC' });

        expect(readFileSync(join(root, 'id-image.jpg'), 'utf8')).toBe('previous');
    });

    it('leaves no other file in the directory when the disk fills up during the write', async () => {
        const storage = new DiskMediaStorage(root);
        await storage.write('id-image.jpg', Buffer.from('previous'));
        disk.full = true;

        await expect(storage.write('id-image.jpg', Buffer.from('replacement'))).rejects.toMatchObject({ code: 'ENOSPC' });

        expect(readdirSync(root)).toEqual(['id-image.jpg']);
    });

    it('refuses a name taken by a directory, and leaves the directory, its content and no other file', async () => {
        mkdirSync(join(root, 'id-audio.wav'));
        writeFileSync(join(root, 'id-audio.wav', 'inside'), 'kept');

        await expect(new DiskMediaStorage(root).write('id-audio.wav', Buffer.from('replacement'))).rejects.toThrow();

        expect(readdirSync(root)).toEqual(['id-audio.wav']);
        expect(readFileSync(join(root, 'id-audio.wav', 'inside'), 'utf8')).toBe('kept');
    });
});

describe('US-016/CA-37 and US-017/CA-44 (decision #208) - The bytes are written next to the file, under a name that is never served', () => {
    it.each([
        ['a question', 'id-image.jpg', MEDIA_FILENAME_PATTERN],
        ['a question', 'id-audio.wav', MEDIA_FILENAME_PATTERN],
        ['a jingle', 'id.wav', SOUND_FILENAME_PATTERN]
    ])('writes the bytes of a media of %s, %s, in the same directory under a name out of the pattern of its GET', async (_owner, filename, served) => {
        disk.full = true;

        await expect(new DiskMediaStorage(root).write(filename, Buffer.from('content'))).rejects.toMatchObject({ code: 'ENOSPC' });

        expect(dirname(disk.refused)).toBe(root);
        expect(basename(disk.refused)).not.toMatch(served);
    });
});

describe('US-016/CA-3 and CA-4 (decision #208) - Two writes of the same name at the same time', () => {
    it('both succeed, and leave one of the two contents and no other file', async () => {
        const storage = new DiskMediaStorage(root);

        await Promise.all([storage.write('id-image.jpg', Buffer.from('first')), storage.write('id-image.jpg', Buffer.from('second'))]);

        expect(['first', 'second']).toContain(readFileSync(join(root, 'id-image.jpg'), 'utf8'));
        expect(readdirSync(root)).toEqual(['id-image.jpg']);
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
