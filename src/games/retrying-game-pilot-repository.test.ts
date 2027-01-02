import { beforeEach, describe, expect, it, vi } from "vitest";
import { RetryingGamePilotRepository } from "./retrying-game-pilot-repository";
import { GameInErrorError } from "./game-in-error-error";
import { InvalidTransitionError } from "./invalid-transition-error";
import { NotFoundError } from "../common/not-found-error";
import { GamePilotRepository } from "./game-pilot-repository.interface";
import { gameIdOf } from "./game-id";
import { buzzerSubOf } from "./buzzer-sub";
import { participantOrderOf } from "./participant-order";
import { questionIdOf } from "../questions/question-id";
import { Pause } from "../common/pause.interface";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const QUESTION_ID = questionIdOf("019d6cdd-0000-7000-8000-000000000001");
const AT = "2026-12-23T22:00:00.000Z";
const SQLITE_FAILURE = new Error("SQLITE_IOERR: disk I/O error");

type Write = "transition" | "moveToQuestion" | "closeQuestion";

// Each write of the pilot, called the way the pilot calls it.
const WRITES: Array<[Write, (repository: GamePilotRepository) => void]> = [
    ["transition", repository => repository.transition(GAME_ID, "QUESTION_OPEN", AT)],
    ["moveToQuestion", repository => repository.moveToQuestion(GAME_ID, 2, AT)],
    ["closeQuestion", repository => repository.closeQuestion(GAME_ID, [], AT)]
];

let inner: { [method in keyof GamePilotRepository]: ReturnType<typeof vi.fn> };
let pauses: number[];
let repository: RetryingGamePilotRepository;

beforeEach(() => {
    inner = {
        getActive: vi.fn(), getLast: vi.fn(), transition: vi.fn(), moveToQuestion: vi.fn(), participantOfBuzzer: vi.fn(),
        participantScores: vi.fn(), savedResultOf: vi.fn(), closeQuestion: vi.fn()
    };
    pauses = [];
    const pause: Pause = { for: delayMs => { pauses.push(delayMs); } };
    repository = new RetryingGamePilotRepository(inner as unknown as GamePilotRepository, pause);
});

// The writes that fail the given number of times, then go through.
function failing(write: Write, times: number): void {
    for (let failure = 0; failure < times; failure++) {
        inner[write].mockImplementationOnce(() => { throw SQLITE_FAILURE; });
    }
}

describe.each(WRITES)("US-011/CA-35 and US-012/CA-29 the %s of the pilot is tried up to three times", (write, call) => {
    it("writes once and does not wait when the write goes through", () => {
        call(repository);
        expect(inner[write]).toHaveBeenCalledTimes(1);
        expect(pauses).toEqual([]);
    });

    it("tries again after 100 ms when the first attempt fails", () => {
        failing(write, 1);
        call(repository);
        expect(inner[write]).toHaveBeenCalledTimes(2);
        expect(pauses).toEqual([100]);
    });

    it("tries a third time after 200 ms more when the second attempt fails, and gives up the waiting once it goes through", () => {
        failing(write, 2);
        call(repository);
        expect(inner[write]).toHaveBeenCalledTimes(3);
        expect(pauses).toEqual([100, 200]);
        expect(inner.transition).toHaveBeenCalledTimes(write === "transition" ? 3 : 0);
    });

    it("US-011/CA-36 puts the game in IN_ERROR with the date of the write, without waiting after the third failure, and throws what the game is in error for", () => {
        failing(write, 3);
        let thrown: unknown;
        try { call(repository); } catch (error) { thrown = error; }
        expect(inner[write]).toHaveBeenCalledTimes(write === "transition" ? 4 : 3);
        expect(pauses).toEqual([100, 200]);
        expect(inner.transition).toHaveBeenLastCalledWith(GAME_ID, "IN_ERROR", AT);
        expect(thrown).toBeInstanceOf(GameInErrorError);
        expect(thrown).toMatchObject({ gameId: GAME_ID, cause: SQLITE_FAILURE, message: `The game ${GAME_ID} is in error: a write failed every attempt.` });
    });

    it("throws the failure of the save, and not that the game is in error, when the game cannot be put in IN_ERROR either", () => {
        failing(write, 3);
        inner.transition.mockImplementationOnce(() => { throw new Error("SQLITE_IOERR: still failing"); });
        expect(() => call(repository)).toThrow(SQLITE_FAILURE);
    });

    it.each([
        ["a transition that the machine does not have", new InvalidTransitionError("COMPLETED", "QUESTION_OPEN")],
        ["a game that is not stored", new NotFoundError()]
    ])("throws the refusal of %s at once, without trying again nor putting the game in IN_ERROR (CA-3)", (_case, refusal) => {
        inner[write].mockImplementationOnce(() => { throw refusal; });
        expect(() => call(repository)).toThrow(refusal);
        expect(inner[write]).toHaveBeenCalledTimes(1);
        expect(inner.transition).toHaveBeenCalledTimes(write === "transition" ? 1 : 0);
        expect(pauses).toEqual([]);
    });
});

describe("The reads of the pilot go through as they are, without any waiting", () => {
    it.each([
        ["getActive", (read: GamePilotRepository) => read.getActive()],
        ["getLast", (read: GamePilotRepository) => read.getLast()],
        ["participantScores", (read: GamePilotRepository) => read.participantScores(GAME_ID)],
        ["participantOfBuzzer", (read: GamePilotRepository) => read.participantOfBuzzer(GAME_ID, buzzerSubOf("quiz_buzzer_01"))],
        ["savedResultOf", (read: GamePilotRepository) => read.savedResultOf(GAME_ID, QUESTION_ID, participantOrderOf(1))]
    ] as const)("%s is read once and answers what the database answers", (method, call) => {
        inner[method].mockReturnValue("read");
        expect(call(repository)).toBe("read");
        expect(inner[method]).toHaveBeenCalledTimes(1);
        expect(pauses).toEqual([]);
    });
});
