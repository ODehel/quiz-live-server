import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectTo, newRegistry } from "../test-support/system-sound-buzzers";
import { UserRole } from "../users/user-role";
import { ConnectionRegistry } from "./connection-registry";
import { JinglePlayer } from "./jingle-player";
import { WsEventReporter } from "./ws-event-reporter.interface";

const SOUND_ID = "019d9a00-0000-7000-8000-000000000001";
const URL = `http://192.168.1.10:3000/uploads/sounds/${SOUND_ID}.wav`;
const JINGLE_MESSAGE = JSON.stringify({ type: "play_sound_url", sound_id: SOUND_ID, url: URL });

let registry: ConnectionRegistry;
let reporter: Pick<WsEventReporter, "soundPlayed" | "soundNoTargets" | "soundTargetNotConnected" | "soundSendFailed">;
let jingles: JinglePlayer;

beforeEach(() => {
    registry = newRegistry();
    reporter = { soundPlayed: vi.fn(), soundNoTargets: vi.fn(), soundTargetNotConnected: vi.fn(), soundSendFailed: vi.fn() };
    jingles = new JinglePlayer(registry, reporter);
});

const connect = (sub: string, role: UserRole, send = vi.fn()) => connectTo(registry, sub, role, send);

describe("US-017/CA-23 - JinglePlayer.play(soundId, url, []) plays the jingle on every buzzer connected", () => {
    it("should send play_sound_url with the jingle and its url to each buzzer connected, and nothing to the admin", () => {
        const first = connect("A", UserRole.PLAYER);
        const admin = connect("admin", UserRole.ADMIN);
        const second = connect("B", UserRole.PLAYER);

        jingles.play(SOUND_ID, URL, []);

        expect(first).toHaveBeenCalledExactlyOnceWith(JINGLE_MESSAGE);
        expect(second).toHaveBeenCalledExactlyOnceWith(JINGLE_MESSAGE);
        expect(admin).not.toHaveBeenCalled();
    });
});

describe("US-017/CA-30 - A jingle played is reported with the usernames asked for and the buzzers reached", () => {
    it("should report the jingle as played on every buzzer, with no username asked for and the number of buzzers connected that it reached", () => {
        connect("A", UserRole.PLAYER);
        connect("admin", UserRole.ADMIN);
        connect("B", UserRole.PLAYER);

        jingles.play(SOUND_ID, URL, []);

        expect(reporter.soundPlayed).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID, targets_requested: 0, targets_reached: 2 });
        expect(reporter.soundNoTargets).not.toHaveBeenCalled();
    });
});

describe("US-017/CA-30 - A jingle without any buzzer connected to receive it is not an error", () => {
    it("should only report that there is no target, without throwing, when no buzzer but the admin is connected", () => {
        const admin = connect("admin", UserRole.ADMIN);

        expect(() => jingles.play(SOUND_ID, URL, [])).not.toThrow();

        expect(reporter.soundNoTargets).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID });
        expect(reporter.soundPlayed).not.toHaveBeenCalled();
        expect(admin).not.toHaveBeenCalled();
    });
});

describe("US-017/CA-30 - A buzzer that cannot be sent a jingle keeps neither the others from it nor the master from playing", () => {
    it("should not throw, report the failure with the jingle, the buzzer and the error, and send the jingle to the other buzzers", () => {
        connect("A", UserRole.PLAYER, vi.fn(() => { throw new Error("socket broken"); }));
        const healthy = connect("B", UserRole.PLAYER);

        expect(() => jingles.play(SOUND_ID, URL, [])).not.toThrow();

        expect(healthy).toHaveBeenCalledExactlyOnceWith(JINGLE_MESSAGE);
        expect(reporter.soundSendFailed).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID, username: "user-A", error: "socket broken" });
        expect(reporter.soundPlayed).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID, targets_requested: 0, targets_reached: 1 });
    });

    it("should report what is thrown as text when it is not an error", () => {
        const throwText = (): never => { throw "closed" as unknown; };
        connect("A", UserRole.PLAYER, vi.fn(throwText));

        jingles.play(SOUND_ID, URL, []);

        expect(reporter.soundSendFailed).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID, username: "user-A", error: "closed" });
    });
});

describe("US-017/CA-22 and CA-24 - JinglePlayer.play(soundId, url, usernames) plays the jingle on the buzzers named, and reports the ones that are not connected", () => {
    it("should send the jingle to the buzzers named only, once each even when a username is given twice, and report the distinct usernames asked for", () => {
        const named = connect("A", UserRole.PLAYER);
        const other = connect("B", UserRole.PLAYER);
        const alsoNamed = connect("C", UserRole.PLAYER);

        jingles.play(SOUND_ID, URL, ["user-C", "user-A", "user-C"]);

        expect(named).toHaveBeenCalledExactlyOnceWith(JINGLE_MESSAGE);
        expect(alsoNamed).toHaveBeenCalledExactlyOnceWith(JINGLE_MESSAGE);
        expect(other).not.toHaveBeenCalled();
        expect(reporter.soundPlayed).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID, targets_requested: 2, targets_reached: 2 });
    });

    it("should report each username that is no buzzer connected once, with the jingle, and send the jingle to the others named", () => {
        const named = connect("A", UserRole.PLAYER);
        const admin = connect("admin", UserRole.ADMIN);

        jingles.play(SOUND_ID, URL, ["user-A", "user-Z", "user-admin", "user-Z"]);

        expect(named).toHaveBeenCalledExactlyOnceWith(JINGLE_MESSAGE);
        expect(admin).not.toHaveBeenCalled();
        expect(reporter.soundTargetNotConnected).toHaveBeenCalledTimes(2);
        expect(reporter.soundTargetNotConnected).toHaveBeenCalledWith({ sound_id: SOUND_ID, username: "user-Z" });
        expect(reporter.soundTargetNotConnected).toHaveBeenCalledWith({ sound_id: SOUND_ID, username: "user-admin" });
        expect(reporter.soundPlayed).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID, targets_requested: 3, targets_reached: 1 });
    });

    it("should report the usernames that are not connected, then that there is no target, and send nothing, when none of the buzzers named is connected", () => {
        const notNamed = connect("A", UserRole.PLAYER);

        expect(() => jingles.play(SOUND_ID, URL, ["user-Z"])).not.toThrow();

        expect(notNamed).not.toHaveBeenCalled();
        expect(reporter.soundTargetNotConnected).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID, username: "user-Z" });
        expect(reporter.soundNoTargets).toHaveBeenCalledExactlyOnceWith({ sound_id: SOUND_ID });
        expect(reporter.soundPlayed).not.toHaveBeenCalled();
        expect(vi.mocked(reporter.soundTargetNotConnected).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(reporter.soundNoTargets).mock.invocationCallOrder[0]);
    });
});
