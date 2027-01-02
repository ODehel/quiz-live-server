import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../common/not-found-error";
import { Clock } from "../common/clock.interface";
import { PilotedGame, GamePilotRepository, SavedResult } from "./game-pilot-repository.interface";
import { DefaultGamePilot } from "./default-game-pilot";
import { BuzzingBuzzer, buzzerSubOf } from "./buzzer-sub";
import { ParticipantOrder, participantOrderOf } from "./participant-order";
import { gameIdOf } from "./game-id";
import { quizIdOf } from "../quizzes/quiz-id";
import { questionIdOf } from "../questions/question-id";
import { GameStatus } from "./game-status.interface";
import { QuizQuestion, QuizQuestions } from "./quiz-questions.interface";
import { BuzzerUsernames } from "./buzzer-usernames.interface";
import { ConnectedBuzzers } from "./connected-buzzers.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { AnswerValue } from "./question-answers";
import { letter, NO_ANSWER, SPEED_WIN } from "../test-support/recorded-answers";

const GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000001");
const OTHER_GAME_ID = gameIdOf("019d9a00-0000-7000-8000-000000000002");
// The question that the default active game has open: the one a timer started for.
const OPEN_QUESTION = { game_id: GAME_ID, question_index: 2 };
const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");

const CHOICES = ["Paris", "Lyon", "Marseille", "Toulouse"];
const QUESTION_ID = questionIdOf("019d6cdd-0000-7000-8000-000000000003");

let clock: Clock;
let games: GamePilotRepository;
let quizQuestions: QuizQuestions;
let connectedBuzzers: ConnectedBuzzers;
let uuids: UuidGenerator;
let buzzerUsernames: BuzzerUsernames;
let pilot: DefaultGamePilot;

function activeGame(overrides: Partial<PilotedGame> = {}): PilotedGame {
    return { id: GAME_ID, quiz_id: QUIZ_ID, status: "OPEN", current_question_index: 2, ...overrides };
}

// The buzzer with that subject, as it is connected.
function buzzerOf(sub: string): BuzzingBuzzer {
    return { sub: buzzerSubOf(sub), username: "user of " + sub };
}

function expectRefusedWithoutReadOrWrite(step: () => unknown): void {
    expect(step()).toEqual({ kind: "invalid_state" });
    expect(quizQuestions.questionAt).not.toHaveBeenCalled();
    expect(games.transition).not.toHaveBeenCalled();
}

function expectTitleRefusedWithoutReadOrWrite(): void {
    expectRefusedWithoutReadOrWrite(() => pilot.announceTitle());
}

beforeEach(() => {
    clock = { now: vi.fn().mockReturnValue(new Date("2026-11-29T10:00:00Z")) };
    games = { getActive: vi.fn().mockReturnValue(activeGame()), getLast: vi.fn(), transition: vi.fn(), moveToQuestion: vi.fn(), participantOfBuzzer: vi.fn(), participantScores: vi.fn(), savedResultOf: vi.fn(), closeQuestion: vi.fn() };
    quizQuestions = {
        hasQuestionAt: vi.fn().mockReturnValue(true),
        questionAt: vi.fn().mockReturnValue({ id: QUESTION_ID, type: "MCQ", title: "Quelle est la capitale de la France ?", time_limit: 30, choices: CHOICES, correct_answer: "Paris", points: 10 })
    };
    connectedBuzzers = { inConnectionOrder: vi.fn().mockReturnValue([]) };
    buzzerUsernames = { usernameOf: vi.fn((sub: string) => Promise.resolve(`user of ${sub}`)) };
    let generated = 0;
    uuids = { generate: vi.fn(() => `019d9a00-0000-7000-8000-00000000010${++generated}`) };
    pilot = new DefaultGamePilot(clock, games, quizQuestions, connectedBuzzers, uuids, buzzerUsernames);
});

describe("US-011/CA-4 and CA-5 - DefaultGamePilot.announceTitle() announces the current question of the active game", () => {
    it("should announce the index, the MCQ type, the title and the time limit of the question at the current index of the quiz of the game", () => {
        const announcement = pilot.announceTitle();

        expect(announcement).toEqual({
            kind: "announced",
            question: { question_index: 2, question_type: "MCQ", title: "Quelle est la capitale de la France ?", time_limit: 30 }
        });
        expect(quizQuestions.questionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 2);
    });
});

describe("US-011/CA-6 and CA-7 - DefaultGamePilot.announceTitle() refuses a game that is not OPEN", () => {
    it.each<GameStatus>(["PENDING", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should refuse the title of a game whose status is %s, read nothing and write nothing", (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expectTitleRefusedWithoutReadOrWrite();
    });
});

describe("US-011/CA-2 and CA-4 - DefaultGamePilot.announceTitle() moves the game to QUESTION_TITLE", () => {
    it("should write the QUESTION_TITLE status of the active game with the current date", () => {
        pilot.announceTitle();

        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "QUESTION_TITLE", "2026-11-29T10:00:00.000Z");
    });
});

describe("US-011/CA-7 - DefaultGamePilot.announceTitle() without an active game", () => {
    it("should refuse the title, read nothing and write nothing", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expectTitleRefusedWithoutReadOrWrite();
    });
});

describe("US-011/CA-2 - DefaultGamePilot.announceTitle() reads the question before it writes the status", () => {
    it("should leave the game OPEN, writing nothing, when the question cannot be read", () => {
        vi.mocked(quizQuestions.questionAt).mockImplementation(() => { throw new NotFoundError(); });

        expect(() => pilot.announceTitle()).toThrow(NotFoundError);
        expect(games.transition).not.toHaveBeenCalled();
    });
});

// A SPEED question has no title step: the game opens it at once, with a start date.
function aSpeedQuestionAtTheCurrentIndex(): void {
    vi.mocked(quizQuestions.questionAt).mockReturnValue({ id: QUESTION_ID, type: "SPEED", title: "Quel est le plus grand ocean du monde ?", time_limit: 15, choices: [], correct_answer: "Pacifique", points: 20, image_path: null, audio_path: null });
}

describe("US-012/CA-4 and CA-5 - DefaultGamePilot.announceTitle() opens a SPEED question", () => {
    it("should open the SPEED question at the current index, with its index, type, title, start date and time limit, and not announce a title", () => {
        aSpeedQuestionAtTheCurrentIndex();

        expect(pilot.announceTitle()).toEqual({
            kind: "opened",
            question: {
                question_index: 2, question_type: "SPEED", title: "Quel est le plus grand ocean du monde ?", started_at: "2026-11-29T10:00:00.000Z", time_limit: 15
            },
            open: OPEN_QUESTION
        });
    });
    it("should write the QUESTION_OPEN status, not QUESTION_TITLE, with the date that is the start of the timer", () => {
        aSpeedQuestionAtTheCurrentIndex();

        pilot.announceTitle();

        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "QUESTION_OPEN", "2026-11-29T10:00:00.000Z");
    });
});

// An MCQ was played, then a SPEED question is open in its place: the game is QUESTION_OPEN, the question of the quiz is the SPEED one.
function openASpeedQuestionAfterAnMcq(duringTheMcq: () => void = () => { }): void {
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));
    pilot.revealChoices();
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
    duringTheMcq();
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "OPEN" }));
    aSpeedQuestionAtTheCurrentIndex();
    pilot.announceTitle();
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
    vi.mocked(games.participantScores).mockReturnValue([]);
    vi.mocked(quizQuestions.questionAt).mockClear();
    vi.mocked(games.transition).mockClear();
}

describe("US-012/CA-41 - DefaultGamePilot.correctQuestion() of a SPEED question", () => {
    it("should refuse the correction of a SPEED question open after an MCQ, read nothing and write nothing: the answers of the MCQ are forgotten", () => {
        openASpeedQuestionAfterAnMcq();

        expectCorrectionRefusedWithoutReadOrWrite();
    });
});

describe("US-012 and decision #150 - DefaultGamePilot ignores what only an MCQ takes while a SPEED question is open", () => {
    it("should ignore the answer of a buzzer, with INVALID_STATE and the participant not read, once a SPEED question is open after an MCQ", () => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(1), name: "Alice" });
        openASpeedQuestionAfterAnMcq();

        expect(pilot.recordAnswer(buzzerSubOf("sub-A"), "A")).toEqual({ kind: "ignored", reason: "INVALID_STATE", game_id: GAME_ID, participant_order: null });
    });
    it("should not tell that every player has answered, once a SPEED question is open after an MCQ that every required player had answered", () => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(1), name: "Alice" });
        vi.mocked(connectedBuzzers.inConnectionOrder).mockReturnValue([{ sub: buzzerSubOf("sub-A"), username: "quiz_buzzer_01" }]);
        openASpeedQuestionAfterAnMcq(() => pilot.recordAnswer(buzzerSubOf("sub-A"), "A"));
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));

        expect(pilot.announceAllAnswered()).toBe(false);
    });
});

const BUZZ_TIME = new Date("2026-11-29T10:00:04.100Z");

// A SPEED question was opened at 10:00:00 by the game (QUESTION_OPEN), and the clock then says the given date.
function aSpeedQuestionOpenAt(now: Date = BUZZ_TIME): void {
    aSpeedQuestionAtTheCurrentIndex();
    pilot.announceTitle();
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
    vi.mocked(games.transition).mockClear();
    vi.mocked(quizQuestions.questionAt).mockClear();
    vi.mocked(clock.now).mockReturnValue(now);
}

// The choices of an MCQ are revealed after the SPEED question: the game is QUESTION_OPEN again, with an MCQ.
function revealAnMcqAfterTheSpeedQuestion(): void {
    aSpeedQuestionOpenAt();
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));
    pilot.revealChoices();
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
    vi.mocked(games.transition).mockClear();
}

// The buzz is ignored for that reason, with that game id, and nothing is written.
function expectBuzzIgnored(reason: "INVALID_STATE" | "UNKNOWN_PARTICIPANT", gameId: string | null): void {
    expect(pilot.buzz(buzzerOf("sub-C"))).toEqual({ kind: "ignored", reason, game_id: gameId, participant_order: null });
    expect(games.transition).not.toHaveBeenCalled();
}

describe("US-012/CA-14 and CA-16 - DefaultGamePilot.buzz() locks the SPEED question on the buzz of a participant", () => {
    it("should lock on the first buzz, with the participant of the buzzer and the time from the start of the question to the buzz", () => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(3), name: "Charlie" });
        aSpeedQuestionOpenAt();

        expect(pilot.buzz(buzzerOf("sub-C"))).toEqual({
            kind: "locked", game_id: GAME_ID, question_index: 2, participant_order: 3, participant_name: "Charlie", time_ms: 4100, remaining_seconds: 11
        });
        expect(games.participantOfBuzzer).toHaveBeenCalledExactlyOnceWith(GAME_ID, "sub-C");
    });
    it.each([["10:00:05.000", 10], ["10:00:04.999", 11]])("should tell the time left on the timer rounded up to the second: a buzz at %s leaves %s seconds of the 15 of the question", (time, seconds) => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(3), name: "Charlie" });
        aSpeedQuestionOpenAt(new Date(`2026-11-29T${time}Z`));

        expect(pilot.buzz(buzzerOf("sub-C"))).toMatchObject({ kind: "locked", remaining_seconds: seconds });
    });
    it("should write the QUESTION_BUZZED status of the active game with the date of the buzz", () => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(3), name: "Charlie" });
        aSpeedQuestionOpenAt();

        pilot.buzz(buzzerOf("sub-C"));

        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "QUESTION_BUZZED", "2026-11-29T10:00:04.100Z");
    });
});

describe("US-012 and decision #150 - DefaultGamePilot.buzz() during an MCQ", () => {
    it("should ignore the buzz of a participant, with INVALID_STATE and nothing written, once the choices of an MCQ are revealed after a SPEED question", () => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(3), name: "Charlie" });
        revealAnMcqAfterTheSpeedQuestion();

        expectBuzzIgnored("INVALID_STATE", GAME_ID);
    });
});

describe("US-012/CA-17 - DefaultGamePilot.buzz() of a game that is not QUESTION_OPEN", () => {
    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should ignore the buzz of a game whose status is %s, with INVALID_STATE, read no participant and write nothing", (status) => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(3), name: "Charlie" });
        aSpeedQuestionOpenAt();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expectBuzzIgnored("INVALID_STATE", GAME_ID);
        expect(games.participantOfBuzzer).not.toHaveBeenCalled();
    });
    it("should ignore the buzz without any active game, with no game id", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expectBuzzIgnored("INVALID_STATE", null);
    });
    it("should ignore the buzz of a game QUESTION_OPEN that this hub did not open, as after a restart of the hub", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));

        expectBuzzIgnored("INVALID_STATE", GAME_ID);
    });
});

describe("US-012/CA-18 - DefaultGamePilot.buzz() of a buzzer that is no participant of the game", () => {
    it("should ignore the buzz, with UNKNOWN_PARTICIPANT, and write nothing", () => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue(undefined);
        aSpeedQuestionOpenAt();

        expectBuzzIgnored("UNKNOWN_PARTICIPANT", GAME_ID);
    });
});

describe("US-012/CA-10 - DefaultGamePilot.closeExpiredSpeedQuestion(open) closes a SPEED question whose timer is over", () => {
    it("should close a SPEED question that nobody buzzed on, saving no row and writing QUESTION_CLOSED with the date of the expiry", () => {
        speedStandingsBefore({ score: 0, total_time_ms: 0 });
        aSpeedQuestionOpenAt(new Date("2026-11-29T10:00:15.000Z"));

        expect(pilot.closeExpiredSpeedQuestion(OPEN_QUESTION)).toMatchObject({ kind: "closed" });
        expect(games.closeQuestion).toHaveBeenCalledExactlyOnceWith(GAME_ID, [], "2026-11-29T10:00:15.000Z");
        expect(games.transition).not.toHaveBeenCalled();
    });
});

describe("US-012/CA-10 and CA-12 - DefaultGamePilot.closeExpiredSpeedQuestion(open) of a question that is not open to the buzzes", () => {
    it.each<GameStatus>(["OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should not close a game whose status is %s, and write nothing", (status) => {
        aSpeedQuestionOpenAt();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expect(pilot.closeExpiredSpeedQuestion(OPEN_QUESTION)).toEqual({ kind: "invalid_state" });
        expect(games.transition).not.toHaveBeenCalled();
    });
    it("should not close anything without any active game", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expect(pilot.closeExpiredSpeedQuestion(OPEN_QUESTION)).toEqual({ kind: "invalid_state" });
        expect(games.transition).not.toHaveBeenCalled();
    });
    it("should not close the QUESTION_OPEN game of an MCQ, as the timer of a SPEED question that came before it would ask", () => {
        revealAnMcqAfterTheSpeedQuestion();

        expect(pilot.closeExpiredSpeedQuestion(OPEN_QUESTION)).toEqual({ kind: "invalid_state" });
        expect(games.transition).not.toHaveBeenCalled();
    });
});

describe("US-012/CA-10 - DefaultGamePilot.closeExpiredSpeedQuestion(open) ignores the end of a timer that is not the one of the question open now", () => {
    it.each([
        ["the game deleted, whose game is gone", { game_id: OTHER_GAME_ID, question_index: 2 }],
        ["another question of the game", { game_id: GAME_ID, question_index: 1 }],
        ["the first question of another game, as a game started after the abandon opens it", { game_id: OTHER_GAME_ID, question_index: 0 }]
    ])("should not close the SPEED question open now for the timer of %s, write nothing, and keep it open to the buzzes", (_label, open) => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(3), name: "Charlie" });
        aSpeedQuestionOpenAt();

        expect(pilot.closeExpiredSpeedQuestion(open)).toEqual({ kind: "invalid_state" });

        expect(games.closeQuestion).not.toHaveBeenCalled();
        expect(games.transition).not.toHaveBeenCalled();
        expect(pilot.buzz(buzzerOf("sub-C"))).toMatchObject({ kind: "locked", participant_order: 3 });
    });
});

const SPEED_PLAYERS: Record<string, { order: ParticipantOrder, name: string }> = { "sub-A": { order: participantOrderOf(1), name: "Alice" }, "sub-B": { order: participantOrderOf(2), name: "Bob" }, "sub-C": { order: participantOrderOf(3), name: "Charlie" } };

// The buzzers with these subjects are connected, each assigned to the participant of the same letter (Alice, Bob, Charlie); any other buzzer has none.
function connectSpeedPlayers(...subs: string[]): void {
    vi.mocked(connectedBuzzers.inConnectionOrder).mockReturnValue(subs.map(buzzerOf));
    vi.mocked(games.participantOfBuzzer).mockImplementation((_gameId, sub) => SPEED_PLAYERS[sub]);
}

// The SPEED question was opened at 10:00:00 and the buzzer with that subject buzzed at the given time: the game is QUESTION_BUZZED, the writes so far are forgotten.
function aBuzzAt(sub: string, time: string): void {
    speedStandingsBefore({ score: 0, total_time_ms: 0 }, { score: 0, total_time_ms: 0 }, { score: 0, total_time_ms: 0 });
    aSpeedQuestionOpenAt(new Date(`2026-11-29T${time}Z`));
    pilot.buzz(buzzerOf(sub));
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));
    vi.mocked(games.transition).mockClear();
}

// The game is QUESTION_OPEN again after an invalidation, and the clock says the given time.
function reopenedAt(time: string): void {
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
    vi.mocked(clock.now).mockReturnValue(new Date(`2026-11-29T${time}Z`));
    vi.mocked(games.transition).mockClear();
}

describe("US-012/CA-13, CA-22 and CA-24 - DefaultGamePilot.invalidateAnswer() puts the question back in play with the time that was left", () => {
    it("should write QUESTION_OPEN with the date of the invalidation, and give the invalidated buzzer and the time left at the buzz, when another connected player is available", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:30.000Z"));

        expect(pilot.invalidateAnswer()).toEqual({ kind: "reopened", invalidated_sub: "sub-C", invalidated_subs: ["sub-C"], remaining_ms: 10900, remaining_seconds: 11, open: OPEN_QUESTION });
        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "QUESTION_OPEN", "2026-11-29T10:00:30.000Z");
        expect(games.closeQuestion).not.toHaveBeenCalled();
    });
    it("should count the time already run for the buzz that follows: the time of a second buzz leaves out what the judgement took", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:30.000Z"));
        pilot.invalidateAnswer();
        reopenedAt("10:00:33.000");

        expect(pilot.buzz(buzzerOf("sub-A"))).toMatchObject({ kind: "locked", participant_order: 1, time_ms: 7100 });
    });
    it("should give every buzzer invalidated so far, the latest last, once a second buzzer is invalidated", () => {
        connectSpeedPlayers("sub-A", "sub-B", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:30.000Z"));
        pilot.invalidateAnswer();
        reopenedAt("10:00:33.000");
        pilot.buzz(buzzerOf("sub-A"));
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:01:00.000Z"));

        expect(pilot.invalidateAnswer()).toEqual({ kind: "reopened", invalidated_sub: "sub-A", invalidated_subs: ["sub-C", "sub-A"], remaining_ms: 7900, remaining_seconds: 8, open: OPEN_QUESTION });
    });
    it.each([
        ["10:00:07.999", 7001, 8],
        ["10:00:04.100", 10900, 11],
        ["10:00:04.999", 10001, 11],
        ["10:00:05.000", 10000, 10],
        ["10:00:14.999", 1, 1]
    ])("should give the seconds left, rounded up (decision #152), for a buzz at %s: %i ms left are %i seconds", (time, remainingMs, seconds) => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", time);

        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "reopened", remaining_ms: remainingMs, remaining_seconds: seconds });
    });
});

describe("US-012/CA-26a - DefaultGamePilot.invalidateAnswer(heldBy) frees the question for the buzzer that holds it, and for no other", () => {
    it("should put the question back in play with the time that was left, as the master's invalidation does, for the buzzer that holds it", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:30.000Z"));

        expect(pilot.invalidateAnswer(buzzerSubOf("sub-C"))).toEqual({ kind: "reopened", invalidated_sub: "sub-C", invalidated_subs: ["sub-C"], remaining_ms: 10900, remaining_seconds: 11, open: OPEN_QUESTION });
        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "QUESTION_OPEN", "2026-11-29T10:00:30.000Z");
    });
    it("should close the question when the buzzer that holds it was the last player available", () => {
        connectSpeedPlayers("sub-C");
        aBuzzAt("sub-C", "10:00:04.100");

        expect(pilot.invalidateAnswer(buzzerSubOf("sub-C"))).toMatchObject({ kind: "closed", invalidated_sub: "sub-C" });
        expect(games.closeQuestion).toHaveBeenCalledOnce();
    });
    it("should change nothing, and keep the question locked, for a buzzer that does not hold it", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");

        expect(pilot.invalidateAnswer(buzzerSubOf("sub-A"))).toEqual({ kind: "invalid_state" });
        expect(games.transition).not.toHaveBeenCalled();
        expect(games.closeQuestion).not.toHaveBeenCalled();
        expect(pilot.buzz(buzzerOf("sub-A"))).toMatchObject({ kind: "ignored" });
    });
});

describe("US-012/CA-22 and CA-25 - DefaultGamePilot.invalidateAnswer() closes the question when no player is available", () => {
    it("should close the question at the date of the invalidation, writing no QUESTION_OPEN, when the buzzer invalidated is the only one connected: a participant who is not connected holds nothing", () => {
        connectSpeedPlayers("sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:30.000Z"));

        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "closed", invalidated_sub: "sub-C" });
        expect(games.closeQuestion).toHaveBeenCalledExactlyOnceWith(GAME_ID, [], "2026-11-29T10:00:30.000Z");
        expect(games.transition).not.toHaveBeenCalled();
    });
    it("should close the question when the last connected player is invalidated after another one", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        pilot.invalidateAnswer();
        reopenedAt("10:00:06.000");
        pilot.buzz(buzzerOf("sub-A"));
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));
        vi.mocked(games.transition).mockClear();

        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "closed", invalidated_sub: "sub-A" });
        expect(games.transition).not.toHaveBeenCalled();
        expect(games.closeQuestion).toHaveBeenCalledOnce();
    });
    it("should not let a connected buzzer that has no participant in the game hold the question", () => {
        connectSpeedPlayers("sub-C", "sub-Z");
        aBuzzAt("sub-C", "10:00:04.100");

        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "closed" });
    });
    it("should put the question back in play, closing nothing, when a connected player has not buzzed yet", () => {
        connectSpeedPlayers("sub-B", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");

        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "reopened" });
        expect(games.closeQuestion).not.toHaveBeenCalled();
    });
});

describe("US-012/CA-13 and CA-25 - DefaultGamePilot.invalidateAnswer() closes the question when no time is left", () => {
    it("should close the question, though a player is available, when the timer had run the whole time limit at the buzz", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:15.000");

        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "closed", invalidated_sub: "sub-C" });
        expect(games.transition).not.toHaveBeenCalled();
    });
    it("should put the question back in play with a millisecond left when the buzz was a millisecond before the time limit", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:14.999");

        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "reopened", remaining_ms: 1 });
    });
});

describe("US-012/CA-26 - DefaultGamePilot.invalidateAnswer() of a game that is not QUESTION_BUZZED", () => {
    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_CLOSED"])("should refuse a game whose status is %s, and write nothing", (status) => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expect(pilot.invalidateAnswer()).toEqual({ kind: "invalid_state" });
        expect(games.transition).not.toHaveBeenCalled();
        expect(games.closeQuestion).not.toHaveBeenCalled();
    });
    it("should refuse the invalidation without any active game", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expect(pilot.invalidateAnswer()).toEqual({ kind: "invalid_state" });
    });
    it("should refuse the invalidation of a game QUESTION_BUZZED that this hub did not open, as after a restart of the hub (decision #150)", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));

        expect(pilot.invalidateAnswer()).toEqual({ kind: "invalid_state" });
        expect(games.closeQuestion).not.toHaveBeenCalled();
    });
    it("should refuse the invalidation of a QUESTION_BUZZED game when no buzz holds the SPEED question this hub knows: the game is read from the database, the buzz from memory", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aSpeedQuestionOpenAt();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));

        expect(pilot.invalidateAnswer()).toEqual({ kind: "invalid_state" });
        expect(games.closeQuestion).not.toHaveBeenCalled();
        expect(games.transition).not.toHaveBeenCalled();
    });
    it("should refuse the invalidation of a QUESTION_BUZZED game when the buzz that held the question was invalidated and no other has locked it since", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        pilot.invalidateAnswer();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));
        vi.mocked(games.transition).mockClear();

        expect(pilot.invalidateAnswer()).toEqual({ kind: "invalid_state" });
        expect(games.transition).not.toHaveBeenCalled();
    });
    it("should refuse the invalidation of a QUESTION_BUZZED game while the question this hub knows is an MCQ (decision #150)", () => {
        revealAnMcqAfterTheSpeedQuestion();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));

        expect(pilot.invalidateAnswer()).toEqual({ kind: "invalid_state" });
    });
});

// What each participant had before the SPEED question is judged: Alice, Bob and Charlie, each with the buzzer of the same letter.
function speedStandingsBefore(...standings: Array<{ score: number, total_time_ms: number }>): void {
    vi.mocked(games.participantScores).mockReturnValue(standings.map(({ score, total_time_ms }, index) => ({
        order: participantOrderOf(index + 1), name: ["Alice", "Bob", "Charlie"][index] ?? `Participant ${index + 1}`, buzzer_sub: [buzzerSubOf("sub-A"), buzzerSubOf("sub-B"), buzzerSubOf("sub-C")][index] ?? null, score, total_time_ms
    })));
}

// Alice buzzed at 2.3 s and was invalidated at 10:00:10; Charlie buzzed at 10:00:11.8, 4.1 s of timer, the 7.7 s of judgement left out; Charlie is on the buzz and the game is
// QUESTION_BUZZED. Alice, Bob and Charlie had 45, 25 and 35 points, and 20000, 12400 and 10000 ms.
function charlieBuzzesAfterAliceWasInvalidated(): void {
    aBuzzAt("sub-A", "10:00:02.300");
    speedStandingsBefore({ score: 45, total_time_ms: 20000 }, { score: 25, total_time_ms: 12400 }, { score: 35, total_time_ms: 10000 });
    vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:10.000Z"));
    pilot.invalidateAnswer();
    reopenedAt("10:00:11.800");
    pilot.buzz(buzzerOf("sub-C"));
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));
}

// The SPEED question is worth 30 points now and the admin validates at 10:00:20.
function charlieHoldsTheQuestionAfterAlice(): void {
    connectSpeedPlayers("sub-A", "sub-B", "sub-C");
    charlieBuzzesAfterAliceWasInvalidated();
    vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ type: "SPEED", choices: [], correct_answer: "Pacifique", time_limit: 15, points: 30 }));
    vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:20.000Z"));
    vi.mocked(games.transition).mockClear();
    vi.mocked(games.closeQuestion).mockClear();
}

describe("US-012/CA-27 and decisions #119 and #145 - DefaultGamePilot.validateAnswer() saves the winner alone", () => {
    it("should save one row, for the participant on the buzz: SPEED_WIN, its time of timer, the points of the question read now and its score before plus them, and close the question", () => {
        charlieHoldsTheQuestionAfterAlice();

        pilot.validateAnswer();

        expect(games.closeQuestion).toHaveBeenCalledExactlyOnceWith(GAME_ID, [
            { id: "019d9a00-0000-7000-8000-000000000101", question_id: QUESTION_ID, participant_order: 3, answer: SPEED_WIN, time_ms: 4100, points_earned: 30, cumulative_score: 65 }
        ], "2026-11-29T10:00:20.000Z");
        expect(quizQuestions.questionAt).toHaveBeenLastCalledWith(QUIZ_ID, 2);
        expect(games.participantScores).toHaveBeenCalledWith(GAME_ID);
        expect(games.transition).not.toHaveBeenCalled();
    });
});

describe("US-012/CA-31 and CA-32 - DefaultGamePilot.validateAnswer() gives the result of the question to tell", () => {
    it("should give the correct answer as the question stores it, the winner, the buzzers in the order of the buzzes, each participant's result and the ranking", () => {
        charlieHoldsTheQuestionAfterAlice();

        expect(pilot.validateAnswer()).toEqual({
            kind: "validated",
            question: {
                game_id: GAME_ID, question_index: 2, correct_answer: "Pacifique",
                winner: { participant_order: 3, participant_name: "Charlie", status: "winner", time_ms: 4100, points_earned: 30, cumulative_score: 65 },
                buzzers: [
                    { participant_order: 1, participant_name: "Alice", status: "invalidated", time_ms: 15000, points_earned: 0, cumulative_score: 45 },
                    { participant_order: 3, participant_name: "Charlie", status: "winner", time_ms: 4100, points_earned: 30, cumulative_score: 65 }
                ],
                results: [
                    { buzzer_sub: "sub-A", correct: false, points_earned: 0, cumulative_score: 45 },
                    { buzzer_sub: "sub-B", correct: false, points_earned: 0, cumulative_score: 25 },
                    { buzzer_sub: "sub-C", correct: true, points_earned: 30, cumulative_score: 65 }
                ],
                ranking: [
                    { rank: 1, participant_name: "Charlie", cumulative_score: 65, total_time_ms: 14100 },
                    { rank: 2, participant_name: "Alice", cumulative_score: 45, total_time_ms: 20000 },
                    { rank: 3, participant_name: "Bob", cumulative_score: 25, total_time_ms: 12400 }
                ]
            }
        });
    });
    it("should give the time limit of the question as the time of an invalidated buzzer, read with the question now", () => {
        charlieHoldsTheQuestionAfterAlice();
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ type: "SPEED", choices: [], correct_answer: "Pacifique", time_limit: 20, points: 30 }));

        const validation = pilot.validateAnswer();

        expect(validation).toMatchObject({ question: { buzzers: [expect.objectContaining({ participant_order: 1, time_ms: 20000 }), expect.anything()] } });
    });
    it("should give a participant with no buzzer no result to send: its buzzer is null", () => {
        charlieHoldsTheQuestionAfterAlice();
        vi.mocked(games.participantScores).mockReturnValue([
            { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-A"), score: 45, total_time_ms: 20000 }, { order: participantOrderOf(3), name: "Charlie", buzzer_sub: buzzerSubOf("sub-C"), score: 35, total_time_ms: 10000 },
            { order: participantOrderOf(4), name: "Dave", buzzer_sub: null, score: 0, total_time_ms: 0 }
        ]);

        const validation = pilot.validateAnswer();

        expect(validation).toMatchObject({ question: { results: [expect.anything(), expect.anything(), { buzzer_sub: null, correct: false, points_earned: 0, cumulative_score: 0 }] } });
    });
});

describe("US-012/CA-25, CA-31 and CA-32 - DefaultGamePilot.invalidateAnswer() gives the result of the question it closes", () => {
    it("should give no winner, every invalidated buzzer in the order of the buzzes with the time limit as time, 0 point for all and the scores as they were", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        charlieBuzzesAfterAliceWasInvalidated();

        expect(pilot.invalidateAnswer()).toEqual({
            kind: "closed", invalidated_sub: "sub-C",
            question: {
                game_id: GAME_ID, question_index: 2, correct_answer: "Pacifique", winner: null,
                buzzers: [
                    { participant_order: 1, participant_name: "Alice", status: "invalidated", time_ms: 15000, points_earned: 0, cumulative_score: 45 },
                    { participant_order: 3, participant_name: "Charlie", status: "invalidated", time_ms: 15000, points_earned: 0, cumulative_score: 35 }
                ],
                results: [
                    { buzzer_sub: "sub-A", correct: false, points_earned: 0, cumulative_score: 45 },
                    { buzzer_sub: "sub-B", correct: false, points_earned: 0, cumulative_score: 25 },
                    { buzzer_sub: "sub-C", correct: false, points_earned: 0, cumulative_score: 35 }
                ],
                ranking: [
                    { rank: 1, participant_name: "Alice", cumulative_score: 45, total_time_ms: 20000 },
                    { rank: 2, participant_name: "Charlie", cumulative_score: 35, total_time_ms: 10000 },
                    { rank: 3, participant_name: "Bob", cumulative_score: 25, total_time_ms: 12400 }
                ]
            }
        });
    });
});

describe("US-012/CA-10, CA-31 and CA-32 - DefaultGamePilot.closeExpiredSpeedQuestion(open) gives the result of the question it closes", () => {
    it("should give no winner and no buzzer, 0 point for all and the scores as they were, when nobody buzzed", () => {
        speedStandingsBefore({ score: 45, total_time_ms: 20000 }, { score: 25, total_time_ms: 12400 });
        aSpeedQuestionOpenAt(new Date("2026-11-29T10:00:15.000Z"));

        expect(pilot.closeExpiredSpeedQuestion(OPEN_QUESTION)).toEqual({
            kind: "closed",
            question: {
                game_id: GAME_ID, question_index: 2, correct_answer: "Pacifique", winner: null, buzzers: [],
                results: [
                    { buzzer_sub: "sub-A", correct: false, points_earned: 0, cumulative_score: 45 },
                    { buzzer_sub: "sub-B", correct: false, points_earned: 0, cumulative_score: 25 }
                ],
                ranking: [
                    { rank: 1, participant_name: "Alice", cumulative_score: 45, total_time_ms: 20000 },
                    { rank: 2, participant_name: "Bob", cumulative_score: 25, total_time_ms: 12400 }
                ]
            }
        });
    });
    it("should give the buzzers invalidated before the timer ran out, when the question was put back in play and nobody buzzed again", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-A", "10:00:02.300");
        pilot.invalidateAnswer();
        reopenedAt("10:00:15.000");

        const closing = pilot.closeExpiredSpeedQuestion(OPEN_QUESTION);

        expect(closing).toMatchObject({ kind: "closed", question: { winner: null, buzzers: [{ participant_order: 1, status: "invalidated", time_ms: 15000 }] } });
    });
});

describe("US-012/CA-19 - DefaultGamePilot.buzz() of a buzzer already invalidated on the question", () => {
    it("should ignore the buzz, with ALREADY_INVALIDATED, the game and the participant, and write nothing", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        pilot.invalidateAnswer();
        reopenedAt("10:00:06.000");

        expect(pilot.buzz(buzzerOf("sub-C"))).toEqual({ kind: "ignored", reason: "ALREADY_INVALIDATED", game_id: GAME_ID, participant_order: 3 });
        expect(games.transition).not.toHaveBeenCalled();
    });
});

describe("US-012/CA-19 - DefaultGamePilot.buzz() after an invalidation", () => {
    it("should still lock the question on the buzz of a player who was not invalidated", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        pilot.invalidateAnswer();
        reopenedAt("10:00:06.000");

        expect(pilot.buzz(buzzerOf("sub-A"))).toMatchObject({ kind: "locked", participant_order: 1 });
    });
});

describe("US-012/CA-19 - DefaultGamePilot.announceTitle() forgets the buzzers invalidated on the question before", () => {
    it("should let a buzzer invalidated on the previous SPEED question buzz on the next one", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        pilot.invalidateAnswer();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "OPEN" }));
        pilot.announceTitle();
        reopenedAt("10:00:06.000");

        expect(pilot.buzz(buzzerOf("sub-C"))).toMatchObject({ kind: "locked", participant_order: 3 });
    });
    it("should start the timer of the next SPEED question from nothing: the time already run on the previous one is not counted", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:30.000Z"));
        pilot.invalidateAnswer();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "OPEN" }));
        pilot.announceTitle();
        reopenedAt("10:00:32.000");

        expect(pilot.buzz(buzzerOf("sub-C"))).toMatchObject({ kind: "locked", time_ms: 2000 });
    });
});

describe("US-012/CA-21 - DefaultGamePilot.validateAnswer() of a game that is not QUESTION_BUZZED", () => {
    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_CLOSED"])("should refuse a game whose status is %s, read nothing and write nothing", (status) => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expectValidationRefusedWithoutReadOrWrite();
    });
    it("should refuse the validation without any active game", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expectValidationRefusedWithoutReadOrWrite();
    });
    it("should refuse the validation of a game QUESTION_BUZZED that this hub did not open, as after a restart of the hub (decision #150)", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));

        expectValidationRefusedWithoutReadOrWrite();
    });
    it("should refuse the validation of a QUESTION_BUZZED game when no buzz holds the SPEED question this hub knows", () => {
        aSpeedQuestionOpenAt();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));

        expectValidationRefusedWithoutReadOrWrite();
    });
    it("should refuse the validation of a QUESTION_BUZZED game while the question this hub knows is an MCQ (decision #150)", () => {
        revealAnMcqAfterTheSpeedQuestion();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_BUZZED" }));
        vi.mocked(quizQuestions.questionAt).mockClear();

        expectValidationRefusedWithoutReadOrWrite();
    });
});

function expectValidationRefusedWithoutReadOrWrite(): void {
    expect(pilot.validateAnswer()).toEqual({ kind: "invalid_state" });
    expectNothingReadNorSaved();
}

describe("US-012 and decision #150 - DefaultGamePilot leaves the SPEED question as it was when it cannot save", () => {
    it("should let the error out of the validation, and let the admin validate again, when the row of the winner cannot be saved", () => {
        charlieHoldsTheQuestionAfterAlice();
        vi.mocked(games.closeQuestion).mockImplementationOnce(() => { throw new Error("disk full"); });

        expect(() => pilot.validateAnswer()).toThrow("disk full");
        expect(pilot.validateAnswer()).toMatchObject({ kind: "validated" });
    });
    it("should let the error out of the invalidation that closes the question, and let the admin invalidate again", () => {
        connectSpeedPlayers("sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(games.closeQuestion).mockImplementationOnce(() => { throw new Error("disk full"); });

        expect(() => pilot.invalidateAnswer()).toThrow("disk full");
        expect(pilot.invalidateAnswer()).toMatchObject({ kind: "closed", invalidated_sub: "sub-C" });
    });
    it("should let the error out of the invalidation that puts the question back in play, and let the admin invalidate again with the same time left", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(games.transition).mockImplementationOnce(() => { throw new Error("disk full"); });

        expect(() => pilot.invalidateAnswer()).toThrow("disk full");
        expect(pilot.invalidateAnswer()).toEqual({ kind: "reopened", invalidated_sub: "sub-C", invalidated_subs: ["sub-C"], remaining_ms: 10900, remaining_seconds: 11, open: OPEN_QUESTION });
    });
});

describe("US-012/CA-8 - DefaultGamePilot.announceTitle() when the quiz has no question left", () => {
    it("should say there is no more question, read no question and write nothing, when the quiz has none at the current index of the game", () => {
        vi.mocked(quizQuestions.hasQuestionAt).mockReturnValue(false);

        expect(pilot.announceTitle()).toEqual({ kind: "no_more_questions" });
        expect(quizQuestions.hasQuestionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 2);
        expect(quizQuestions.questionAt).not.toHaveBeenCalled();
        expect(games.transition).not.toHaveBeenCalled();
    });
});

describe("US-011/CA-9 and CA-10 - DefaultGamePilot.revealChoices() reveals the choices of the current question of the active game", () => {
    it("should reveal the index, the four choices, the start date and the time limit of the question at the current index of the quiz of the game", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));

        const revelation = pilot.revealChoices();

        expect(revelation).toEqual({
            kind: "revealed",
            question: { question_index: 2, choices: CHOICES, started_at: "2026-11-29T10:00:00.000Z", time_limit: 30 },
            open: OPEN_QUESTION
        });
        expect(quizQuestions.questionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 2);
    });
});

describe("US-011/CA-13 - DefaultGamePilot.revealChoices() refuses a game that is not QUESTION_TITLE", () => {
    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should refuse the choices of a game whose status is %s, read nothing and write nothing", (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expectRefusedWithoutReadOrWrite(() => pilot.revealChoices());
    });
});

describe("US-011/CA-2 and CA-9 - DefaultGamePilot.revealChoices() moves the game to QUESTION_OPEN", () => {
    it("should write the QUESTION_OPEN status of the active game with the date that is the start of the timer", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));

        pilot.revealChoices();

        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "QUESTION_OPEN", "2026-11-29T10:00:00.000Z");
    });
});

describe("US-011/CA-13 - DefaultGamePilot.revealChoices() without an active game", () => {
    it("should refuse the choices, read nothing and write nothing", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expectRefusedWithoutReadOrWrite(() => pilot.revealChoices());
    });
});

describe("US-011/CA-2 - DefaultGamePilot.revealChoices() reads the question before it writes the status", () => {
    it("should leave the game QUESTION_TITLE, writing nothing, when the question cannot be read", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));
        vi.mocked(quizQuestions.questionAt).mockImplementation(() => { throw new NotFoundError(); });

        expect(() => pilot.revealChoices()).toThrow(NotFoundError);
        expect(games.transition).not.toHaveBeenCalled();
    });
});

// The game is in QUESTION_TITLE, the choices are revealed at the given date and the clock moves on to the answer date.
function openQuestionAnsweredAt(startedAt: string, answeredAt: string): void {
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));
    vi.mocked(clock.now).mockReturnValue(new Date(startedAt));
    pilot.revealChoices();
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
    vi.mocked(clock.now).mockReturnValue(new Date(answeredAt));
}

describe("US-011/CA-14 and CA-16 - DefaultGamePilot.recordAnswer(sub, value) records the answer of a buzzer to the question that is open", () => {
    it("should record the answer under the participant of the buzzer, with the time elapsed since the choices were revealed", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:04.230Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });

        const recording = pilot.recordAnswer(buzzerSubOf("sub-B"), "A");

        expect(recording).toEqual({ kind: "recorded", participant_order: 2, participant_name: "Bob", answer: "A", time_ms: 4230 });
        expect(games.participantOfBuzzer).toHaveBeenCalledExactlyOnceWith(GAME_ID, "sub-B");
    });
});

describe("US-011/CA-14 - DefaultGamePilot.recordAnswer(sub, value) accepts the four propositions", () => {
    it.each(["A", "B", "C", "D"])("should record the answer %s", (value) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });

        expect(pilot.recordAnswer(buzzerSubOf("sub-B"), value)).toMatchObject({ kind: "recorded", answer: value });
    });
});

describe("US-011/CA-20 - DefaultGamePilot.recordAnswer(sub, value) ignores a value that is none of A, B, C and D", () => {
    it.each<[string, unknown]>([
        ["another letter", "E"], ["a lowercase letter", "a"], ["two letters of the propositions", "AB"], ["an empty text", ""],
        ["a number", 1], ["null", null], ["no value", undefined], ["a list", ["A"]], ["an object", { value: "A" }]
    ])("should ignore %s and record nothing", (_description, value) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });

        expect(pilot.recordAnswer(buzzerSubOf("sub-B"), value)).toEqual({ kind: "ignored", reason: "INVALID_VALUE", game_id: GAME_ID, participant_order: 2 });
        expect(pilot.recordAnswer(buzzerSubOf("sub-B"), "A")).toMatchObject({ kind: "recorded" });
    });
});

describe("US-011/CA-19 - DefaultGamePilot.recordAnswer(sub, value) ignores a second answer of the same participant to the question", () => {
    it("should ignore the second answer, whatever its value, and still record the answer of another participant", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockImplementation((_gameId, sub) => sub === "sub-B" ? { order: participantOrderOf(2), name: "Bob" } : { order: participantOrderOf(3), name: "Charlie" });

        const first = pilot.recordAnswer(buzzerSubOf("sub-B"), "A");
        const second = pilot.recordAnswer(buzzerSubOf("sub-B"), "B");
        const sameValue = pilot.recordAnswer(buzzerSubOf("sub-B"), "A");
        const other = pilot.recordAnswer(buzzerSubOf("sub-C"), "A");

        expect(first).toMatchObject({ kind: "recorded", participant_order: 2, answer: "A" });
        expect(second).toEqual({ kind: "ignored", reason: "DUPLICATE_ANSWER", game_id: GAME_ID, participant_order: 2 });
        expect(sameValue).toEqual({ kind: "ignored", reason: "DUPLICATE_ANSWER", game_id: GAME_ID, participant_order: 2 });
        expect(other).toMatchObject({ kind: "recorded", participant_order: 3 });
    });
});

describe("US-011/CA-21 - DefaultGamePilot.expireQuestion(open) closes the answers to the question when its timer is over", () => {
    it("should record the answer received before the end of the timer and ignore the one received after it, the game staying QUESTION_OPEN", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:29.999Z");
        vi.mocked(games.participantOfBuzzer).mockImplementation((_gameId, sub) => sub === "sub-B" ? { order: participantOrderOf(2), name: "Bob" } : { order: participantOrderOf(3), name: "Charlie" });

        const before = pilot.recordAnswer(buzzerSubOf("sub-B"), "A");
        pilot.expireQuestion(OPEN_QUESTION);
        const after = pilot.recordAnswer(buzzerSubOf("sub-C"), "A");

        expect(before).toMatchObject({ kind: "recorded", participant_order: 2 });
        expect(after).toEqual({ kind: "ignored", reason: "TIMER_EXPIRED", game_id: GAME_ID, participant_order: 3 });
        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "QUESTION_OPEN", "2026-11-29T10:00:00.000Z");
    });
    it("should ignore an answer to the question after its timer is over, though the clock has not reached the time limit", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });

        pilot.expireQuestion(OPEN_QUESTION);

        expect(pilot.recordAnswer(buzzerSubOf("sub-B"), "A")).toMatchObject({ kind: "ignored", reason: "TIMER_EXPIRED" });
    });
    it("should do nothing when no question was opened", () => {
        expect(() => pilot.expireQuestion(OPEN_QUESTION)).not.toThrow();
        expect(games.transition).not.toHaveBeenCalled();
    });
});

describe("US-011/CA-21 - DefaultGamePilot.expireQuestion(open) says whether the timer that is over was the one of the question open now", () => {
    it("should answer true for the question the timer was started for, which is open now", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");

        expect(pilot.expireQuestion(OPEN_QUESTION)).toBe(true);
    });
    it.each([
        ["the game deleted, whose game is gone", { game_id: OTHER_GAME_ID, question_index: 2 }],
        ["another question of the game", { game_id: GAME_ID, question_index: 3 }],
        ["the first question of another game, as a game started after the abandon opens it", { game_id: OTHER_GAME_ID, question_index: 0 }]
    ])("should answer false for the timer of %s, and keep taking the answers to the question open now", (_label, open) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });

        expect(pilot.expireQuestion(open)).toBe(false);

        expect(pilot.recordAnswer(buzzerSubOf("sub-B"), "A")).toMatchObject({ kind: "recorded", participant_order: 2 });
    });
});

// The answer is ignored for the state of the game, the game named when there is one, and no participant is looked for.
function expectAnswerRefusedForState(gameId: string | null): void {
    expect(pilot.recordAnswer(buzzerSubOf("sub-B"), "A")).toEqual({ kind: "ignored", reason: "INVALID_STATE", game_id: gameId, participant_order: null });
    expect(games.participantOfBuzzer).not.toHaveBeenCalled();
}

describe("US-011/CA-18 - DefaultGamePilot.recordAnswer(sub, value) ignores an answer when the game is not QUESTION_OPEN", () => {
    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should ignore the answer of a game whose status is %s and resolve no participant", (status) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expectAnswerRefusedForState(GAME_ID);
    });
    it("should ignore the answer when there is no active game", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expectAnswerRefusedForState(null);
    });
    it("should ignore the answer to a question whose choices this hub never revealed", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));

        expectAnswerRefusedForState(GAME_ID);
    });
});

describe("US-011/CA-22 - DefaultGamePilot.recordAnswer(sub, value) ignores the answer of a buzzer that has no participant in the game", () => {
    it("should ignore the answer, naming the game and no participant, and record nothing for that buzzer", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue(undefined);

        const recording = pilot.recordAnswer(buzzerSubOf("sub-late"), "A");

        expect(recording).toEqual({ kind: "ignored", reason: "UNKNOWN_PARTICIPANT", game_id: GAME_ID, participant_order: null });
        expect(games.participantOfBuzzer).toHaveBeenCalledExactlyOnceWith(GAME_ID, "sub-late");
    });
});

describe("US-011/CA-19 and CA-21 - DefaultGamePilot.revealChoices() starts the answers of the next question from nothing", () => {
    it("should accept again the answer of a participant who answered the question before, and time it from the new reveal", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });
        pilot.recordAnswer(buzzerSubOf("sub-B"), "A");
        pilot.expireQuestion(OPEN_QUESTION);

        openQuestionAnsweredAt("2026-11-29T10:01:00.000Z", "2026-11-29T10:01:02.500Z");
        const recording = pilot.recordAnswer(buzzerSubOf("sub-B"), "A");

        expect(recording).toEqual({ kind: "recorded", participant_order: 2, participant_name: "Bob", answer: "A", time_ms: 2500 });
    });
});

// The buzzers of these subjects are connected, assigned to the participant of the same position in the game: sub-A is the participant 1, sub-B the 2, and so on.
function connectBuzzers(...subs: string[]): void {
    vi.mocked(connectedBuzzers.inConnectionOrder).mockReturnValue(subs.map(sub => ({ sub: buzzerSubOf(sub), username: "user of " + sub })));
    vi.mocked(games.participantOfBuzzer).mockImplementation((_gameId, sub) => {
        const order = ["sub-A", "sub-B", "sub-C"].indexOf(sub) + 1;
        return order === 0 ? undefined : { order: participantOrderOf(order), name: "participant " + order };
    });
}

describe("US-011/CA-17 - DefaultGamePilot.announceAllAnswered() tells when every required player has answered the question", () => {
    it("should be true when the only buzzer connected has answered", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");

        expect(pilot.announceAllAnswered()).toBe(true);
    });
    it("should be false while a connected buzzer has not answered, and true when the last one answers", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A", "sub-B");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        const withOneAnswer = pilot.announceAllAnswered();
        pilot.recordAnswer(buzzerSubOf("sub-B"), "C");

        expect(withOneAnswer).toBe(false);
        expect(pilot.announceAllAnswered()).toBe(true);
    });
});

describe("US-011/CA-17 and decision #134 - DefaultGamePilot.announceAllAnswered() tells once per question", () => {
    it("should be true the first time every required player has answered and false afterwards, whatever happens next", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A", "sub-B");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        pilot.recordAnswer(buzzerSubOf("sub-B"), "B");
        const first = pilot.announceAllAnswered();
        const second = pilot.announceAllAnswered();
        connectBuzzers("sub-A");
        const afterALeaving = pilot.announceAllAnswered();

        expect([first, second, afterALeaving]).toEqual([true, false, false]);
    });
});

describe("US-011/CA-17 and decision #133 - DefaultGamePilot.announceAllAnswered() waits for the buzzers connected now", () => {
    it("should be true when the buzzer that has not answered is disconnected, and false again when it reconnects", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A", "sub-B");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        connectBuzzers("sub-A");
        const afterBLeaving = pilot.announceAllAnswered();
        connectBuzzers("sub-A", "sub-B");
        const afterBReturning = pilot.announceAllAnswered();

        expect([afterBLeaving, afterBReturning]).toEqual([true, false]);
    });
    it("should ignore a connected buzzer that has no participant in the game", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A", "sub-late");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");

        expect(pilot.announceAllAnswered()).toBe(true);
    });
});

describe("US-011/CA-17 and decision #134 - DefaultGamePilot.announceAllAnswered() without any required player", () => {
    it.each<[string, string[]]>([
        ["no buzzer is connected", []],
        ["the only buzzer connected has no participant in the game", ["sub-late"]]
    ])("should be false when %s", (_description, subs) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers(...subs);

        expect(pilot.announceAllAnswered()).toBe(false);
    });
});

describe("US-011/CA-17 - DefaultGamePilot.announceAllAnswered() only for the question that is open", () => {
    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should be false when every buzzer has answered but the game is %s", (status) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expect(pilot.announceAllAnswered()).toBe(false);
    });
    it("should be false when there is no active game", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expect(pilot.announceAllAnswered()).toBe(false);
    });
    it("should be false when this hub never revealed the choices of the question", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
        connectBuzzers("sub-A");

        expect(pilot.announceAllAnswered()).toBe(false);
    });
});

describe("US-011/CA-17 and CA-21 - DefaultGamePilot.announceAllAnswered() once the timer of the question is over", () => {
    it("should be false when the last required player disconnects after the timer is over, and for the next question again true", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A", "sub-B");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        pilot.expireQuestion(OPEN_QUESTION);
        connectBuzzers("sub-A");
        const afterTimerEnd = pilot.announceAllAnswered();

        openQuestionAnsweredAt("2026-11-29T10:01:00.000Z", "2026-11-29T10:01:01.000Z");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "B");

        expect([afterTimerEnd, pilot.announceAllAnswered()]).toEqual([false, true]);
    });
});

describe("US-011/CA-17 - DefaultGamePilot.revealChoices() lets the admin be told again for the next question", () => {
    it("should be true again when every required player has answered the next question", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        connectBuzzers("sub-A");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        pilot.announceAllAnswered();

        openQuestionAnsweredAt("2026-11-29T10:01:00.000Z", "2026-11-29T10:01:01.000Z");
        const beforeTheAnswer = pilot.announceAllAnswered();
        pilot.recordAnswer(buzzerSubOf("sub-A"), "B");

        expect([beforeTheAnswer, pilot.announceAllAnswered()]).toEqual([false, true]);
    });
});

describe("US-011/CA-28 - DefaultGamePilot.correctQuestion() refuses a game whose question is not open", () => {
    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should refuse the correction of a game whose status is %s, read nothing and write nothing", (status) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));
        vi.mocked(quizQuestions.questionAt).mockClear();

        expectCorrectionRefusedWithoutReadOrWrite();
    });
    it("should refuse the correction when there is no active game", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expectCorrectionRefusedWithoutReadOrWrite();
    });
    it("should refuse the correction of a question whose choices this hub never revealed", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));

        expectCorrectionRefusedWithoutReadOrWrite();
    });
});

function expectCorrectionRefusedWithoutReadOrWrite(): void {
    expect(pilot.correctQuestion()).toEqual({ kind: "invalid_state" });
    expectNothingReadNorSaved();
}

// No question was read, no score was read and no result was saved.
function expectNothingReadNorSaved(): void {
    expect(quizQuestions.questionAt).not.toHaveBeenCalled();
    expect(games.participantScores).not.toHaveBeenCalled();
    expect(games.closeQuestion).not.toHaveBeenCalled();
}

// The question of the quiz as the pilot reads it, with the fields the test is about.
function quizQuestion(overrides: Partial<QuizQuestion> = {}): QuizQuestion {
    return { id: QUESTION_ID, type: "MCQ", title: "Quelle est la capitale de la France ?", time_limit: 30, choices: CHOICES, correct_answer: "Paris", points: 10, image_path: null, audio_path: null, ...overrides };
}

const PARTICIPANT_NAMES = ["Alice", "Bob", "Charlie", "Dave"];
const BUZZER_SUBS = [buzzerSubOf("sub-A"), buzzerSubOf("sub-B")];

// Every participant of the game has this score before the question is corrected, and has spent no time answering.
function scoresBefore(...scores: number[]): void {
    standingsBefore(...scores.map(score => ({ score, total_time_ms: 0 })));
}

describe("US-011/CA-24 and CA-33 - DefaultGamePilot.correctQuestion() saves the result of a participant who answered right", () => {
    it("should save the answer, its time, the points of the question and the score before plus those points, under the question, and close the question at the date of the correction", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ correct_answer: "Lyon", points: 15 }));
        connectBuzzers("sub-A");
        scoresBefore(5);
        pilot.recordAnswer(buzzerSubOf("sub-A"), "B");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:32.000Z"));

        const correction = pilot.correctQuestion();

        expect(correction).toMatchObject({ kind: "corrected", game_id: GAME_ID, question_index: 2, participants_count: 1 });
        expect(games.closeQuestion).toHaveBeenCalledExactlyOnceWith(GAME_ID, [
            { id: "019d9a00-0000-7000-8000-000000000101", question_id: QUESTION_ID, participant_order: 1, answer: letter("B"), time_ms: 3100, points_earned: 15, cumulative_score: 20 }
        ], "2026-11-29T10:00:32.000Z");
        expect(quizQuestions.questionAt).toHaveBeenLastCalledWith(QUIZ_ID, 2);
        expect(games.participantScores).toHaveBeenCalledExactlyOnceWith(GAME_ID);
    });
});

describe("US-011/CA-24 and US-005/CA-10 - DefaultGamePilot.correctQuestion() finds the correct proposition without regard to case", () => {
    it.each(["lyon", "LYON"])("should credit the points of the question to the participant who answered the proposition Lyon when the correct answer is stored as %s", (correctAnswer) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ correct_answer: correctAnswer, points: 15 }));
        connectBuzzers("sub-A");
        scoresBefore(0);
        pilot.recordAnswer(buzzerSubOf("sub-A"), "B");

        pilot.correctQuestion();

        expect(games.closeQuestion).toHaveBeenCalledWith(GAME_ID, [expect.objectContaining({ answer: letter("B"), points_earned: 15, cumulative_score: 15 })], expect.any(String));
    });
});

describe("US-011/CA-23 and CA-29 - DefaultGamePilot.correctQuestion() waits for the required players while the timer is running", () => {
    it("should answer that answers are pending, read nothing and write nothing, while a connected buzzer has not answered", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        connectBuzzers("sub-A", "sub-B");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        vi.mocked(quizQuestions.questionAt).mockClear();

        expect(pilot.correctQuestion()).toEqual({ kind: "answers_pending" });
        expect(quizQuestions.questionAt).not.toHaveBeenCalled();
        expect(games.participantScores).not.toHaveBeenCalled();
        expect(games.closeQuestion).not.toHaveBeenCalled();
    });
    it("should close the question once the last required player has answered", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        connectBuzzers("sub-A", "sub-B");
        scoresBefore(0, 0);
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        const whileOneIsMissing = pilot.correctQuestion();
        pilot.recordAnswer(buzzerSubOf("sub-B"), "C");

        expect([whileOneIsMissing.kind, pilot.correctQuestion().kind]).toEqual(["answers_pending", "corrected"]);
    });
});

describe("US-011/CA-23 and decision #133 - DefaultGamePilot.correctQuestion() once the timer of the question is over", () => {
    it("should close the question though a required player has not answered, and save that player as having given no answer", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        connectBuzzers("sub-A", "sub-B");
        scoresBefore(0, 0);
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        pilot.expireQuestion(OPEN_QUESTION);

        expect(pilot.correctQuestion()).toMatchObject({ kind: "corrected", participants_count: 2 });
        expect(games.closeQuestion).toHaveBeenCalledOnce();
    });
});

describe("US-011/CA-24 - DefaultGamePilot.correctQuestion() credits no point for a wrong answer", () => {
    it("should save the wrong answer with 0 point and the score the participant had before", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.200Z");
        connectBuzzers("sub-A", "sub-B");
        scoresBefore(25, 30);
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        pilot.recordAnswer(buzzerSubOf("sub-B"), "C");

        pilot.correctQuestion();

        expect(games.closeQuestion).toHaveBeenCalledWith(GAME_ID, [
            expect.objectContaining({ participant_order: 1, answer: letter("A"), points_earned: 10, cumulative_score: 35 }),
            expect.objectContaining({ participant_order: 2, answer: letter("C"), time_ms: 5200, points_earned: 0, cumulative_score: 30 })
        ], expect.any(String));
    });
    it("should credit no point to any answer, and none to a participant who gave no answer, when no proposition is the correct answer", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.200Z");
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ choices: [], correct_answer: "Paris" }));
        connectBuzzers("sub-A", "sub-B");
        scoresBefore(0, 0);
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        pilot.expireQuestion(OPEN_QUESTION);

        pilot.correctQuestion();

        expect(games.closeQuestion).toHaveBeenCalledWith(GAME_ID, [
            expect.objectContaining({ participant_order: 1, answer: letter("A"), points_earned: 0, cumulative_score: 0 }),
            expect.objectContaining({ participant_order: 2, answer: NO_ANSWER, points_earned: 0, cumulative_score: 0 })
        ], expect.any(String));
    });
});

describe("US-011/CA-34 and decision #135 - DefaultGamePilot.correctQuestion() saves every participant who gave no answer", () => {
    it("should save the participant of a connected buzzer that did not answer, of a buzzer that left and of no buzzer, with no answer, the time limit as time, 0 point and the score before", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.200Z");
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ time_limit: 45 }));
        connectBuzzers("sub-A", "sub-B");
        scoresBefore(5, 12, 7, 0);
        pilot.recordAnswer(buzzerSubOf("sub-B"), "A");
        connectBuzzers("sub-A");
        pilot.expireQuestion(OPEN_QUESTION);

        const correction = pilot.correctQuestion();

        expect(correction).toMatchObject({ kind: "corrected", participants_count: 4 });
        expect(games.closeQuestion).toHaveBeenCalledWith(GAME_ID, [
            expect.objectContaining({ participant_order: 1, answer: NO_ANSWER, time_ms: 45000, points_earned: 0, cumulative_score: 5 }),
            expect.objectContaining({ participant_order: 2, answer: letter("A"), time_ms: 5200, points_earned: 10, cumulative_score: 22 }),
            expect.objectContaining({ participant_order: 3, answer: NO_ANSWER, time_ms: 45000, points_earned: 0, cumulative_score: 7 }),
            expect.objectContaining({ participant_order: 4, answer: NO_ANSWER, time_ms: 45000, points_earned: 0, cumulative_score: 0 })
        ], expect.any(String));
    });
    it("should close the question before the end of the timer with no required player, saving every participant as having given no answer", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.200Z");
        scoresBefore(3, 4);

        const correction = pilot.correctQuestion();

        expect(correction).toMatchObject({ kind: "corrected", game_id: GAME_ID, question_index: 2, participants_count: 2 });
        expect(games.closeQuestion).toHaveBeenCalledWith(GAME_ID, [
            expect.objectContaining({ participant_order: 1, answer: NO_ANSWER, time_ms: 30000, points_earned: 0, cumulative_score: 3 }),
            expect.objectContaining({ participant_order: 2, answer: NO_ANSWER, time_ms: 30000, points_earned: 0, cumulative_score: 4 })
        ], expect.any(String));
    });
});

describe("US-011/CA-33 - DefaultGamePilot.correctQuestion() gives each result an id of its own", () => {
    it("should ask the generator for one id per participant, in the order of the participants", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.200Z");
        scoresBefore(0, 0, 0);

        pilot.correctQuestion();

        expect(games.closeQuestion).toHaveBeenCalledWith(GAME_ID, [
            expect.objectContaining({ participant_order: 1, id: "019d9a00-0000-7000-8000-000000000101" }),
            expect.objectContaining({ participant_order: 2, id: "019d9a00-0000-7000-8000-000000000102" }),
            expect.objectContaining({ participant_order: 3, id: "019d9a00-0000-7000-8000-000000000103" })
        ], expect.any(String));
    });
});

describe("US-011/CA-33 - DefaultGamePilot.correctQuestion() leaves the game as it was when it cannot save", () => {
    it("should write nothing and let the error out when the question of the quiz cannot be read", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.200Z");
        vi.mocked(quizQuestions.questionAt).mockImplementation(() => { throw new NotFoundError(); });

        expect(() => pilot.correctQuestion()).toThrow(NotFoundError);
        expect(games.closeQuestion).not.toHaveBeenCalled();
    });
    it("should let the error out, and announce no correction, when the results cannot be saved", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.200Z");
        scoresBefore(0);
        vi.mocked(games.closeQuestion).mockImplementation(() => { throw new Error("the results cannot be saved"); });

        expect(() => pilot.correctQuestion()).toThrow("the results cannot be saved");
    });
});

// What each participant had before the question is corrected: its score and the time it spent answering.
function standingsBefore(...standings: Array<{ score: number, total_time_ms: number }>): void {
    vi.mocked(games.participantScores).mockReturnValue(standings.map(({ score, total_time_ms }, index) => ({
        order: participantOrderOf(index + 1), name: PARTICIPANT_NAMES[index] ?? `Participant ${index + 1}`, buzzer_sub: BUZZER_SUBS[index] ?? null, score, total_time_ms
    })));
}

function corrected(): Extract<ReturnType<typeof pilot.correctQuestion>, { kind: "corrected" }> {
    const correction = pilot.correctQuestion();
    if (correction.kind !== "corrected") {
        throw new Error(`the question was not corrected: ${correction.kind}`);
    }
    return correction;
}

describe("US-011/CA-25 and CA-26 - DefaultGamePilot.correctQuestion() gives the result of the question to tell", () => {
    it("should give the letter of the correct proposition and, for each participant by order, the buzzer, the name, the answer, its time, whether it is right and the points and score it earns", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ correct_answer: "Lyon", points: 15 }));
        connectBuzzers("sub-A", "sub-B");
        standingsBefore({ score: 5, total_time_ms: 4000 }, { score: 25, total_time_ms: 9000 });
        pilot.recordAnswer(buzzerSubOf("sub-A"), "B");
        pilot.recordAnswer(buzzerSubOf("sub-B"), "C");

        const correction = corrected();

        expect(correction.correct_answer).toBe("B");
        expect(correction.results).toEqual([
            { participant_order: 1, participant_name: "Alice", buzzer_sub: "sub-A", answer: "B", time_ms: 3100, correct: true, points_earned: 15, cumulative_score: 20 },
            { participant_order: 2, participant_name: "Bob", buzzer_sub: "sub-B", answer: "C", time_ms: 3100, correct: false, points_earned: 0, cumulative_score: 25 }
        ]);
    });
    it("should give a participant who gave no answer a null answer, the time limit as time, no right answer, 0 point and its score, with no buzzer when none was assigned", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ time_limit: 45 }));
        standingsBefore({ score: 5, total_time_ms: 0 }, { score: 7, total_time_ms: 0 }, { score: 0, total_time_ms: 0 });

        expect(corrected().results).toEqual([
            { participant_order: 1, participant_name: "Alice", buzzer_sub: "sub-A", answer: null, time_ms: 45000, correct: false, points_earned: 0, cumulative_score: 5 },
            { participant_order: 2, participant_name: "Bob", buzzer_sub: "sub-B", answer: null, time_ms: 45000, correct: false, points_earned: 0, cumulative_score: 7 },
            { participant_order: 3, participant_name: "Charlie", buzzer_sub: null, answer: null, time_ms: 45000, correct: false, points_earned: 0, cumulative_score: 0 }
        ]);
    });
    it("should give no correct letter, and no right answer, when no proposition is the correct answer", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:03.100Z");
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ choices: [], correct_answer: "Paris" }));
        connectBuzzers("sub-A");
        standingsBefore({ score: 0, total_time_ms: 0 });
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");

        const correction = corrected();

        expect(correction.correct_answer).toBeNull();
        expect(correction.results).toEqual([expect.objectContaining({ answer: "A", correct: false })]);
    });
});

describe("US-011/CA-26 and decision #136 - DefaultGamePilot.correctQuestion() ranks the participants with the question corrected", () => {
    it("should rank by score then by total time, the time of the question added to the time saved before, and give the same rank to a tie", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.000Z");
        connectBuzzers("sub-A", "sub-B", "sub-C");
        standingsBefore({ score: 20, total_time_ms: 10000 }, { score: 30, total_time_ms: 99000 }, { score: 20, total_time_ms: 10000 }, { score: 20, total_time_ms: 8000 });
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");
        pilot.recordAnswer(buzzerSubOf("sub-B"), "C");
        pilot.recordAnswer(buzzerSubOf("sub-C"), "A");
        pilot.expireQuestion(OPEN_QUESTION);

        expect(corrected().ranking).toEqual([
            { rank: 1, participant_name: "Alice", cumulative_score: 30, total_time_ms: 15000 },
            { rank: 1, participant_name: "Charlie", cumulative_score: 30, total_time_ms: 15000 },
            { rank: 3, participant_name: "Bob", cumulative_score: 30, total_time_ms: 104000 },
            { rank: 4, participant_name: "Dave", cumulative_score: 20, total_time_ms: 38000 }
        ]);
    });
});

describe("US-011/CA-30 - DefaultGamePilot.moveToNextQuestion() opens the next question of the quiz", () => {
    it("should move the game to the next index, OPEN, at the date of the message, and report that it moved, when the quiz has a question at that place", async () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_CLOSED" }));

        expect(await pilot.moveToNextQuestion()).toEqual({ kind: "moved" });

        expect(quizQuestions.hasQuestionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 3);
        expect(games.moveToQuestion).toHaveBeenCalledExactlyOnceWith(GAME_ID, 3, "2026-11-29T10:00:00.000Z");
        expect(games.transition).not.toHaveBeenCalled();
    });
});

// The question just corrected is the last one of the quiz: the game is QUESTION_CLOSED and the quiz has no question at the next place.
function closeLastQuestion(): void {
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_CLOSED" }));
    vi.mocked(quizQuestions.hasQuestionAt).mockReturnValue(false);
}

describe("US-011/CA-31 - DefaultGamePilot.moveToNextQuestion() completes the game after the last question", () => {
    it("should write the COMPLETED status at the date of the message, keep the question index, and report that the game is completed, when the quiz has no question at the next place", async () => {
        closeLastQuestion();
        standingsBefore({ score: 10, total_time_ms: 1000 });

        expect((await pilot.moveToNextQuestion()).kind).toBe("completed");

        expect(quizQuestions.hasQuestionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 3);
        expect(games.transition).toHaveBeenCalledExactlyOnceWith(GAME_ID, "COMPLETED", "2026-11-29T10:00:00.000Z");
        expect(games.moveToQuestion).not.toHaveBeenCalled();
    });
});

describe("US-011/CA-31 and decision #136 - DefaultGamePilot.moveToNextQuestion() gives the final ranking of the scores saved", () => {
    it("should rank every participant by score then by total time, with the same rank for a tie, from the scores saved, read before the game is written COMPLETED", async () => {
        closeLastQuestion();
        standingsBefore({ score: 20, total_time_ms: 38000 }, { score: 30, total_time_ms: 104000 }, { score: 30, total_time_ms: 15000 }, { score: 30, total_time_ms: 15000 });

        const move = await pilot.moveToNextQuestion();

        expect(move).toEqual({
            kind: "completed",
            ranking: [
                { rank: 1, participant_name: "Charlie", cumulative_score: 30, total_time_ms: 15000, buzzer_username: null },
                { rank: 1, participant_name: "Dave", cumulative_score: 30, total_time_ms: 15000, buzzer_username: null },
                { rank: 3, participant_name: "Bob", cumulative_score: 30, total_time_ms: 104000, buzzer_username: "user of sub-B" },
                { rank: 4, participant_name: "Alice", cumulative_score: 20, total_time_ms: 38000, buzzer_username: "user of sub-A" }
            ]
        });
        expect(games.participantScores).toHaveBeenCalledExactlyOnceWith(GAME_ID);
        expect(vi.mocked(games.participantScores).mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(vi.mocked(games.transition).mock.invocationCallOrder[0] ?? 0);
    });
});

describe("US-011/CA-31 and US-018 - DefaultGamePilot.moveToNextQuestion() names the buzzer of each line of the final ranking", () => {
    it("should give the username of the buzzer of each participant, null for a participant without a seat, read before the game is written COMPLETED", async () => {
        closeLastQuestion();
        standingsBefore({ score: 10, total_time_ms: 1000 }, { score: 30, total_time_ms: 2000 }, { score: 20, total_time_ms: 3000 });

        const move = await pilot.moveToNextQuestion();

        expect(move).toEqual({
            kind: "completed",
            ranking: [
                { rank: 1, participant_name: "Bob", cumulative_score: 30, total_time_ms: 2000, buzzer_username: "user of sub-B" },
                { rank: 2, participant_name: "Charlie", cumulative_score: 20, total_time_ms: 3000, buzzer_username: null },
                { rank: 3, participant_name: "Alice", cumulative_score: 10, total_time_ms: 1000, buzzer_username: "user of sub-A" }
            ]
        });
    });
    it("should leave the game QUESTION_CLOSED when the username of a buzzer cannot be read", async () => {
        closeLastQuestion();
        standingsBefore({ score: 10, total_time_ms: 1000 });
        vi.mocked(buzzerUsernames.usernameOf).mockRejectedValue(new NotFoundError());

        await expect(pilot.moveToNextQuestion()).rejects.toThrow(NotFoundError);

        expect(games.transition).not.toHaveBeenCalled();
    });
});

describe("US-011/CA-31 - DefaultGamePilot.moveToNextQuestion() completes the game once when it is asked twice while the usernames are read", () => {
    it("should complete the game and give the ranking to the first ask, and refuse the second as invalid_state, writing COMPLETED once", async () => {
        closeLastQuestion();
        standingsBefore({ score: 10, total_time_ms: 1000 });
        let giveUsername: (username: string) => void = () => { };
        vi.mocked(buzzerUsernames.usernameOf).mockReturnValue(new Promise(resolve => { giveUsername = resolve; }));
        vi.mocked(games.transition).mockImplementation(() => { vi.mocked(games.getActive).mockReturnValue(undefined); });

        const first = pilot.moveToNextQuestion();
        const second = pilot.moveToNextQuestion();
        giveUsername("quiz_buzzer_01");

        expect((await first).kind).toBe("completed");
        expect(await second).toEqual({ kind: "invalid_state" });
        expect(games.transition).toHaveBeenCalledOnce();
    });
});

describe("US-011/CA-32 - DefaultGamePilot.moveToNextQuestion() refuses a game whose question is not closed", () => {
    async function expectNextQuestionRefusedWithoutReadOrWrite(): Promise<void> {
        expect(await pilot.moveToNextQuestion()).toEqual({ kind: "invalid_state" });
        expect(quizQuestions.hasQuestionAt).not.toHaveBeenCalled();
        expect(games.participantScores).not.toHaveBeenCalled();
        expect(games.moveToQuestion).not.toHaveBeenCalled();
        expect(games.transition).not.toHaveBeenCalled();
    }

    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED"])("should refuse the next question of a game whose status is %s, read nothing and write nothing", async (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        await expectNextQuestionRefusedWithoutReadOrWrite();
    });
    it("should refuse the next question when there is no active game, read nothing and write nothing", async () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        await expectNextQuestionRefusedWithoutReadOrWrite();
    });
});

describe("US-011/CA-31 - DefaultGamePilot.moveToNextQuestion() leaves the game QUESTION_CLOSED when the scores cannot be read", () => {
    it("should let the error out and write nothing, so that the game is not COMPLETED without anyone being told", async () => {
        closeLastQuestion();
        vi.mocked(games.participantScores).mockImplementation(() => { throw new Error("disk unreadable"); });

        await expect(pilot.moveToNextQuestion()).rejects.toThrow("disk unreadable");
        expect(games.transition).not.toHaveBeenCalled();
        expect(games.moveToQuestion).not.toHaveBeenCalled();
    });
});

describe("US-011/CA-30 and CA-31 - DefaultGamePilot.moveToNextQuestion() leaves the game as it was when it cannot write", () => {
    it("should let the error out, and give no ranking, when the next question cannot be opened", async () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_CLOSED" }));
        vi.mocked(games.moveToQuestion).mockImplementation(() => { throw new Error("disk full"); });

        await expect(pilot.moveToNextQuestion()).rejects.toThrow("disk full");
    });
    it("should let the error out, and give no ranking, when the game cannot be completed", async () => {
        closeLastQuestion();
        standingsBefore({ score: 10, total_time_ms: 1000 });
        vi.mocked(games.transition).mockImplementation(() => { throw new Error("disk full"); });

        await expect(pilot.moveToNextQuestion()).rejects.toThrow("disk full");
    });
});

describe("US-010/CA-47 - DefaultGamePilot.forgetGame(gameId) forgets the MCQ question open in the game that is deleted", () => {
    it("should ignore an answer to the question once its game is forgotten, as if the choices had never been revealed", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });

        pilot.forgetGame(GAME_ID);

        expectAnswerRefusedForState(GAME_ID);
    });
});

describe("US-010/CA-47 - DefaultGamePilot.forgetGame(gameId) forgets nothing when the game deleted is not the active game", () => {
    it("should keep the question open in the active game when another game, a game that is over for instance, is deleted", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });

        pilot.forgetGame(OTHER_GAME_ID);

        expect(pilot.recordAnswer(buzzerSubOf("sub-B"), "A")).toMatchObject({ kind: "recorded", participant_order: 2 });
    });
    it("should keep the question when there is no active game to compare with the game deleted", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(2), name: "Bob" });
        vi.mocked(games.getActive).mockReturnValue(undefined);

        pilot.forgetGame(GAME_ID);
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));

        expect(pilot.recordAnswer(buzzerSubOf("sub-B"), "A")).toMatchObject({ kind: "recorded" });
    });
});

describe("US-010/CA-47 - DefaultGamePilot.forgetGame(gameId) forgets the SPEED question open in the game that is deleted", () => {
    it("should ignore a buzz on the question once its game is forgotten, as if this hub had never opened it", () => {
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(3), name: "Charlie" });
        aSpeedQuestionOpenAt();

        pilot.forgetGame(GAME_ID);

        expectBuzzIgnored("INVALID_STATE", GAME_ID);
    });
});

describe("US-019/CA-13 - DefaultGamePilot.gameState() reads the game and the time of its question in one step", () => {
    it("should give the time left that the clock says when the state is read, not when the usernames come back", async () => {
        aSpeedQuestionOpenAt();
        vi.mocked(games.participantScores).mockReturnValue([{ order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-1"), score: 0, total_time_ms: 0 }]);
        let giveUsername: (username: string) => void = () => { };
        vi.mocked(buzzerUsernames.usernameOf).mockReturnValue(new Promise(resolve => { giveUsername = resolve; }));

        const reading = pilot.gameState();
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:09.000Z"));
        giveUsername("quiz_buzzer_01");

        await expect(reading).resolves.toMatchObject({ status: "QUESTION_OPEN", started_at: "2026-11-29T10:00:00.000Z", time_limit: 15, remaining_seconds: 11 });
    });
});

describe("US-019/CA-13 and CA-33 - An MCQ whose timer is over has no second left, whatever the clock says", () => {
    beforeEach(() => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:29.500Z");
        standingsBefore({ score: 0, total_time_ms: 0 });
        pilot.expireQuestion(OPEN_QUESTION);
    });

    it("should hold remaining_seconds: 0 in the state of the game", async () => {
        await expect(pilot.gameState()).resolves.toMatchObject({ status: "QUESTION_OPEN", remaining_seconds: 0 });
    });
    it("should hold remaining_seconds: 0 in the choices replayed to a buzzer", () => {
        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toContainEqual(expect.objectContaining({ type: "question_choices", remaining_seconds: 0 }));
    });
});

describe("US-019/CA-10, CA-15 and CA-20 - DefaultGamePilot.adminGameState() is the state the admin is told", () => {
    const STANDINGS = [
        { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-1"), score: 10, total_time_ms: 9000 },
        { order: participantOrderOf(2), name: "Bob", buzzer_sub: null, score: 20, total_time_ms: 12000 },
        { order: participantOrderOf(3), name: "Carl", buzzer_sub: buzzerSubOf("sub-3"), score: 10, total_time_ms: 9000 }
    ];

    function aGameThatIsOver(status: GameStatus): void {
        vi.mocked(games.getActive).mockReturnValue(undefined);
        vi.mocked(games.getLast).mockReturnValue(activeGame({ status }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);
        vi.mocked(buzzerUsernames.usernameOf).mockImplementation(sub => Promise.resolve(`user of ${sub}`));
    }

    it.each<GameStatus>(["OPEN", "QUESTION_TITLE", "QUESTION_CLOSED"])("should be the state of the game in progress when it is %s, and not read the last game", async (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);
        vi.mocked(buzzerUsernames.usernameOf).mockImplementation(sub => Promise.resolve(`user of ${sub}`));

        await expect(pilot.adminGameState()).resolves.toEqual(await pilot.gameState());
        expect(games.getLast).not.toHaveBeenCalled();
    });

    it("should be nothing when the game in progress is PENDING, whatever the last game, which it is not read", async () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "PENDING" }));
        vi.mocked(games.getLast).mockReturnValue(activeGame({ status: "COMPLETED" }));

        await expect(pilot.adminGameState()).resolves.toBeUndefined();
        expect(games.getLast).not.toHaveBeenCalled();
    });

    it("should be nothing when there is no game", async () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);
        vi.mocked(games.getLast).mockReturnValue(undefined);

        await expect(pilot.adminGameState()).resolves.toBeUndefined();
    });

    it("should be the game, its participants with the username of their buzzer and the final ranking, without any time, when the last game is COMPLETED", async () => {
        aGameThatIsOver("COMPLETED");

        await expect(pilot.adminGameState()).resolves.toEqual({
            game_id: GAME_ID, status: "COMPLETED", question_index: 2, quiz_id: QUIZ_ID,
            participants: [
                { order: participantOrderOf(1), name: "Alice", cumulative_score: 10, buzzer_username: "user of sub-1" },
                { order: participantOrderOf(2), name: "Bob", cumulative_score: 20, buzzer_username: null },
                { order: participantOrderOf(3), name: "Carl", cumulative_score: 10, buzzer_username: "user of sub-3" }
            ],
            ranking: [
                { rank: 1, participant_name: "Bob", cumulative_score: 20, total_time_ms: 12000 },
                { rank: 2, participant_name: "Alice", cumulative_score: 10, total_time_ms: 9000 },
                { rank: 2, participant_name: "Carl", cumulative_score: 10, total_time_ms: 9000 }
            ]
        });
        expect(games.participantScores).toHaveBeenCalledExactlyOnceWith(GAME_ID);
    });

    it("should be the same participants and no ranking when the last game is IN_ERROR", async () => {
        aGameThatIsOver("IN_ERROR");

        const state = await pilot.adminGameState();

        expect(state).toMatchObject({ game_id: GAME_ID, status: "IN_ERROR", participants: [{ name: "Alice" }, { name: "Bob" }, { name: "Carl" }] });
        expect(state).not.toHaveProperty("ranking");
    });

    it("should reject when the username of a buzzer cannot be read, as the state of a game in progress does", async () => {
        aGameThatIsOver("COMPLETED");
        vi.mocked(buzzerUsernames.usernameOf).mockRejectedValue(new NotFoundError());

        await expect(pilot.adminGameState()).rejects.toThrow(NotFoundError);
    });
});

describe("US-019/CA-55 - DefaultGamePilot.adminGameState() says whether every player required has answered the MCQ, as all_answered does", () => {
    it("should be false when no buzzer of a participant is connected: no player is required", async () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        standingsBefore({ score: 0, total_time_ms: 0 });

        await expect(pilot.adminGameState()).resolves.toMatchObject({ player_answers: [], all_answered: false });
    });
    it("should still be true once all_answered was told, and not count as telling it", async () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        standingsBefore({ score: 0, total_time_ms: 0 });
        connectBuzzers("sub-A");
        pilot.recordAnswer(buzzerSubOf("sub-A"), "A");

        await expect(pilot.adminGameState()).resolves.toMatchObject({ all_answered: true });
        expect(pilot.announceAllAnswered()).toBe(true);
        await expect(pilot.adminGameState()).resolves.toMatchObject({ all_answered: true });
    });
});

describe("US-019/CA-57 - DefaultGamePilot.adminGameState() tells the result of the question closed now, not of another one", () => {
    it.each([
        ["the game and the question closed", {}, true],
        ["another question of the game", { current_question_index: 3 }, false],
        ["another game", { id: OTHER_GAME_ID }, false]
    ])("when the active game is QUESTION_CLOSED at %s", async (_name, game, told) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:01.000Z");
        standingsBefore({ score: 0, total_time_ms: 0 });
        corrected();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_CLOSED", ...game }));

        expect("question_result_summary" in (await pilot.adminGameState() ?? {})).toBe(told);
    });
});

describe("US-019/CA-54 - DefaultGamePilot.completionReplay() is the final ranking of the last game once it is over", () => {
    const STANDINGS = [
        { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-1"), score: 10, total_time_ms: 9000 },
        { order: participantOrderOf(2), name: "Bob", buzzer_sub: null, score: 20, total_time_ms: 12000 }
    ];

    it("should be game_completed with the ranking of the scores saved, when the last game is COMPLETED", async () => {
        vi.mocked(games.getLast).mockReturnValue(activeGame({ status: "COMPLETED" }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);
        vi.mocked(buzzerUsernames.usernameOf).mockResolvedValue("quiz_buzzer_01");

        expect(await pilot.completionReplay()).toEqual({
            type: "game_completed",
            ranking: [{ rank: 1, participant_name: "Bob", cumulative_score: 20, total_time_ms: 12000, buzzer_username: null }, { rank: 2, participant_name: "Alice", cumulative_score: 10, total_time_ms: 9000, buzzer_username: "quiz_buzzer_01" }]
        });
        expect(games.participantScores).toHaveBeenCalledExactlyOnceWith(GAME_ID);
    });

    it("should name the buzzer of each line, null for a participant without a seat", async () => {
        vi.mocked(games.getLast).mockReturnValue(activeGame({ status: "COMPLETED" }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);
        vi.mocked(buzzerUsernames.usernameOf).mockImplementation(sub => Promise.resolve(`user of ${sub}`));

        expect(await pilot.completionReplay()).toEqual({
            type: "game_completed",
            ranking: [
                { rank: 1, participant_name: "Bob", cumulative_score: 20, total_time_ms: 12000, buzzer_username: null },
                { rank: 2, participant_name: "Alice", cumulative_score: 10, total_time_ms: 9000, buzzer_username: "user of sub-1" }
            ]
        });
    });

    it.each<GameStatus>(["PENDING", "OPEN", "QUESTION_CLOSED", "IN_ERROR"])("should be nothing when the last game is %s, whose scores are not read", async (status) => {
        vi.mocked(games.getLast).mockReturnValue(activeGame({ status }));

        expect(await pilot.completionReplay()).toBeUndefined();
        expect(games.participantScores).not.toHaveBeenCalled();
    });

    it("should be nothing when there is no game", async () => {
        vi.mocked(games.getLast).mockReturnValue(undefined);

        expect(await pilot.completionReplay()).toBeUndefined();
    });
});

describe("US-019/CA-17, CA-18 and CA-19 - DefaultGamePilot.resumptionOf(sub) is what a buzzer that authenticates is told of the game in progress", () => {
    const STANDINGS = [
        { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-1"), score: 10, total_time_ms: 9000 },
        { order: participantOrderOf(2), name: "Bob", buzzer_sub: buzzerSubOf("sub-2"), score: 20, total_time_ms: 12000 },
        { order: participantOrderOf(3), name: "Carl", buzzer_sub: null, score: 30, total_time_ms: 3000 }
    ];

    it("should be the question index, the status of the game and the score of the participant of that buzzer, and no other score", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_CLOSED", current_question_index: 4 }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);

        expect(pilot.resumptionOf(buzzerSubOf("sub-2"))?.resumption).toEqual({ question_index: 4, cumulative_score: 20, status: "QUESTION_CLOSED", participant_name: "Bob" });
        expect(pilot.resumptionOf(buzzerSubOf("sub-1"))?.resumption).toEqual({ question_index: 4, cumulative_score: 10, status: "QUESTION_CLOSED", participant_name: "Alice" });
    });

    it("should name the game in progress, apart from what the buzzer is told of it (US-019/CA-25)", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "OPEN" }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);

        expect(pilot.resumptionOf(buzzerSubOf("sub-1"))?.game_id).toBe(GAME_ID);
    });

    it("should be nothing when there is no game in progress, and the last game, over or not, is not read", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);
        vi.mocked(games.getLast).mockReturnValue(activeGame({ status: "COMPLETED" }));

        expect(pilot.resumptionOf(buzzerSubOf("sub-1"))).toBeUndefined();
        expect(games.getLast).not.toHaveBeenCalled();
    });

    it("should be nothing when the game in progress is PENDING, and its scores are not read", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "PENDING" }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);

        expect(pilot.resumptionOf(buzzerSubOf("sub-1"))).toBeUndefined();
        expect(games.participantScores).not.toHaveBeenCalled();
    });

    it.each<GameStatus>(["OPEN", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED"])("should carry the real status, %s, of the game in progress", (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);

        expect(pilot.resumptionOf(buzzerSubOf("sub-1"))?.resumption).toMatchObject({ status, question_index: 2 });
    });

    it("should hold a score of 0 for a buzzer that has no participant in the game, whoever else has points, and for a participant that scored nothing", () => {
        vi.mocked(games.participantScores).mockReturnValue([...STANDINGS, { order: participantOrderOf(4), name: "Dina", buzzer_sub: buzzerSubOf("sub-4"), score: 0, total_time_ms: 0 }]);

        expect(pilot.resumptionOf(buzzerSubOf("sub-unseated"))?.resumption).toMatchObject({ cumulative_score: 0 });
        expect(pilot.resumptionOf(buzzerSubOf("sub-4"))?.resumption).toMatchObject({ cumulative_score: 0 });
    });

    it("should hold a null name for a buzzer that has no participant in the game (US-019/CA-18)", () => {
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);

        expect(pilot.resumptionOf(buzzerSubOf("sub-unseated"))?.resumption).toHaveProperty("participant_name", null);
    });

    it("should read nothing that waits, and no username: the state is the one of the buzzer alone", () => {
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);

        const resumed = pilot.resumptionOf(buzzerSubOf("sub-1"));

        expect(resumed).not.toBeInstanceOf(Promise);
        expect(Object.keys(resumed?.resumption ?? {}).sort()).toEqual(["cumulative_score", "participant_name", "question_index", "status"]);
        expect(buzzerUsernames.usernameOf).not.toHaveBeenCalled();
    });
});

describe("US-019/CA-29 - DefaultGamePilot.replayOf(sub) replays the title announced to a buzzer that authenticates while the game is QUESTION_TITLE", () => {
    it("should be the question_title of the current question, with its own fields only", () => {
        pilot.announceTitle();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([
            { type: "question_title", question_index: 2, question_type: "MCQ", title: "Quelle est la capitale de la France ?", time_limit: 30 }
        ]);
    });
});

describe("US-019/CA-28 - DefaultGamePilot.replayOf(sub) replays nothing when no question is in play", () => {
    it.each<[string, PilotedGame | undefined]>([
        ["the game is OPEN, between two questions", activeGame({ status: "OPEN" })],
        ["the game is PENDING", activeGame({ status: "PENDING" })],
        ["there is no game in progress", undefined]
    ])("should be nothing when %s, even after a title was announced", (_case, game) => {
        pilot.announceTitle();
        vi.mocked(games.getActive).mockReturnValue(game);

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([]);
    });
});

// The game has its question corrected: Alice, of the buzzer sub-A, has 25 points in all, the question included.
function aClosedQuestionCreditingAliceWith(saved: SavedResult): void {
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_CLOSED" }));
    vi.mocked(games.participantScores).mockReturnValue([
        { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-A"), score: 25, total_time_ms: 9000 }, { order: participantOrderOf(2), name: "Bob", buzzer_sub: buzzerSubOf("sub-B"), score: 40, total_time_ms: 8000 }
    ]);
    vi.mocked(games.savedResultOf).mockReturnValue(saved);
}

describe("US-019/CA-34 and CA-35 - DefaultGamePilot.replayOf(sub) replays the question_result of an MCQ to a buzzer with a seat once the game is QUESTION_CLOSED", () => {
    it.each<[string, SavedResult, object]>([
        ["the right answer", { answer: letter("A"), points_earned: 10 }, { player_answer: "A", correct: true, points_earned: 10 }],
        ["a wrong answer", { answer: letter("C"), points_earned: 0 }, { player_answer: "C", correct: false, points_earned: 0 }],
        ["no answer", { answer: NO_ANSWER, points_earned: 0 }, { player_answer: null, correct: false, points_earned: 0 }]
    ])("should be the question_result alone for %s saved, with the letter of the right proposition and the cumulative score, not even the title announced before", (_case, saved, result) => {
        pilot.announceTitle();
        aClosedQuestionCreditingAliceWith(saved);

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([{ type: "question_result", correct_answer: "A", ...result, cumulative_score: 25 }]);
        expect(games.savedResultOf).toHaveBeenCalledExactlyOnceWith(GAME_ID, QUESTION_ID, 1);
        expect(quizQuestions.questionAt).toHaveBeenLastCalledWith(QUIZ_ID, 2);
    });
});

describe("US-019/CA-34 and CA-35 - DefaultGamePilot.replayOf(sub) replays the question_result of a SPEED question to a buzzer with a seat once the game is QUESTION_CLOSED", () => {
    it.each<[string, SavedResult, object]>([
        ["the winner, which keeps its points", { answer: SPEED_WIN, points_earned: 20 }, { correct: true, points_earned: 20 }],
        ["a participant that did not win, buzzed or not, invalidated or not", { answer: NO_ANSWER, points_earned: 0 }, { correct: false, points_earned: 0 }]
    ])("should be the question_result alone of %s, with the correct answer as the question stores it, no answer of the player and the cumulative score", (_case, saved, result) => {
        aSpeedQuestionAtTheCurrentIndex();
        aClosedQuestionCreditingAliceWith(saved);

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([{ type: "question_result", correct_answer: "Pacifique", ...result, cumulative_score: 25 }]);
        expect(games.savedResultOf).toHaveBeenCalledExactlyOnceWith(GAME_ID, QUESTION_ID, 1);
    });
});

describe("US-011/CA-25 and US-019/CA-35 - DefaultGamePilot.replayOf(sub) replays the question_result of an MCQ that has no right proposition", () => {
    it.each<[string, SavedResult, AnswerValue | null]>([
        ["an answer", { answer: letter("A"), points_earned: 0 }, "A"],
        ["no answer", { answer: NO_ANSWER, points_earned: 0 }, null]
    ])("should carry no correct answer and be wrong for %s saved", (_case, saved, playerAnswer) => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue({ id: QUESTION_ID, type: "MCQ", title: "Quelle est la capitale du Canada ?", time_limit: 30, choices: CHOICES, correct_answer: "Ottawa", points: 10, image_path: null, audio_path: null });
        aClosedQuestionCreditingAliceWith(saved);

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([{ type: "question_result", correct_answer: null, player_answer: playerAnswer, correct: false, points_earned: 0, cumulative_score: 25 }]);
    });
});

describe("US-019/CA-37 - DefaultGamePilot.replayOf(sub) replays no question_result to a buzzer without a seat", () => {
    it("should be nothing once the game is QUESTION_CLOSED, and read nothing saved", () => {
        aClosedQuestionCreditingAliceWith({ answer: letter("A"), points_earned: 10 });

        expect(pilot.replayOf(buzzerSubOf("sub-Z"))).toEqual([]);
        expect(games.savedResultOf).not.toHaveBeenCalled();
    });
});

describe("US-019/CA-38 - DefaultGamePilot.replayOf(sub) replays nothing of a question that this hub did not put in play, as after a restart of the hub", () => {
    it("should be nothing when the game is QUESTION_TITLE and this hub announced no title, though the quiz holds the question", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([]);
    });
    it.each<GameStatus>(["QUESTION_OPEN", "QUESTION_BUZZED"])("should be nothing when the game is %s and this hub opened no question: no question, no time, no answer and no buzz", (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));
        vi.mocked(games.participantOfBuzzer).mockReturnValue({ order: participantOrderOf(1), name: "Alice" });

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([]);
        expect(quizQuestions.questionAt).not.toHaveBeenCalled();
    });
});

const REPLAYED_MCQ_TITLE = { type: "question_title", question_index: 2, question_type: "MCQ", title: "Quelle est la capitale de la France ?", time_limit: 30 };

describe("US-019/CA-30 and CA-33 - DefaultGamePilot.replayOf(sub) replays an MCQ open to a buzzer that authenticates", () => {
    it("should be the question_title, then the question_choices with the date of the reveal, the time limit and the seconds left", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:12.000Z");

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([
            REPLAYED_MCQ_TITLE,
            { type: "question_choices", question_index: 2, choices: CHOICES, started_at: "2026-11-29T10:00:00.000Z", time_limit: 30, remaining_seconds: 18 }
        ]);
    });
});

describe("US-019/CA-33 - DefaultGamePilot.replayOf(sub) counts the seconds left on the timer of an MCQ, rounded up, and none once it is over", () => {
    it.each([
        ["10:00:12.500", 18], ["10:00:29.001", 1], ["10:00:30.000", 0], ["10:00:31.000", 0], ["10:05:00.000", 0]
    ])("should hold, when the clock says %s for choices revealed at 10:00:00 with 30 s, %i seconds left", (now, left) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", `2026-11-29T${now}Z`);

        expect(pilot.replayOf(buzzerSubOf("sub-A"))[1]).toMatchObject({ type: "question_choices", remaining_seconds: left });
    });
});

// The master has the ranking shown while the game is in that status, at the current question: Bob leads Alice, and Alice is the buzzer sub-A.
const SHOWN_RANKING = [
    { rank: 1, participant_name: "Bob", participant_order: 2, buzzer_username: "quiz_buzzer_B", cumulative_score: 40, total_time_ms: 8000 },
    { rank: 2, participant_name: "Alice", participant_order: 1, buzzer_username: "quiz_buzzer_A", cumulative_score: 25, total_time_ms: 9000 }
];
const SHOWN_RANKING_MESSAGE = { type: "intermediate_ranking", ranking: SHOWN_RANKING };

async function theRankingIsShownWhile(status: GameStatus): Promise<void> {
    vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));
    vi.mocked(games.participantScores).mockReturnValue([
        { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-A"), score: 25, total_time_ms: 9000 }, { order: participantOrderOf(2), name: "Bob", buzzer_sub: buzzerSubOf("sub-B"), score: 40, total_time_ms: 8000 }
    ]);
    vi.mocked(games.savedResultOf).mockReturnValue({ answer: letter("A"), points_earned: 10 });
    vi.mocked(buzzerUsernames.usernameOf).mockImplementation(sub => Promise.resolve(`quiz_buzzer_${sub.slice(-1)}`));
    await pilot.intermediateRanking();
}

describe("US-019/CA-50 - DefaultGamePilot.replayOf(sub) replays the intermediate ranking shown to a buzzer that authenticates while the game is OPEN", () => {
    it.each(["sub-A", "sub-Z"])("should be the intermediate_ranking as it was sent, alone, for the buzzer %s, with a seat or not", async (sub) => {
        await theRankingIsShownWhile("OPEN");

        expect(pilot.replayOf(buzzerSubOf(sub))).toEqual([SHOWN_RANKING_MESSAGE]);
    });

    it("should be nothing when no ranking was shown", () => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "OPEN" }));

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([]);
    });

    it("should be the last ranking shown, which replaces the one before", async () => {
        await theRankingIsShownWhile("OPEN");
        vi.mocked(games.participantScores).mockReturnValue([{ order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-A"), score: 99, total_time_ms: 1000 }]);
        await pilot.intermediateRanking();

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([{ type: "intermediate_ranking", ranking: [
            { rank: 1, participant_name: "Alice", participant_order: 1, buzzer_username: "quiz_buzzer_A", cumulative_score: 99, total_time_ms: 1000 }
        ] }]);
    });

    it("should keep the ranking shown when a later request is refused", async () => {
        await theRankingIsShownWhile("OPEN");
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
        await pilot.intermediateRanking();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "OPEN" }));

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([SHOWN_RANKING_MESSAGE]);
    });
});

describe("US-019/CA-50 and CA-51 - DefaultGamePilot.replayOf(sub) replays the intermediate ranking shown once the game is QUESTION_CLOSED", () => {
    it("should be the question_result, then the intermediate_ranking, for a buzzer with a seat", async () => {
        await theRankingIsShownWhile("QUESTION_CLOSED");

        expect(pilot.replayOf(buzzerSubOf("sub-A")).map(message => message.type)).toEqual(["question_result", "intermediate_ranking"]);
        expect(pilot.replayOf(buzzerSubOf("sub-A"))[1]).toEqual(SHOWN_RANKING_MESSAGE);
    });

    it("should be the intermediate_ranking alone for a buzzer without a seat", async () => {
        await theRankingIsShownWhile("QUESTION_CLOSED");

        expect(pilot.replayOf(buzzerSubOf("sub-Z"))).toEqual([SHOWN_RANKING_MESSAGE]);
    });
});

describe("US-019/CA-51 - DefaultGamePilot.replayOf(sub) replays no ranking that is out of date", () => {
    it.each<[string, Partial<PilotedGame>]>([
        ["the game is in another status", { status: "QUESTION_CLOSED" }],
        ["the game moved to another question", { current_question_index: 3 }],
        ["another game replaced it", { id: OTHER_GAME_ID }]
    ])("should be nothing once %s", async (_case, change) => {
        await theRankingIsShownWhile("OPEN");
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "OPEN", ...change }));

        expect(pilot.replayOf(buzzerSubOf("sub-Z"))).not.toContainEqual(SHOWN_RANKING_MESSAGE);
    });

    it("should be nothing once the game is QUESTION_TITLE, whatever was announced", async () => {
        await theRankingIsShownWhile("OPEN");
        pilot.announceTitle();
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_TITLE" }));

        expect(pilot.replayOf(buzzerSubOf("sub-Z")).map(message => message.type)).toEqual(["question_title"]);
    });
});

describe("US-019/CA-36 and CA-37 - DefaultGamePilot.replayOf(sub) tells a buzzer that authenticates that the MCQ open has its answer", () => {
    beforeEach(() => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:04.000Z");
        vi.mocked(games.participantOfBuzzer).mockImplementation((_gameId, sub: string) => ({ "sub-A": { order: participantOrderOf(1), name: "Alice" }, "sub-B": { order: participantOrderOf(2), name: "Bob" } })[sub]);
        pilot.recordAnswer(buzzerSubOf("sub-A"), "B");
    });

    it("should end with answer_received, after the question, for the buzzer whose participant answered", () => {
        expect(pilot.replayOf(buzzerSubOf("sub-A")).map(message => message.type)).toEqual(["question_title", "question_choices", "answer_received"]);
        expect(pilot.replayOf(buzzerSubOf("sub-A"))[2]).toEqual({ type: "answer_received" });
    });
    it.each([["sub-B", "whose participant did not answer"], ["sub-Z", "that has no seat in the game"]])("should be the question alone for the buzzer %s, %s", (sub) => {
        expect(pilot.replayOf(buzzerSubOf(sub)).map(message => message.type)).toEqual(["question_title", "question_choices"]);
    });
});

const REPLAYED_SPEED_OPEN = { type: "question_open", question_index: 2, question_type: "SPEED", title: "Quel est le plus grand ocean du monde ?", started_at: "2026-11-29T10:00:00.000Z", time_limit: 15 };

describe("US-019/CA-31 and CA-33 - DefaultGamePilot.replayOf(sub) replays a SPEED question open to a buzzer that authenticates", () => {
    it("should be the question_open alone, with the date it was opened, the time limit and the seconds left rounded up, and no title", () => {
        aSpeedQuestionOpenAt();

        expect(pilot.replayOf(buzzerSubOf("sub-A"))).toEqual([{ ...REPLAYED_SPEED_OPEN, remaining_seconds: 11 }]);
    });
});

describe("US-019/CA-33, CA-36 and CA-53 - DefaultGamePilot.replayOf(sub) of a SPEED question put back in play after an invalidation, which is all that a buzzer that missed buzz_unlocked is replayed", () => {
    beforeEach(() => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:30.000Z"));
        pilot.invalidateAnswer();
        reopenedAt("10:00:32.000");
    });

    it("should end with buzz_invalidated, after the question_open, for the buzzer invalidated", () => {
        expect(pilot.replayOf(buzzerSubOf("sub-C"))).toEqual([{ ...REPLAYED_SPEED_OPEN, remaining_seconds: 9 }, { type: "buzz_invalidated" }]);
    });
    it.each(["sub-A", "sub-Z"])("should be the question_open alone, with the time left counted once, for the buzzer %s, which was not invalidated", (sub) => {
        expect(pilot.replayOf(buzzerSubOf(sub))).toEqual([{ ...REPLAYED_SPEED_OPEN, remaining_seconds: 9 }]);
    });
    it("should replay no buzz_unlocked: the question_open puts the buzzer back in play with the time left", () => {
        expect(pilot.replayOf(buzzerSubOf("sub-A")).map(message => message.type)).not.toContain("buzz_unlocked");
    });
});

const REPLAYED_LOCK_ON_CHARLIE = { type: "buzz_locked", buzzer_username: "user of sub-C", participant_order: 3, participant_name: "Charlie", remaining_seconds: 11 };

describe("US-019/CA-32, CA-33, CA-36 and CA-37 - DefaultGamePilot.replayOf(sub) of a SPEED question that a buzzer holds", () => {
    beforeEach(() => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        vi.mocked(clock.now).mockReturnValue(new Date("2026-11-29T10:00:20.000Z"));
    });

    it("should be the question_open with the time left when the buzzer buzzed, then buzz_accepted, for the buzzer that holds the question", () => {
        expect(pilot.replayOf(buzzerSubOf("sub-C"))).toEqual([{ ...REPLAYED_SPEED_OPEN, remaining_seconds: 11 }, { type: "buzz_accepted", remaining_seconds: 11 }]);
    });
    it.each([["sub-A", "a participant"], ["sub-Z", "no seat in the game"]])("should be the question_open, then buzz_locked with the username and the participant of the holder, for the buzzer %s, which has %s", (sub) => {
        expect(pilot.replayOf(buzzerSubOf(sub))).toEqual([{ ...REPLAYED_SPEED_OPEN, remaining_seconds: 11 }, REPLAYED_LOCK_ON_CHARLIE]);
    });
});

describe("US-019/CA-36 - DefaultGamePilot.replayOf(sub) of a SPEED question that a buzzer holds after another one was invalidated", () => {
    it("should be the question_open, buzz_invalidated, then buzz_locked, for the buzzer invalidated, and buzz_accepted alone for the holder", () => {
        connectSpeedPlayers("sub-A", "sub-B", "sub-C");
        charlieBuzzesAfterAliceWasInvalidated();

        expect(pilot.replayOf(buzzerSubOf("sub-A")).map(message => message.type)).toEqual(["question_open", "buzz_invalidated", "buzz_locked"]);
        expect(pilot.replayOf(buzzerSubOf("sub-A"))[2]).toEqual(REPLAYED_LOCK_ON_CHARLIE);
        expect(pilot.replayOf(buzzerSubOf("sub-C")).map(message => message.type)).toEqual(["question_open", "buzz_accepted"]);
    });
});

describe("US-019/CA-27 and CA-40 - DefaultGamePilot.replayOf(sub) is read in one step", () => {
    it("should read nothing that waits, and no username from the database, even to name the buzzer that holds the question", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");

        const replay = pilot.replayOf(buzzerSubOf("sub-A"));

        expect(replay).not.toBeInstanceOf(Promise);
        expect(replay).toContainEqual(REPLAYED_LOCK_ON_CHARLIE);
        expect(buzzerUsernames.usernameOf).not.toHaveBeenCalled();
    });
});

describe("US-014/CA-1, CA-3, CA-5 to CA-9 - DefaultGamePilot.intermediateRanking() ranks every participant from the scores saved", () => {
    const STANDINGS = [
        { order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-1"), score: 15, total_time_ms: 8000 },
        { order: participantOrderOf(2), name: "Bob", buzzer_sub: null, score: 30, total_time_ms: 11000 },
        { order: participantOrderOf(3), name: "Carl", buzzer_sub: buzzerSubOf("sub-3"), score: 15, total_time_ms: 8000 },
        { order: participantOrderOf(4), name: "Dana", buzzer_sub: buzzerSubOf("sub-4"), score: 15, total_time_ms: 6000 }
    ];

    beforeEach(() => {
        vi.mocked(buzzerUsernames.usernameOf).mockImplementation(sub => Promise.resolve(`quiz_buzzer_${sub.slice(-1)}`));
    });

    it.each<GameStatus>(["OPEN", "QUESTION_CLOSED"])("should rank every participant, with its order and the username of its buzzer, when the game is %s", async (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));
        vi.mocked(games.participantScores).mockReturnValue(STANDINGS);

        await expect(pilot.intermediateRanking()).resolves.toEqual({
            kind: "ranked", game_id: GAME_ID, game_status: status,
            ranking: [
                { rank: 1, participant_name: "Bob", participant_order: 2, buzzer_username: null, cumulative_score: 30, total_time_ms: 11000 },
                { rank: 2, participant_name: "Dana", participant_order: 4, buzzer_username: "quiz_buzzer_4", cumulative_score: 15, total_time_ms: 6000 },
                { rank: 3, participant_name: "Alice", participant_order: 1, buzzer_username: "quiz_buzzer_1", cumulative_score: 15, total_time_ms: 8000 },
                { rank: 3, participant_name: "Carl", participant_order: 3, buzzer_username: "quiz_buzzer_3", cumulative_score: 15, total_time_ms: 8000 }
            ]
        });
        expect(games.participantScores).toHaveBeenCalledExactlyOnceWith(GAME_ID);
    });

    it("should rank every participant at 0 points and 0 ms when no question was played", async () => {
        vi.mocked(games.participantScores).mockReturnValue([{ order: participantOrderOf(1), name: "Alice", buzzer_sub: buzzerSubOf("sub-1"), score: 0, total_time_ms: 0 }, { order: participantOrderOf(2), name: "Bob", buzzer_sub: null, score: 0, total_time_ms: 0 }]);

        const outcome = await pilot.intermediateRanking();

        expect(outcome).toMatchObject({ kind: "ranked", ranking: [
            { rank: 1, participant_name: "Alice", cumulative_score: 0, total_time_ms: 0 }, { rank: 1, participant_name: "Bob", cumulative_score: 0, total_time_ms: 0 }
        ] });
    });
});

describe("US-014/CA-2 and CA-4 - DefaultGamePilot.intermediateRanking() refuses a game that is not between two questions", () => {
    it.each<GameStatus>(["PENDING", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "COMPLETED", "IN_ERROR"])("should refuse the ranking of a game whose status is %s, read and write nothing", async (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        await expect(pilot.intermediateRanking()).resolves.toEqual({ kind: "invalid_state" });
        expect(games.participantScores).not.toHaveBeenCalled();
        expect(games.transition).not.toHaveBeenCalled();
    });

    it("should refuse the ranking when there is no active game", async () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        await expect(pilot.intermediateRanking()).resolves.toEqual({ kind: "invalid_state" });
        expect(games.participantScores).not.toHaveBeenCalled();
    });
});

describe("US-014/CA-13 - DefaultGamePilot.intermediateRanking() changes nothing of the game", () => {
    it("should write nothing", async () => {
        vi.mocked(games.participantScores).mockReturnValue([]);

        await pilot.intermediateRanking();

        expect(games.transition).not.toHaveBeenCalled();
        expect(games.moveToQuestion).not.toHaveBeenCalled();
        expect(games.closeQuestion).not.toHaveBeenCalled();
    });
});

const IMAGE_PATH = `/uploads/questions/${QUESTION_ID}-image.jpg`;
const AUDIO_PATH = `/uploads/questions/${QUESTION_ID}-audio.wav`;

describe("US-016/CA-41 and CA-42 - DefaultGamePilot.announceMedia(media) finds the media of the question to come", () => {
    it.each([
        ["image", IMAGE_PATH],
        ["sound", AUDIO_PATH]
    ] as const)("should find the %s of the question at the current index of the quiz of the game, with that index", (media, path) => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH, audio_path: AUDIO_PATH }));

        expect(pilot.announceMedia(media)).toEqual({ kind: "found", question_index: 2, path });
        expect(quizQuestions.questionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 2);
    });
});

describe("US-016/CA-44 - DefaultGamePilot.announceMedia(media) refuses a game that is not between two questions, before its title", () => {
    it.each<GameStatus>(["PENDING", "QUESTION_TITLE", "QUESTION_OPEN", "QUESTION_BUZZED", "QUESTION_CLOSED", "COMPLETED", "IN_ERROR"])("should refuse a game whose status is %s, read nothing and write nothing", (status) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expectRefusedWithoutReadOrWrite(() => pilot.announceMedia("image"));
    });

    it("should refuse when there is no active game, read nothing and write nothing", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);

        expectRefusedWithoutReadOrWrite(() => pilot.announceMedia("sound"));
    });
});

describe("US-016/CA-45 - DefaultGamePilot.announceMedia(media) has no question to come", () => {
    it("should say there is no more question when the quiz has none at the current index, and read no question", () => {
        vi.mocked(quizQuestions.hasQuestionAt).mockReturnValue(false);

        expect(pilot.announceMedia("image")).toEqual({ kind: "no_more_questions" });
        expect(quizQuestions.hasQuestionAt).toHaveBeenCalledExactlyOnceWith(QUIZ_ID, 2);
        expect(quizQuestions.questionAt).not.toHaveBeenCalled();
    });
});

describe("US-016/CA-47 - DefaultGamePilot.announceMedia(media) of a question that has not that media", () => {
    it.each([
        ["image", quizQuestion({ image_path: null, audio_path: AUDIO_PATH })],
        ["sound", quizQuestion({ image_path: IMAGE_PATH, audio_path: null })]
    ] as const)("should say the %s is not found when its path is null, whatever the other", (media, question) => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(question);

        expect(pilot.announceMedia(media)).toEqual({ kind: "media_not_found" });
    });
});

describe("US-016/CA-48 - DefaultGamePilot.announceMedia(media) names the first refusal of a message that cumulates them", () => {
    it.each([
        ["INVALID_STATE before NO_MORE_QUESTIONS", "QUESTION_CLOSED", false, { image_path: IMAGE_PATH }, { kind: "invalid_state" }],
        ["INVALID_STATE before MEDIA_NOT_FOUND", "QUESTION_CLOSED", true, { image_path: null }, { kind: "invalid_state" }],
        ["INVALID_STATE before NO_MORE_QUESTIONS and MEDIA_NOT_FOUND", "PENDING", false, { image_path: null }, { kind: "invalid_state" }],
        ["NO_MORE_QUESTIONS before MEDIA_NOT_FOUND", "OPEN", false, { image_path: null }, { kind: "no_more_questions" }]
    ] as const)("should answer %s", (_case, status, hasQuestion, paths, refusal) => {
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));
        vi.mocked(quizQuestions.hasQuestionAt).mockReturnValue(hasQuestion);
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion(paths));

        expect(pilot.announceMedia("image")).toEqual(refusal);
    });
});

describe("US-019/CA-41 - DefaultGamePilot.mediaToReplay() is the media announced for the question to come", () => {
    it.each([
        ["image", IMAGE_PATH],
        ["sound", AUDIO_PATH]
    ] as const)("should be the %s announced, with the index of the question to come and the path of its file", (media, path) => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH, audio_path: AUDIO_PATH }));
        pilot.announceMedia(media);

        expect(pilot.mediaToReplay()).toEqual({ question_index: 2, media, path });
    });
});

describe("US-019/CA-43 - DefaultGamePilot.mediaToReplay() reads the media of the question to come again", () => {
    it("should be the path of the file stored now when the file was replaced since the announcement", () => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH }));
        pilot.announceMedia("image");
        const replaced = `/uploads/questions/${QUESTION_ID}-image.png`;
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: replaced }));

        expect(pilot.mediaToReplay()).toEqual({ question_index: 2, media: "image", path: replaced });
    });
});

describe("US-019/CA-42 - DefaultGamePilot.mediaToReplay() is the last media announced and accepted", () => {
    beforeEach(() => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH, audio_path: AUDIO_PATH }));
    });

    it.each([
        [["image", "sound"], { media: "sound", path: AUDIO_PATH }],
        [["sound", "image"], { media: "image", path: IMAGE_PATH }],
        [["image", "image", "image"], { media: "image", path: IMAGE_PATH }]
    ] as const)("should be the last of %j, alone", (announced, last) => {
        announced.forEach(media => pilot.announceMedia(media));

        expect(pilot.mediaToReplay()).toEqual({ question_index: 2, ...last });
    });

    it("should be the image accepted when the sound announced after it is refused, the question having no sound", () => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH, audio_path: null }));
        pilot.announceMedia("image");

        expect(pilot.announceMedia("sound")).toEqual({ kind: "media_not_found" });
        expect(pilot.mediaToReplay()).toEqual({ question_index: 2, media: "image", path: IMAGE_PATH });
    });
});

describe("US-019/CA-43 and CA-44 - DefaultGamePilot.mediaToReplay() is nothing without a media of the question to come to replay", () => {
    it("should be nothing when no media was announced, whatever the media of the question to come", () => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH, audio_path: AUDIO_PATH }));

        expect(pilot.mediaToReplay()).toBeUndefined();
    });

    it.each([
        ["the image announced was deleted, even with a sound left", "image", { image_path: null, audio_path: AUDIO_PATH }],
        ["the sound announced was deleted, even with an image left", "sound", { image_path: IMAGE_PATH, audio_path: null }]
    ] as const)("should be nothing when %s", (_case, media, paths) => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH, audio_path: AUDIO_PATH }));
        pilot.announceMedia(media);
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion(paths));

        expect(pilot.mediaToReplay()).toBeUndefined();
    });

    it("should be nothing when the quiz has no question left at the current index", () => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH }));
        pilot.announceMedia("image");
        vi.mocked(quizQuestions.hasQuestionAt).mockReturnValue(false);

        expect(pilot.mediaToReplay()).toBeUndefined();
    });
});

describe("US-019/CA-44 - DefaultGamePilot.mediaToReplay() is for the question to come of the game it was announced in only", () => {
    it.each([
        ["the game is OPEN on the next question, which has the same media", activeGame({ current_question_index: 3 })],
        ["another game is OPEN on the same question index", activeGame({ id: OTHER_GAME_ID })]
    ])("should be nothing when %s", (_case, game) => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH }));
        pilot.announceMedia("image");
        vi.mocked(games.getActive).mockReturnValue(game);

        expect(pilot.mediaToReplay()).toBeUndefined();
    });
});

describe("US-019/CA-45 - DefaultGamePilot.mediaToReplay() is nothing once the game is no more between two questions", () => {
    it.each<[GameStatus | "no game"]>([["QUESTION_TITLE"], ["QUESTION_OPEN"], ["QUESTION_BUZZED"], ["QUESTION_CLOSED"], ["COMPLETED"], ["no game"]])("should be nothing when the game is %s, on the question the media was announced for", (status) => {
        vi.mocked(quizQuestions.questionAt).mockReturnValue(quizQuestion({ image_path: IMAGE_PATH }));
        pilot.announceMedia("image");
        vi.mocked(games.getActive).mockReturnValue(status === "no game" ? undefined : activeGame({ status }));

        expect(pilot.mediaToReplay()).toBeUndefined();
    });
});

function clockSays(time: string): void {
    vi.mocked(clock.now).mockReturnValue(new Date(`2026-11-29T${time}Z`));
}

describe("US-011/CA-11 - DefaultGamePilot.secondsLeft(open) gives the seconds left on the timer of the MCQ open now, rounded up (decision #152)", () => {
    it.each([
        ["10:00:05.000", 25],
        ["10:00:05.200", 25],
        ["10:00:10.000", 20],
        ["10:00:29.999", 1]
    ])("should give, at %s, the %i seconds left of the 30 of the MCQ revealed at 10:00:00", (time, seconds) => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", `2026-11-29T${time}Z`);

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBe(seconds);
    });
    it("should give nothing when no time is left: no tick is sent at 0, timer_end says the timer is over", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:30.000Z");

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBeUndefined();
    });
    it("should give nothing once the timer of the question is over", () => {
        openQuestionAnsweredAt("2026-11-29T10:00:00.000Z", "2026-11-29T10:00:05.000Z");
        pilot.expireQuestion(OPEN_QUESTION);

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBeUndefined();
    });
});

describe("US-012/CA-9, CA-12 and CA-13 - DefaultGamePilot.secondsLeft(open) gives the seconds left on the timer of the SPEED question open now", () => {
    it("should give the seconds left of the 15 of the SPEED question opened at 10:00:00", () => {
        aSpeedQuestionOpenAt(new Date("2026-11-29T10:00:05.000Z"));

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBe(10);
    });
    it("should give nothing while a buzzer holds the question: its timer is suspended", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBeUndefined();
    });
    it("should give the time that was left at the buzz, running again from the invalidation", () => {
        connectSpeedPlayers("sub-A", "sub-C");
        aBuzzAt("sub-C", "10:00:04.100");
        clockSays("10:00:30.000");
        pilot.invalidateAnswer();
        reopenedAt("10:00:38.000");

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBe(3);
    });
    it("should give nothing when no time is left", () => {
        aSpeedQuestionOpenAt(new Date("2026-11-29T10:00:15.000Z"));

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBeUndefined();
    });
});

describe("US-011/CA-11 and US-012/CA-9 - DefaultGamePilot.secondsLeft(open) gives nothing for a timer that is not the one of the question open now", () => {
    it.each([
        ["the game deleted, whose game is gone", { game_id: OTHER_GAME_ID, question_index: 2 }],
        ["another question of the game", { game_id: GAME_ID, question_index: 1 }]
    ])("should give nothing for the ticks of %s", (_label, open) => {
        aSpeedQuestionOpenAt(new Date("2026-11-29T10:00:05.000Z"));

        expect(pilot.secondsLeft(open)).toBeUndefined();
    });
    it.each<GameStatus>(["OPEN", "QUESTION_TITLE", "QUESTION_CLOSED", "COMPLETED"])("should give nothing when the game is %s", (status) => {
        aSpeedQuestionOpenAt(new Date("2026-11-29T10:00:05.000Z"));
        vi.mocked(games.getActive).mockReturnValue(activeGame({ status }));

        expect(pilot.secondsLeft(OPEN_QUESTION)).toBeUndefined();
    });
    it("should give nothing without any active game, or when no question was opened", () => {
        vi.mocked(games.getActive).mockReturnValue(undefined);
        expect(pilot.secondsLeft(OPEN_QUESTION)).toBeUndefined();

        vi.mocked(games.getActive).mockReturnValue(activeGame({ status: "QUESTION_OPEN" }));
        expect(pilot.secondsLeft(OPEN_QUESTION)).toBeUndefined();
    });
});
