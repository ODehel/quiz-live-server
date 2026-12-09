import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { DiskMediaStorage } from "../infrastructure/disk-media-storage";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { as, useUploadFixture, wavOf } from "../test-support/upload-hub";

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
