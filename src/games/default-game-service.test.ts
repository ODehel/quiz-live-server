import { beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../common/clock.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { DefaultGameService } from "./default-game-service";
import { GameRepository } from "./game-repository.interface";
import { QuizExistenceChecker } from "./quiz-existence-checker.interface";
import { ValidationError } from "../common/validation-error";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { QuizNotFoundError } from "./quiz-not-found-error";
import { ActiveGameExistsError } from "./active-game-exists-error";
import { InvalidTransitionError } from "./invalid-transition-error";
import { GameAlreadyStartedError } from "./game-already-started-error";
import { ImmutableFieldError } from "./immutable-field-error";
import { NotFoundError } from "../common/not-found-error";
import { Game } from "./game.interface";
import { GameStatus } from "./game-status.interface";
import { ConnectedBuzzers } from "./connected-buzzers.interface";
import { buzzerSubOf } from "./buzzer-sub";
import { GameMemory } from "./game-memory.interface";
import { GameStartAnnouncer } from "./game-start-announcer.interface";
import { GameAbandonmentAnnouncer } from "./game-abandonment-announcer.interface";
import { GameCompletionAnnouncer } from "./game-completion-announcer.interface";
import { QuizSummaries } from "./quiz-summaries.interface";
import { gameIdOf } from "./game-id";
import { quizIdOf } from "../quizzes/quiz-id";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");

let clock: Clock;
let uuidGenerator: UuidGenerator;
let gameRepository: GameRepository;
let quizExistenceChecker: QuizExistenceChecker;
let connectedBuzzers: ConnectedBuzzers;
let gameMemory: GameMemory;
let quizSummaries: QuizSummaries;
let gameStartAnnouncer: GameStartAnnouncer;
let gameAbandonmentAnnouncer: GameAbandonmentAnnouncer;
let gameCompletionAnnouncer: GameCompletionAnnouncer;
let service: DefaultGameService;

beforeEach(() => {
    clock = { now: vi.fn().mockReturnValue(new Date("2026-11-28T10:00:00Z")) };
    uuidGenerator = { generate: vi.fn().mockReturnValue(GAME_ID) };
    gameRepository = { insertIfNoActiveGame: vi.fn().mockReturnValue(true), getById: vi.fn(), start: vi.fn(), transition: vi.fn(), replaceParticipants: vi.fn(), renameParticipants: vi.fn(), delete: vi.fn(), getAll: vi.fn(), hasGameOf: vi.fn(), hasActiveGameOf: vi.fn(), isInActiveGame: vi.fn(), hasAnswerFor: vi.fn(), count: vi.fn() };
    quizExistenceChecker = { exists: vi.fn().mockReturnValue(true) };
    connectedBuzzers = { inConnectionOrder: vi.fn().mockReturnValue([]) };
    gameMemory = { forgetGame: vi.fn() };
    quizSummaries = { summaryOf: vi.fn().mockReturnValue({ name: "Culture générale", question_count: 10 }) };
    gameStartAnnouncer = { announce: vi.fn() };
    gameAbandonmentAnnouncer = { announce: vi.fn() };
    gameCompletionAnnouncer = { announce: vi.fn() };
    service = new DefaultGameService(clock, uuidGenerator, gameRepository, quizExistenceChecker, new UuidFormatValidator(), connectedBuzzers, gameMemory, quizSummaries, gameStartAnnouncer, gameAbandonmentAnnouncer, gameCompletionAnnouncer, gameRepository);
});

function create(participants: string[], quizId: string = QUIZ_ID) {
    return () => service.createGame({ quiz_id: quizId, participants });
}

function namesOf(count: number): string[] {
    return Array.from({ length: count }, (_, index) => `Joueur ${index + 1}`);
}

describe("US-010/CA-1 to CA-4 and CA-10 - DefaultGameService.createGame(input)", () => {
    it("should return the game with a generated id, the quiz, the PENDING status, the current date as creation date, no last update and the participants numbered from 1", () => {
        const game = service.createGame({ quiz_id: QUIZ_ID, participants: ["Alice", "Bob", "Charlie"] });

        expect(game).toEqual({
            participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }, { order: 3, name: "Charlie" }],
            status: "PENDING",
            last_updated_at: null,
            created_at: "2026-11-28T10:00:00.000Z",
            quiz_id: QUIZ_ID,
            id: GAME_ID
        });
    });
    it("should hand the game it returns to the repository", () => {
        const game = service.createGame({ quiz_id: QUIZ_ID, participants: ["Zoé", "Alice"] });

        expect(gameRepository.insertIfNoActiveGame).toHaveBeenCalledExactlyOnceWith(game);
    });
});

describe("US-010/CA-5 - DefaultGameService.createGame(input) judges the form of the quiz id", () => {
    it.each(["pas-un-uuid", "", "019d6cdd-30db-7437-ac57-5826c069522"])("should refuse the quiz id %j with INVALID_UUID and store nothing", (quizId) => {
        expect(create(["Alice"], quizId)).toThrow(InvalidUuidError);
        expect(quizExistenceChecker.exists).not.toHaveBeenCalled();
        expect(gameRepository.insertIfNoActiveGame).not.toHaveBeenCalled();
    });
    it("should judge the form of the id, not its version: the id of the example of CA-6 is a quiz to look for", () => {
        vi.mocked(quizExistenceChecker.exists).mockReturnValue(false);

        expect(create(["Alice"], "018e4f5a-0000-0000-0000-000000000000")).toThrow(QuizNotFoundError);
    });
});

describe("US-010/CA-6 - DefaultGameService.createGame(input) requires an existing quiz", () => {
    it("should ask whether the quiz of the request exists", () => {
        create(["Alice"])();

        expect(quizExistenceChecker.exists).toHaveBeenCalledExactlyOnceWith(QUIZ_ID);
    });
    it("should refuse an unknown quiz with QUIZ_NOT_FOUND, before looking for an active game, and store nothing", () => {
        vi.mocked(quizExistenceChecker.exists).mockReturnValue(false);

        expect(create(["Alice"])).toThrow(QuizNotFoundError);
        expect(gameRepository.insertIfNoActiveGame).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-7 - DefaultGameService.createGame(input) keeps a single active game", () => {
    it("should refuse the game the repository does not store because a game is active", () => {
        vi.mocked(gameRepository.insertIfNoActiveGame).mockReturnValue(false);

        expect(create(["Alice"])).toThrow(ActiveGameExistsError);
    });
});

describe("US-010/CA-8 - DefaultGameService.createGame(input) requires 1 to 10 participants", () => {
    it.each([
        ["no participant", 0],
        ["11 participants", 11]
    ])("should refuse %s and store nothing", (_label, count) => {
        expect(create(namesOf(count))).toThrow(ValidationError);
        expect(create(namesOf(count))).toThrow("Game participants must contain 1 to 10 entries.");
        expect(gameRepository.insertIfNoActiveGame).not.toHaveBeenCalled();
    });
    it.each([1, 10])("should accept %i participant(s) and number them up to that count", (count) => {
        const game = service.createGame({ quiz_id: QUIZ_ID, participants: namesOf(count) });

        expect(game.participants.map(participant => participant.order)).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    });
});

describe("US-010/CA-9 - DefaultGameService.createGame(input) judges the form of each participant name", () => {
    const NAME_RULES = "Participant name must be a string of 1 to 50 characters.";

    it.each([
        ["an empty name", ""],
        ["a name of 51 characters", "A".repeat(51)],
        ["a name of 51 characters made of emoji", "🦄".repeat(51)],
        ["a number", 42],
        ["null", null],
        ["an array", ["Alice"]],
        ["an object", { name: "Alice" }]
    ])("should refuse %s, with the rules of the name, and store nothing", (_label, name) => {
        const create = () => service.createGame({ quiz_id: QUIZ_ID, participants: ["Alice", name as string] });

        expect(create).toThrow(ValidationError);
        expect(create).toThrow(NAME_RULES);
        expect(gameRepository.insertIfNoActiveGame).not.toHaveBeenCalled();
    });
    it.each([
        ["a name of 1 character", "A"],
        ["a name of 50 characters", "A".repeat(50)],
        ["a name of 50 characters made of emoji, counted as characters", "🦄".repeat(50)]
    ])("should accept %s", (_label, name) => {
        expect(service.createGame({ quiz_id: QUIZ_ID, participants: [name] }).participants).toEqual([{ order: 1, name }]);
    });
});

describe("US-010/CA-9a - DefaultGameService.createGame(input) requires unique names", () => {
    it("should refuse a name that appears twice, naming it, and store nothing", () => {
        expect(create(["Alice", "Bob", "Alice"])).toThrow(ValidationError);
        expect(create(["Alice", "Bob", "Alice"])).toThrow('Participant name "Alice" is not unique.');
        expect(gameRepository.insertIfNoActiveGame).not.toHaveBeenCalled();
    });
    it("should name the first name that appears again, in the order of the request", () => {
        expect(create(["Bob", "Alice", "Alice", "Bob"])).toThrow('Participant name "Alice" is not unique.');
    });
    it("should compare names as written: another case, an accent or a blank at the edge makes another name (the CDC says nothing)", () => {
        const game = service.createGame({ quiz_id: QUIZ_ID, participants: ["Alice", "alice", "Alicé", "Alice "] });

        expect(game.participants.map(participant => participant.name)).toEqual(["Alice", "alice", "Alicé", "Alice "]);
    });
});

describe("US-010/CA-19 - DefaultGameService.getGameById(id) reads a game", () => {
    it("should return the game the repository holds under the id", () => {
        const stored: Game = { id: GAME_ID, quiz_id: QUIZ_ID, status: "OPEN", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: "2026-11-28T10:05:00.000Z", participants: [{ order: 1, name: "Alice" }] };
        vi.mocked(gameRepository.getById).mockReturnValue(stored);

        expect(service.getGameById(GAME_ID)).toBe(stored);
        expect(gameRepository.getById).toHaveBeenCalledExactlyOnceWith(GAME_ID);
    });
});

describe("US-010/CA-21 - DefaultGameService.getGameById(id) judges the form of the id", () => {
    it.each(["pas-un-uuid", "", "019d9a00-0000-7000-8000-00000000000"])("should refuse the id %j with INVALID_UUID, without looking for a game", (id) => {
        expect(() => service.getGameById(id)).toThrow(InvalidUuidError);
        expect(gameRepository.getById).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-20 - DefaultGameService.getGameById(id) refuses a game that does not exist", () => {
    it("should refuse an id the repository holds no game for with NotFoundError", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(undefined);

        expect(() => service.getGameById(GAME_ID)).toThrow(NotFoundError);
    });
});

const PENDING_GAME: Game = {
    id: GAME_ID, quiz_id: QUIZ_ID, status: "PENDING", created_at: "2026-11-28T09:00:00.000Z", last_updated_at: null,
    participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Bob" }, { order: 3, name: "Charlie" }]
};

describe("US-010/CA-59 - DefaultGameService.startGame(id) opens a PENDING game", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should return the game OPEN, with the current date as last update date and no buzzer for its participants when no buzzer is connected", () => {
        const game = service.startGame(GAME_ID);

        expect(game).toEqual({
            id: GAME_ID, quiz_id: QUIZ_ID, status: "OPEN", created_at: "2026-11-28T09:00:00.000Z", last_updated_at: "2026-11-28T10:00:00.000Z",
            participants: [{ order: 1, name: "Alice", buzzer_username: null }, { order: 2, name: "Bob", buzzer_username: null }, { order: 3, name: "Charlie", buzzer_username: null }]
        });
    });
    it("should hand the id, the date of the opening and the buzzers assigned to the repository", () => {
        service.startGame(GAME_ID);

        expect(gameRepository.start).toHaveBeenCalledExactlyOnceWith(GAME_ID, "2026-11-28T10:00:00.000Z", []);
    });
});

function connect(...usernames: string[]): void {
    vi.mocked(connectedBuzzers.inConnectionOrder).mockReturnValue(usernames.map(username => ({ sub: buzzerSubOf(`sub-of-${username}`), username })));
}

describe("US-010/CA-65 and CA-68 - DefaultGameService.startGame(id) assigns the buzzers connected to the participants in order", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should assign the N-th buzzer connected to the participant of order N, and name its username in the game it returns", () => {
        connect("quiz_buzzer_03", "quiz_buzzer_01", "quiz_buzzer_02");

        const game = service.startGame(GAME_ID);

        expect(game.participants).toEqual([
            { order: 1, name: "Alice", buzzer_username: "quiz_buzzer_03" },
            { order: 2, name: "Bob", buzzer_username: "quiz_buzzer_01" },
            { order: 3, name: "Charlie", buzzer_username: "quiz_buzzer_02" }
        ]);
    });
    it("should hand the subject of each buzzer assigned, with the order of its participant, to the repository", () => {
        connect("quiz_buzzer_03", "quiz_buzzer_01", "quiz_buzzer_02");

        service.startGame(GAME_ID);

        expect(gameRepository.start).toHaveBeenCalledExactlyOnceWith(GAME_ID, "2026-11-28T10:00:00.000Z", [
            { order: 1, sub: "sub-of-quiz_buzzer_03" }, { order: 2, sub: "sub-of-quiz_buzzer_01" }, { order: 3, sub: "sub-of-quiz_buzzer_02" }
        ]);
    });
});

describe("US-010/CA-66 and CA-67 - DefaultGameService.startGame(id) when buzzers and participants are not as many", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should leave the last participants without buzzer when fewer buzzers are connected than participants", () => {
        connect("quiz_buzzer_03");

        const game = service.startGame(GAME_ID);

        expect(game.participants.map(participant => participant.buzzer_username)).toEqual(["quiz_buzzer_03", null, null]);
        expect(gameRepository.start).toHaveBeenCalledExactlyOnceWith(GAME_ID, "2026-11-28T10:00:00.000Z", [{ order: 1, sub: "sub-of-quiz_buzzer_03" }]);
    });
    it("should assign only the first buzzers connected, as many as there are participants, when more buzzers are connected", () => {
        connect("quiz_buzzer_01", "quiz_buzzer_02", "quiz_buzzer_03", "quiz_buzzer_04", "quiz_buzzer_05");

        const game = service.startGame(GAME_ID);

        expect(game.participants.map(participant => participant.buzzer_username)).toEqual(["quiz_buzzer_01", "quiz_buzzer_02", "quiz_buzzer_03"]);
        expect(gameRepository.start).toHaveBeenCalledExactlyOnceWith(GAME_ID, "2026-11-28T10:00:00.000Z", [
            { order: 1, sub: "sub-of-quiz_buzzer_01" }, { order: 2, sub: "sub-of-quiz_buzzer_02" }, { order: 3, sub: "sub-of-quiz_buzzer_03" }
        ]);
    });
});

describe("US-010/CA-69 - DefaultGameService.startGame(id) announces the start with the quiz and the participants", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should announce the name of the quiz of the game, its number of questions and the number of participants, not that of the buzzers, with the name of the participant of each buzzer that has a seat", () => {
        connect("quiz_buzzer_03", "quiz_buzzer_01");

        service.startGame(GAME_ID);

        expect(quizSummaries.summaryOf).toHaveBeenCalledExactlyOnceWith(QUIZ_ID);
        expect(gameStartAnnouncer.announce).toHaveBeenCalledExactlyOnceWith({ quiz_name: "Culture générale", question_count: 10, player_count: 3 }, [
            { sub: buzzerSubOf("sub-of-quiz_buzzer_03"), participant_name: "Alice" }, { sub: buzzerSubOf("sub-of-quiz_buzzer_01"), participant_name: "Bob" }
        ]);
    });
    it("should announce after the start is written, so that a buzzer is never told of a start that failed", () => {
        service.startGame(GAME_ID);

        expect(vi.mocked(gameRepository.start).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(gameStartAnnouncer.announce).mock.invocationCallOrder[0] as number);
    });
    it("should announce nothing when the write of the start fails", () => {
        vi.mocked(gameRepository.start).mockImplementation(() => { throw new Error("database failure"); });

        expect(() => service.startGame(GAME_ID)).toThrow("database failure");
        expect(gameStartAnnouncer.announce).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-64 - DefaultGameService.startGame(id) judges the form of the id", () => {
    it.each(["pas-un-uuid", "", "019d9a00-0000-7000-8000-00000000000"])("should refuse the id %j with INVALID_UUID, before reading or writing anything", (id) => {
        expect(() => service.startGame(id)).toThrow(InvalidUuidError);
        expect(gameRepository.getById).not.toHaveBeenCalled();
        expect(connectedBuzzers.inConnectionOrder).not.toHaveBeenCalled();
        expect(gameRepository.start).not.toHaveBeenCalled();
        expect(gameStartAnnouncer.announce).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-63 - DefaultGameService.startGame(id) refuses a game that does not exist", () => {
    it("should refuse the id of no stored game with NOT_FOUND, the id of the example of the CDC included, and neither read the buzzers nor write", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(undefined);

        expect(() => service.startGame("018e4f5a-0000-0000-0000-000000000000")).toThrow(NotFoundError);
        expect(gameRepository.getById).toHaveBeenCalledExactlyOnceWith("018e4f5a-0000-0000-0000-000000000000");
        expect(connectedBuzzers.inConnectionOrder).not.toHaveBeenCalled();
        expect(gameRepository.start).not.toHaveBeenCalled();
        expect(gameStartAnnouncer.announce).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-62 - DefaultGameService.startGame(id) refuses a game that is not PENDING", () => {
    it.each<GameStatus>(["OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED", "COMPLETED", "IN_ERROR"])("should refuse a %s game with INVALID_TRANSITION to OPEN, and neither read the buzzers nor write", (status) => {
        vi.mocked(gameRepository.getById).mockReturnValue({ ...PENDING_GAME, status });

        expect(() => service.startGame(GAME_ID)).toThrow(InvalidTransitionError);
        expect(() => service.startGame(GAME_ID)).toThrow(`Cannot transition from ${status} to OPEN.`);
        expect(connectedBuzzers.inConnectionOrder).not.toHaveBeenCalled();
        expect(gameRepository.start).not.toHaveBeenCalled();
        expect(gameStartAnnouncer.announce).not.toHaveBeenCalled();
    });
});

const OPEN_GAME: Game = { ...PENDING_GAME, status: "OPEN", last_updated_at: "2026-11-28T09:30:00.000Z" };

describe("US-010/CA-36 - DefaultGameService.patchGame(id, input) completes an OPEN game", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);
    });

    it("should return the game COMPLETED, with the current date as last update date and the other fields of the game", () => {
        const game = service.patchGame(GAME_ID, { status: "COMPLETED" });

        expect(game).toEqual({ ...OPEN_GAME, status: "COMPLETED", last_updated_at: "2026-11-28T10:00:00.000Z" });
    });
    it("should hand the id, the status COMPLETED and the current date to the repository", () => {
        service.patchGame(GAME_ID, { status: "COMPLETED" });

        expect(gameRepository.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "COMPLETED", "2026-11-28T10:00:00.000Z");
    });
});

describe("US-010/CA-25 to CA-29, CA-36 and CA-42 - DefaultGameService.updateGame(id, input) refuses the transitions the machine does not have", () => {
    it.each<GameStatus>(["PENDING", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED", "COMPLETED", "IN_ERROR"])("should refuse to complete a %s game with INVALID_TRANSITION, and write nothing", (status) => {
        vi.mocked(gameRepository.getById).mockReturnValue({ ...OPEN_GAME, status });

        expect(() => service.updateGame(GAME_ID, { status: "COMPLETED" })).toThrow(InvalidTransitionError);
        expect(() => service.updateGame(GAME_ID, { status: "COMPLETED" })).toThrow(`Cannot transition from ${status} to COMPLETED.`);
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
    it.each<[GameStatus, string]>([["PENDING", "OPEN"], ["OPEN", "OPEN"], ["OPEN", "IN_ERROR"], ["OPEN", "PENDING"], ["COMPLETED", "OPEN"], ["IN_ERROR", "IN_ERROR"]])("should refuse to move a %s game to %s with INVALID_TRANSITION, and write nothing", (status, target) => {
        vi.mocked(gameRepository.getById).mockReturnValue({ ...OPEN_GAME, status });

        expect(() => service.updateGame(GAME_ID, { status: target })).toThrow(`Cannot transition from ${status} to ${target}.`);
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-23 - DefaultGameService.updateGame(id, input) completes an OPEN game given with its own participants", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);
    });

    it("should return the game COMPLETED with the current date as last update date, its participants kept, and write the status only", () => {
        const game = service.updateGame(GAME_ID, { status: "COMPLETED", participants: ["Alice", "Bob", "Charlie"] });

        expect(game).toEqual({ ...OPEN_GAME, status: "COMPLETED", last_updated_at: "2026-11-28T10:00:00.000Z" });
        expect(gameRepository.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "COMPLETED", "2026-11-28T10:00:00.000Z");
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-25 and CA-31 (decision #223) - DefaultGameService.updateGame(id, input) judges the status and the participants together, all or nothing", () => {
    it("should judge the transition before the participants: a PENDING game asked to be OPEN with a bad list is refused with INVALID_TRANSITION", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(() => service.updateGame(GAME_ID, { status: "OPEN", participants: [] })).toThrow(InvalidTransitionError);
    });
    it("should refuse a PENDING game given its own status and a valid new list with INVALID_TRANSITION, and write neither", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(() => service.updateGame(GAME_ID, { status: "PENDING", participants: ["Zoé"] })).toThrow("Cannot transition from PENDING to PENDING.");
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
    it("should refuse an OPEN game asked to be COMPLETED with another list with GAME_ALREADY_STARTED, and leave it OPEN", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);

        expect(() => service.updateGame(GAME_ID, { status: "COMPLETED", participants: ["Zoé"] })).toThrow(GameAlreadyStartedError);
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-24 - DefaultGameService.updateGame(id, input) keeps the quiz of the game", () => {
    const OTHER_QUIZ_ID = "019d6cdd-30db-7437-ac57-5826c0695333";

    it("should accept the quiz id of the game, and replace the participants it is given with", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(service.updateGame(GAME_ID, { quiz_id: QUIZ_ID, participants: ["Zoé"] }).participants).toEqual([{ order: 1, name: "Zoé" }]);
    });
    it("should refuse another quiz id with IMMUTABLE_FIELD, before the transition, and write nothing", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);

        const update = () => service.updateGame(GAME_ID, { quiz_id: OTHER_QUIZ_ID, status: "OPEN" });

        expect(update).toThrow(ImmutableFieldError);
        expect(update).toThrow("quiz_id cannot be changed after creation.");
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
    it("should compare the quiz id as written: the quiz id of the game in capitals is another quiz id", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(() => service.updateGame(GAME_ID, { quiz_id: QUIZ_ID.toUpperCase(), participants: ["Zoé"] })).toThrow(ImmutableFieldError);
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
    });
    it.each(["pas-un-uuid", "", "019d6cdd-30db-7437-ac57-5826c069522"])("should refuse the malformed quiz id %j with IMMUTABLE_FIELD, as any id that is not that of the game, and write nothing", (quizId) => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(() => service.updateGame(GAME_ID, { quiz_id: quizId, participants: ["Zoé"] })).toThrow(ImmutableFieldError);
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-45 - DefaultGameService.patchGame(id, input) judges the form of the id", () => {
    it.each(["pas-un-uuid", "", "019d9a00-0000-7000-8000-00000000000"])("should refuse the id %j with INVALID_UUID, and neither read nor write", (id) => {
        expect(() => service.patchGame(id, { status: "COMPLETED" })).toThrow(InvalidUuidError);
        expect(gameRepository.getById).not.toHaveBeenCalled();
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-44 - DefaultGameService.patchGame(id, input) refuses a game that does not exist", () => {
    it("should refuse an unknown id with NOT_FOUND, and write nothing", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(undefined);

        expect(() => service.patchGame(GAME_ID, { status: "COMPLETED" })).toThrow(NotFoundError);
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-22 and CA-30 - DefaultGameService.updateGame(id, input) replaces the participants of a PENDING game", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should return the game with the new participants numbered from 1 in the order of the list, the current date as last update date and the other fields of the game", () => {
        const game = service.updateGame(GAME_ID, { participants: ["Zoé", "Charlie"] });

        expect(game).toEqual({ ...PENDING_GAME, last_updated_at: "2026-11-28T10:00:00.000Z", participants: [{ order: 1, name: "Zoé" }, { order: 2, name: "Charlie" }] });
    });
    it("should hand the id, the participants numbered and the current date to the repository, and change no status", () => {
        service.updateGame(GAME_ID, { participants: ["Zoé", "Charlie"] });

        expect(gameRepository.replaceParticipants).toHaveBeenCalledExactlyOnceWith(GAME_ID, [{ order: 1, name: "Zoé" }, { order: 2, name: "Charlie" }], "2026-11-28T10:00:00.000Z");
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
    it("should accept the list of a PENDING game as it is stored, return the game unchanged and write nothing", () => {
        expect(service.updateGame(GAME_ID, { participants: ["Alice", "Bob", "Charlie"] })).toEqual(PENDING_GAME);
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-31 - DefaultGameService.updateGame(id, input) judges the new participants as the creation does", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it.each([
        ["no participant", [], "Game participants must contain 1 to 10 entries."],
        ["11 participants", namesOf(11), "Game participants must contain 1 to 10 entries."],
        ["an empty name", ["Alice", ""], "Participant name must be a string of 1 to 50 characters."],
        ["a name of 51 characters", ["A".repeat(51)], "Participant name must be a string of 1 to 50 characters."],
        ["a name that is not a string", ["Alice", 42], "Participant name must be a string of 1 to 50 characters."],
        ["a name that appears twice", ["Bob", "Alice", "Bob"], 'Participant name "Bob" is not unique.']
    ])("should refuse %s with VALIDATION_ERROR and the message of the creation, and write nothing", (_label, participants, message) => {
        const update = () => service.updateGame(GAME_ID, { participants: participants as string[] });

        expect(update).toThrow(ValidationError);
        expect(update).toThrow(message);
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
    });
    it.each([1, 10])("should accept %i participant(s)", (count) => {
        expect(service.updateGame(GAME_ID, { participants: namesOf(count) }).participants).toHaveLength(count);
    });
});

const STARTED_STATUSES: GameStatus[] = ["OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED", "COMPLETED", "IN_ERROR"];

describe("US-010/CA-22 amended (decision #223) - DefaultGameService.updateGame(id, input) refuses to change the participants of a game that is not PENDING", () => {
    it.each(STARTED_STATUSES)("should refuse another list for a %s game with GAME_ALREADY_STARTED, and write nothing", (status) => {
        vi.mocked(gameRepository.getById).mockReturnValue({ ...PENDING_GAME, status });

        const update = () => service.updateGame(GAME_ID, { participants: ["Alice", "Bob", "Zoé"] });

        expect(update).toThrow(GameAlreadyStartedError);
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
    });
    it.each([
        ["another name", ["Alice", "Bob", "Zoé"]],
        ["the same names in another order", ["Bob", "Alice", "Charlie"]],
        ["a name fewer", ["Alice", "Bob"]],
        ["a name more", ["Alice", "Bob", "Charlie", "Zoé"]]
    ])("should judge a list with %s as another list", (_label, participants) => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);

        expect(() => service.updateGame(GAME_ID, { participants })).toThrow(GameAlreadyStartedError);
    });
    it.each(STARTED_STATUSES)("should accept the list of a %s game as it is stored, return the game unchanged and write nothing", (status) => {
        const stored = { ...OPEN_GAME, status };
        vi.mocked(gameRepository.getById).mockReturnValue(stored);

        expect(service.updateGame(GAME_ID, { participants: ["Alice", "Bob", "Charlie"] })).toEqual(stored);
        expect(gameRepository.replaceParticipants).not.toHaveBeenCalled();
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-47 - DefaultGameService.deleteGame(id) deletes the game", () => {
    it("should ask the repository to delete the game of the id and answer nothing", () => {
        vi.mocked(gameRepository.delete).mockReturnValue(true);

        expect(service.deleteGame(GAME_ID)).toBeUndefined();
        expect(gameRepository.delete).toHaveBeenCalledExactlyOnceWith(GAME_ID);
    });
});

describe("US-010/CA-49 - DefaultGameService.deleteGame(id) refuses a game that does not exist", () => {
    it("should throw NotFoundError when the repository deleted no game", () => {
        vi.mocked(gameRepository.delete).mockReturnValue(false);

        expect(() => service.deleteGame(GAME_ID)).toThrow(NotFoundError);
    });
});

describe("US-010/CA-50 - DefaultGameService.deleteGame(id) judges the form of the id", () => {
    it.each(["pas-un-uuid", "", "019d9a00-0000-7000-8000-00000000000"])("should refuse the id %j with INVALID_UUID, forget nothing and delete nothing", (id) => {
        expect(() => service.deleteGame(id)).toThrow(InvalidUuidError);
        expect(gameMemory.forgetGame).not.toHaveBeenCalled();
        expect(gameRepository.delete).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-47 - DefaultGameService.deleteGame(id) has the hub forget the game before it is deleted", () => {
    it("should forget the game of the id, then delete it: the memory reads the active game in the database, which the deletion removes", () => {
        const steps: string[] = [];
        vi.mocked(gameMemory.forgetGame).mockImplementation((id) => { steps.push(`forget ${id}`); });
        vi.mocked(gameRepository.delete).mockImplementation((id) => { steps.push(`delete ${id}`); return true; });

        service.deleteGame(GAME_ID);

        expect(steps).toEqual([`forget ${GAME_ID}`, `delete ${GAME_ID}`]);
    });
});

describe("US-010/CA-70 - DefaultGameService.deleteGame(id) announces the abandonment of a game that was started and not finished", () => {
    const storedGameOf = (status: GameStatus): Game => ({ id: GAME_ID, quiz_id: QUIZ_ID, status, created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null, participants: [{ order: 1, name: "Alice" }] });

    const deleteGameOf = (status: GameStatus) => {
        vi.mocked(gameRepository.getById).mockReturnValue(storedGameOf(status));
        vi.mocked(gameRepository.delete).mockReturnValue(true);
        service.deleteGame(GAME_ID);
    };

    it.each(["OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"] as const)("should announce the abandonment of the game of the id, once it is deleted, when it is %s", (status) => {
        deleteGameOf(status);

        expect(gameAbandonmentAnnouncer.announce).toHaveBeenCalledExactlyOnceWith(GAME_ID);
        expect(vi.mocked(gameRepository.delete).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(gameAbandonmentAnnouncer.announce).mock.invocationCallOrder[0] as number);
    });
    it.each(["PENDING", "COMPLETED", "IN_ERROR"] as const)("should announce nothing when the game deleted is %s", (status) => {
        deleteGameOf(status);

        expect(gameAbandonmentAnnouncer.announce).not.toHaveBeenCalled();
    });
    it("should announce nothing, and refuse with NotFoundError, when the game does not exist", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(undefined);
        vi.mocked(gameRepository.delete).mockReturnValue(false);

        expect(() => service.deleteGame(GAME_ID)).toThrow(NotFoundError);
        expect(gameAbandonmentAnnouncer.announce).not.toHaveBeenCalled();
    });
    it("should announce nothing when the id is malformed", () => {
        expect(() => service.deleteGame("pas-un-uuid")).toThrow(InvalidUuidError);
        expect(gameRepository.getById).not.toHaveBeenCalled();
        expect(gameAbandonmentAnnouncer.announce).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-15 and CA-16 - DefaultGameService.getAll(page, limit)", () => {
    const GAME: Game = { id: GAME_ID, quiz_id: QUIZ_ID, status: "PENDING", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null, participants: [{ order: 1, name: "Alice" }] };

    it("should answer the page of games the repository gives, with the page, the limit, the total and the number of pages", () => {
        vi.mocked(gameRepository.getAll).mockReturnValue([GAME]);
        vi.mocked(gameRepository.count).mockReturnValue(41);

        expect(service.getAll(2, 20)).toEqual({ data: [{ ...GAME, quiz_name: "Culture générale" }], page: 2, limit: 20, total: 41, total_pages: 3 });
        expect(gameRepository.getAll).toHaveBeenCalledExactlyOnceWith(2, 20);
    });
    it("should answer no page at all when no game is stored", () => {
        vi.mocked(gameRepository.getAll).mockReturnValue([]);
        vi.mocked(gameRepository.count).mockReturnValue(0);

        expect(service.getAll(1, 20)).toEqual({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
    });
    it("should give each game the name of its own quiz", () => {
        const names: Record<string, string> = { [QUIZ_ID]: "Culture générale", "019d6cdd-30db-7437-ac57-5826c0695333": "Histoire de France" };
        vi.mocked(quizSummaries.summaryOf).mockImplementation(id => ({ name: names[id] ?? "", question_count: 10 }));
        vi.mocked(gameRepository.getAll).mockReturnValue([{ ...GAME, quiz_id: quizIdOf("019d6cdd-30db-7437-ac57-5826c0695333") }, GAME]);

        expect(service.getAll(1, 20).data.map(game => game.quiz_name)).toEqual(["Histoire de France", "Culture générale"]);
    });
});

const RENAMED_AT = "2026-11-28T10:00:00.000Z";

describe("US-010/CA-37 - DefaultGameService.patchGame(id, input) renames participants of a PENDING game", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should return the game with the participant of the order given renamed, the others kept, and the current date as last update date", () => {
        const game = service.patchGame(GAME_ID, { participants: [{ order: 2, name: "Robert" }] });

        expect(game).toEqual({ ...PENDING_GAME, last_updated_at: RENAMED_AT, participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Robert" }, { order: 3, name: "Charlie" }] });
    });
    it("should hand the id, the participant renamed and the current date to the repository, change no status and announce nothing", () => {
        service.patchGame(GAME_ID, { participants: [{ order: 2, name: "Robert" }] });

        expect(gameRepository.renameParticipants).toHaveBeenCalledExactlyOnceWith(GAME_ID, [{ order: 2, name: "Robert" }], RENAMED_AT);
        expect(gameRepository.transition).not.toHaveBeenCalled();
        expect(gameStartAnnouncer.announce).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-38 - DefaultGameService.patchGame(id, input) refuses an order the game has no participant at", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it.each([
        ["an order past the last participant", [{ order: 9, name: "Robert" }], 9],
        ["the first order absent, in the order of the body, after a participant that exists", [{ order: 1, name: "Zoé" }, { order: 5, name: "Yann" }, { order: 4, name: "Xavier" }], 5]
    ])("should refuse %s with PARTICIPANT_NOT_FOUND naming the order, and write nothing", (_label, participants, order) => {
        const patch = () => service.patchGame(GAME_ID, { participants });

        expect(patch).toThrow(`No participant found at order ${order} for this game.`);
        expect(gameRepository.renameParticipants).not.toHaveBeenCalled();
    });
});

// The rename refused with VALIDATION_ERROR and its message, before the participants of the game are looked at, and nothing written.
function expectRenameRefused(participants: unknown[], message: string) {
    const patch = () => service.patchGame(GAME_ID, { participants });

    expect(patch).toThrow(ValidationError);
    expect(patch).toThrow(message);
    expect(gameRepository.renameParticipants).not.toHaveBeenCalled();
}

describe("US-010/CA-39 - DefaultGameService.patchGame(id, input) requires an order that is an integer from 1 to 10", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it.each([0, 11, -1, 1.5, "2", true, [2], { order: 2 }])("should refuse the order %j with VALIDATION_ERROR, before looking for the participant, and write nothing", (order) => {
        expectRenameRefused([{ order: 1, name: "Zoé" }, { order, name: "Robert" }], "Participant order must be an integer from 1 to 10.");
    });
    it("should accept the order 1, and look for the order 10 among the participants", () => {
        expect(service.patchGame(GAME_ID, { participants: [{ order: 1, name: "Zoé" }] }).participants[0]).toEqual({ order: 1, name: "Zoé" });
        expect(() => service.patchGame(GAME_ID, { participants: [{ order: 10, name: "Zoé" }] })).toThrow("No participant found at order 10 for this game.");
    });
});

describe("US-010/CA-37 and decision #10 - DefaultGameService.patchGame(id, input) requires each participant to be an object of an order and a name, nothing else", () => {
    const NOT_A_RENAME = "Participant must be an object with an order and a name.";

    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it.each([
        ["null", null], ["a string", "Robert"], ["a number", 2], ["an array", [2, "Robert"]], ["without name", { order: 2 }], ["with a null name", { order: 2, name: null }],
        ["without order", { name: "Robert" }], ["with a null order", { order: null, name: "Robert" }], ["with a field more", { order: 2, name: "Robert", buzzer: "quiz_buzzer_01" }]
    ])("should refuse a participant %s with VALIDATION_ERROR, and write nothing", (_label, entry) => {
        expectRenameRefused([{ order: 1, name: "Zoé" }, entry], NOT_A_RENAME);
    });
    it("should judge a mistyped order before a missing name", () => {
        expectRenameRefused([{ order: 2 }, { order: "3" }], "Participant order must be an integer from 1 to 10.");
    });
});

describe("US-010/CA-40 - DefaultGameService.patchGame(id, input) judges each new name as the creation does", () => {
    const BAD_NAME = "Participant name must be a string of 1 to 50 characters.";

    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it.each([["an empty name", ""], ["a name of 51 characters", "A".repeat(51)], ["a number", 42], ["a boolean", true], ["an array", ["Robert"]]])("should refuse %s with VALIDATION_ERROR, and write nothing", (_label, name) => {
        expectRenameRefused([{ order: 1, name: "Zoé" }, { order: 2, name }], BAD_NAME);
    });
    it("should judge a mistyped name before a missing order, and a mistyped order before a mistyped name", () => {
        expectRenameRefused([{ order: 2, name: "Robert" }, { name: 42 }], BAD_NAME);
        expectRenameRefused([{ order: 2, name: 42 }, { order: 0, name: "Robert" }], "Participant order must be an integer from 1 to 10.");
    });
    it("should accept a name of 50 characters, counted in code points", () => {
        const name = "🦄".repeat(50);

        expect(service.patchGame(GAME_ID, { participants: [{ order: 2, name }] }).participants[1]).toEqual({ order: 2, name });
    });
});

describe("US-010/CA-37 - DefaultGameService.patchGame(id, input) requires participants to rename, each once", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should refuse an empty list with VALIDATION_ERROR, and write nothing", () => {
        expectRenameRefused([], "Game participants must contain at least one entry.");
    });
    it("should refuse an order given twice with VALIDATION_ERROR naming it, even with the same name, and write nothing", () => {
        expectRenameRefused([{ order: 3, name: "Zoé" }, { order: 2, name: "Robert" }, { order: 2, name: "Robert" }], "Participant order 2 is not unique.");
    });
});

describe("US-010/CA-40 - DefaultGameService.patchGame(id, input) keeps the names of the game unique once renamed", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it.each([
        ["the name of a participant not renamed", [{ order: 2, name: "Alice" }], "Alice"],
        ["the same new name for two participants", [{ order: 1, name: "Zoé" }, { order: 3, name: "Zoé" }], "Zoé"],
        ["the name of a participant, at an order the game does not have, before that order is looked for", [{ order: 9, name: "Charlie" }], "Charlie"]
    ])("should refuse %s with VALIDATION_ERROR naming it, and write nothing", (_label, participants, name) => {
        expectRenameRefused(participants, `Participant name "${name}" is not unique.`);
    });
});

describe("US-010/CA-40 - DefaultGameService.patchGame(id, input) judges the names once every participant given is renamed", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);
    });

    it("should exchange the names of two participants in one PATCH, and write both", () => {
        const game = service.patchGame(GAME_ID, { participants: [{ order: 1, name: "Bob" }, { order: 2, name: "Alice" }] });

        expect(game.participants).toEqual([{ order: 1, name: "Bob" }, { order: 2, name: "Alice" }, { order: 3, name: "Charlie" }]);
        expect(gameRepository.renameParticipants).toHaveBeenCalledExactlyOnceWith(GAME_ID, [{ order: 1, name: "Bob" }, { order: 2, name: "Alice" }], RENAMED_AT);
    });
    it("should compare the names as written: another case is another name", () => {
        expect(service.patchGame(GAME_ID, { participants: [{ order: 2, name: "alice" }] }).participants[1]).toEqual({ order: 2, name: "alice" });
    });
});

describe("US-010/CA-37 - DefaultGameService.patchGame(id, input) writes the names that change only", () => {
    it("should hand the repository the participants whose name changes, not those given their own name", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        service.patchGame(GAME_ID, { participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Robert" }] });

        expect(gameRepository.renameParticipants).toHaveBeenCalledExactlyOnceWith(GAME_ID, [{ order: 2, name: "Robert" }], RENAMED_AT);
    });
    it.each<GameStatus>(["PENDING", ...STARTED_STATUSES])("should accept the names a %s game has, return the game unchanged and write nothing, not even the date", (status) => {
        const stored = { ...OPEN_GAME, status };
        vi.mocked(gameRepository.getById).mockReturnValue(stored);

        expect(service.patchGame(GAME_ID, { participants: [{ order: 3, name: "Charlie" }, { order: 1, name: "Alice" }] })).toEqual(stored);
        expect(gameRepository.renameParticipants).not.toHaveBeenCalled();
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-37 to CA-41 - DefaultGameService.patchGame(id, input) judges the quiz, the status, then the participants, before any write", () => {
    it.each(STARTED_STATUSES)("should refuse a new name for a %s game with GAME_ALREADY_STARTED, a name given as stored beside it, and write nothing", (status) => {
        vi.mocked(gameRepository.getById).mockReturnValue({ ...OPEN_GAME, status });

        expect(() => service.patchGame(GAME_ID, { participants: [{ order: 1, name: "Alice" }, { order: 2, name: "Robert" }] })).toThrow(GameAlreadyStartedError);
        expect(gameRepository.renameParticipants).not.toHaveBeenCalled();
    });
    it("should look for the orders of a started game before refusing to rename it: an absent order is PARTICIPANT_NOT_FOUND", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);

        expect(() => service.patchGame(GAME_ID, { participants: [{ order: 9, name: "Zoé" }] })).toThrow("No participant found at order 9 for this game.");
    });
    it("should refuse another quiz id with IMMUTABLE_FIELD before the participants, and write nothing (CA-41)", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(() => service.patchGame(GAME_ID, { quiz_id: "019d6cdd-30db-7437-ac57-5826c0695333", participants: [{ order: 9, name: "Zoé" }] })).toThrow(ImmutableFieldError);
        expect(gameRepository.renameParticipants).not.toHaveBeenCalled();
    });
    it("should accept the quiz id of the game, and rename", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(service.patchGame(GAME_ID, { quiz_id: QUIZ_ID, participants: [{ order: 1, name: "Zoé" }] }).participants[0]).toEqual({ order: 1, name: "Zoé" });
    });
    it("should judge the transition before the participants: a PENDING game asked to be COMPLETED with a new name is refused with INVALID_TRANSITION", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        expect(() => service.patchGame(GAME_ID, { status: "COMPLETED", participants: [{ order: 1, name: "Zoé" }] })).toThrow(InvalidTransitionError);
        expect(gameRepository.renameParticipants).not.toHaveBeenCalled();
    });
    it("should complete an OPEN game given its own names, and write the status only", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);

        expect(service.patchGame(GAME_ID, { status: "COMPLETED", participants: [{ order: 2, name: "Bob" }] })).toEqual({ ...OPEN_GAME, status: "COMPLETED", last_updated_at: RENAMED_AT });
        expect(gameRepository.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "COMPLETED", RENAMED_AT);
        expect(gameRepository.renameParticipants).not.toHaveBeenCalled();
    });
    it("should refuse an OPEN game asked to be COMPLETED with a new name with GAME_ALREADY_STARTED, and leave it OPEN", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);

        expect(() => service.patchGame(GAME_ID, { status: "COMPLETED", participants: [{ order: 2, name: "Robert" }] })).toThrow(GameAlreadyStartedError);
        expect(gameRepository.transition).not.toHaveBeenCalled();
    });
});

describe("US-010/CA-71 - DefaultGameService announces the end of an OPEN game completed by force", () => {
    beforeEach(() => {
        vi.mocked(gameRepository.getById).mockReturnValue(OPEN_GAME);
    });

    it.each([
        ["PUT", () => service.updateGame(GAME_ID, { status: "COMPLETED" })],
        ["PATCH", () => service.patchGame(GAME_ID, { status: "COMPLETED" })]
    ])("should announce the completion of the game of the id, once the %s has written it", (_verb, complete) => {
        complete();

        expect(gameCompletionAnnouncer.announce).toHaveBeenCalledExactlyOnceWith(GAME_ID);
        expect(vi.mocked(gameRepository.transition).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(gameCompletionAnnouncer.announce).mock.invocationCallOrder[0] as number);
    });
    it.each(["PENDING", "QUESTION_OPEN", "COMPLETED", "IN_ERROR"] as const)("should announce nothing when the transition of a %s game is refused", (status) => {
        vi.mocked(gameRepository.getById).mockReturnValue({ ...OPEN_GAME, status });

        expect(() => service.updateGame(GAME_ID, { status: "COMPLETED" })).toThrow(InvalidTransitionError);
        expect(() => service.patchGame(GAME_ID, { status: "COMPLETED" })).toThrow(InvalidTransitionError);
        expect(gameCompletionAnnouncer.announce).not.toHaveBeenCalled();
    });
    it("should announce nothing when the participants alone are changed", () => {
        vi.mocked(gameRepository.getById).mockReturnValue(PENDING_GAME);

        service.updateGame(GAME_ID, { participants: ["Zoé", "Charlie"] });

        expect(gameCompletionAnnouncer.announce).not.toHaveBeenCalled();
    });
});
