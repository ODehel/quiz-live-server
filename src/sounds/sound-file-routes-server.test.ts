import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { as, expectUnauthorized, INTERNAL_ERROR, standardError, useUploadFixture, wavOf } from "../test-support/upload-hub";

// US-017/CA-37 to CA-45 (decision #201) on the assembled hub: the real routes, the real middlewares and the real disk, the tokens of the admin and of a buzzer.
const SOUND_ID = "019d9a00-0000-7000-8000-000000000001";
const SOUND_FILE = `${SOUND_ID}.wav`;

const hub = useUploadFixture();

function startServer(maxRequestsPerMinute?: number): Promise<void> {
    return hub.start({ now: () => new Date(Date.UTC(2026, 11, 9, 10, 0, 0)) }, { maxRequestsPerMinute, soundRoute: { uuidValidator: new UuidFormatValidator(), soundFiles: new DiskMediaStorage(hub.uploads) } });
}

// The token of a buzzer is the player's; a null token is a request without token.
const fetchJingle = (filename: string, token: string | null = "player") => hub.server.inject({ method: "GET", url: `/uploads/sounds/${filename}`, headers: as(token) });

describe("US-017/CA-38 and CA-39 - A buzzer or the admin reads the file of a jingle", () => {
    beforeEach(() => startServer());

    it.each([["CA-38", "player"], ["CA-39", "admin"]])("%s: answers 200 to the token %s with the bytes of the file as stored, Content-Type audio/wav and Content-Length its size", async (_ca, token) => {
        const content = wavOf(300, 5);
        writeFileSync(join(hub.uploads, SOUND_FILE), content);

        const response = await fetchJingle(SOUND_FILE, token);

        expect(response.statusCode).toBe(200);
        expect(response.headers["content-type"]).toBe("audio/wav");
        expect(response.headers["content-length"]).toBe("300");
        expect(response.rawPayload.equals(content)).toBe(true);
    });
});

const UNKNOWN_RESOURCE = standardError(404, "NOT_FOUND", "The requested resource was not found.");

describe("US-017/CA-44 - A name out of the pattern <uuid>.wav is not found, and no file is read", () => {
    beforeEach(() => startServer());

    it.each([
        ["a file of the directory with another name", "kept.wav"],
        ["another extension", `${SOUND_ID}.mp3`],
        ["the extension in capitals", `${SOUND_ID}.WAV`],
        ["the name of the sound of a question", `${SOUND_ID}-audio.wav`],
        ["a name that is not a UUID", "not-a-uuid.wav"],
        ["a UUID with a prefix", `x${SOUND_ID}.wav`],
        ["a suffix after the extension", `${SOUND_FILE}.bak`]
    ])("answers 404 NOT_FOUND to %s, though the file is on the disk", async (_case, filename) => {
        writeFileSync(join(hub.uploads, filename), wavOf(100));
        const read = vi.spyOn(DiskMediaStorage.prototype, "read");

        const response = await fetchJingle(filename);

        expect([response.statusCode, response.json()]).toEqual([404, UNKNOWN_RESOURCE]);
        expect(read).not.toHaveBeenCalled();
    });

    it.each(["..", "%2e%2e", `..%2F${SOUND_FILE}`, `%2E%2E%5C${SOUND_FILE}`])("answers 404 NOT_FOUND to the name %s, and reads nothing out of the directory of the jingles", async (filename) => {
        const read = vi.spyOn(DiskMediaStorage.prototype, "read");

        const response = await fetchJingle(filename);

        expect([response.statusCode, response.json()]).toEqual([404, UNKNOWN_RESOURCE]);
        expect(read).not.toHaveBeenCalled();
    });
});

describe("US-017/CA-40 - A name of the pattern without a file is not found", () => {
    beforeEach(() => startServer());

    it.each([
        ["never uploaded", []],
        ["of another jingle than the ones on the disk", ["019d9a00-0000-7000-8000-000000000002.wav"]]
    ])("answers 404 NOT_FOUND to the file of a jingle %s", async (_case, onDisk) => {
        onDisk.forEach(name => writeFileSync(join(hub.uploads, name), wavOf(100)));

        const response = await fetchJingle(SOUND_FILE);

        expect([response.statusCode, response.json()]).toEqual([404, UNKNOWN_RESOURCE]);
    });
});

describe("US-017/CA-41 - A client without a valid token is refused before the name is judged", () => {
    beforeEach(() => startServer());

    it.each([["of the pattern", SOUND_FILE], ["out of the pattern, which is refused with 401 and not with 404", "kept.wav"]])("answers 401 UNAUTHORIZED to a name %s, and reads no file", async (_case, filename) => {
        writeFileSync(join(hub.uploads, SOUND_FILE), wavOf(100));
        const read = vi.spyOn(DiskMediaStorage.prototype, "read");

        await expectUnauthorized(token => fetchJingle(filename, token));

        expect(read).not.toHaveBeenCalled();
    });
});

describe("US-017 (annex CA-InternalError) - A file of a jingle that cannot be read", () => {
    beforeEach(() => startServer());

    it("answers the standard 500 body, without the cause, when the name is the one of a directory", async () => {
        mkdirSync(join(hub.uploads, SOUND_FILE));

        const response = await fetchJingle(SOUND_FILE);

        expect([response.statusCode, response.json()]).toEqual([500, INTERNAL_ERROR]);
    });
});
