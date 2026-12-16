import { beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../common/clock.interface";
import { Transaction } from "../common/transaction.interface";
import { NotFoundError } from "../common/not-found-error";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { UuidFormatValidator } from "../infrastructure/uuid-format-validator";
import { DefaultQuizService } from "./default-quiz-service";
import { QuizRepository } from "./quiz-repository.interface";
import { QuestionExistenceChecker } from "./question-existence-checker.interface";
import { QuizGames } from "./quiz-games.interface";
import { ValidationError } from "./validation-error";
import { InvalidUuidError } from "./invalid-uuid-error";
import { QuestionNotFoundError } from "./question-not-found-error";
import { QuizAlreadyExistsError } from "./quiz-already-exists-error";
import { QuizInUseError } from "./quiz-in-use-error";
import { QuizListItem } from "./quiz-list-item.interface";
import { Quiz } from "./quiz.interface";
import { quizIdOf } from "./quiz-id";
import { questionIdOf } from "../questions/question-id";

const QUIZ_ID = quizIdOf("019d6cdd-30db-7437-ac57-5826c0695222");
const QUESTION_IDS = Array.from({ length: 10 }, (_, index) => questionIdOf(`019d6c17-1c08-7161-9358-fe4a116fb3${String(index).padStart(2, "0")}`));

let clock: Clock;
let uuidGenerator: UuidGenerator;
let quizRepository: QuizRepository;
let questionExistenceChecker: QuestionExistenceChecker;
let quizGames: QuizGames;
let transaction: Transaction;
let service: DefaultQuizService;
// What the repositories and the transaction were asked, in order.
let calls: string[];

beforeEach(() => {
    clock = { now: vi.fn().mockReturnValue(new Date("2026-11-28T10:00:00Z")) };
    uuidGenerator = { generate: vi.fn().mockReturnValue(QUIZ_ID) };
    quizRepository = { insert: vi.fn(), update: vi.fn(), delete: vi.fn(), isNameTaken: vi.fn().mockReturnValue(false), getById: vi.fn(), getAll: vi.fn(), containsQuestion: vi.fn(), count: vi.fn() };
    questionExistenceChecker = { exists: vi.fn().mockReturnValue(true) };
    calls = [];
    vi.mocked(quizRepository.delete).mockImplementation(() => { calls.push("delete the quiz"); });
    quizGames = { hasActiveGameOf: vi.fn().mockReturnValue(false), deleteFinishedOf: vi.fn(() => { calls.push("delete the finished games"); }) };
    transaction = { run: <T>(work: () => T): T => { calls.push("begin"); const answer = work(); calls.push("commit"); return answer; } };
    service = new DefaultQuizService(clock, uuidGenerator, quizRepository, questionExistenceChecker, new UuidFormatValidator(), quizGames, transaction);
});

describe("US-008/CA-1, CA-9, CA-10 and CA-11 - DefaultQuizService.createQuiz(input)", () => {
    it("should return the created quiz with a generated id, the number of questions, the current date as creation date and no last update", () => {
        const created = service.createQuiz({ name: "Culture générale", question_ids: QUESTION_IDS });

        expect(created).toEqual({
            id: QUIZ_ID,
            name: "Culture générale",
            question_count: 10,
            created_at: "2026-11-28T10:00:00.000Z",
            last_updated_at: null
        });
    });
    it("should hand the quiz and its questions, in the order given, to the repository", () => {
        const reversed = [...QUESTION_IDS].reverse();

        service.createQuiz({ name: "Culture générale", question_ids: reversed });

        expect(quizRepository.insert).toHaveBeenCalledExactlyOnceWith({
            id: QUIZ_ID,
            name: "Culture générale",
            question_ids: reversed,
            created_at: "2026-11-28T10:00:00.000Z",
            last_updated_at: null
        });
    });
});

describe("US-008/CA-2 - DefaultQuizService.createQuiz(input) normalizes the name", () => {
    it("should trim the name and collapse its repeated blanks, in the returned quiz and in the stored one", () => {
        const created = service.createQuiz({ name: "  Mon   quiz  ", question_ids: QUESTION_IDS });

        expect(created.name).toBe("Mon quiz");
        expect(quizRepository.insert).toHaveBeenCalledWith(expect.objectContaining({ name: "Mon quiz" }));
    });
});

describe("US-008/CA-3 - DefaultQuizService.createQuiz(input) judges the form of the name", () => {
    const NAME_RULES = "Quiz name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.";

    it.each([
        ["an empty name", ""],
        ["a name of blanks only", "   "],
        ["a name of 2 characters", "Ab"],
        ["a name of 41 characters", "A" + "b".repeat(40)],
        ["a name that starts with a lowercase letter", "culture générale"],
        ["a name that starts with a digit", "1 Culture"],
        ["a name that ends with a hyphen", "Culture-"],
        ["a name that ends with an apostrophe", "Culture'"],
        ["a name with a character out of the alphabet", "Culture@générale"]
    ])("should refuse %s, with the rules of the name, and store nothing", (_label, name) => {
        const create = () => service.createQuiz({ name, question_ids: QUESTION_IDS });

        expect(create).toThrow(ValidationError);
        expect(create).toThrow(NAME_RULES);
        expect(quizRepository.insert).not.toHaveBeenCalled();
    });

    it.each([
        ["a name of 3 characters", "Abc"],
        ["a name of 40 characters", "A" + "b".repeat(39)],
        ["a name that starts with an accented uppercase letter", "École"],
        ["a name with spaces, apostrophes, hyphens and digits inside", "Quiz d'été-2 saison"],
        ["a name that ends with a digit", "Saison 1"]
    ])("should accept %s", (_label, name) => {
        expect(service.createQuiz({ name, question_ids: QUESTION_IDS }).name).toBe(name);
    });
});

describe("US-008/CA-5 - DefaultQuizService.createQuiz(input) requires at least 10 questions", () => {
    it.each([
        ["no question", 0],
        ["9 questions", 9]
    ])("should refuse %s and store nothing", (_label, count) => {
        const create = () => service.createQuiz({ name: "Culture générale", question_ids: QUESTION_IDS.slice(0, count) });

        expect(create).toThrow(ValidationError);
        expect(create).toThrow("Quiz question_ids must contain at least 10 entries.");
        expect(quizRepository.insert).not.toHaveBeenCalled();
    });
    it("should accept more than 10 questions", () => {
        const eleven = [...QUESTION_IDS, "019d6c17-1c08-7161-9358-fe4a116fb310"];

        expect(service.createQuiz({ name: "Culture générale", question_ids: eleven }).question_count).toBe(11);
    });
});

describe("US-008/CA-6 - DefaultQuizService.createQuiz(input) refuses a question twice", () => {
    it("should refuse a list where a question appears twice and store nothing", () => {
        const withDuplicate = [...QUESTION_IDS.slice(0, 9), ...QUESTION_IDS.slice(0, 1)];
        const create = () => service.createQuiz({ name: "Culture générale", question_ids: withDuplicate });

        expect(create).toThrow(ValidationError);
        expect(create).toThrow("Quiz question_ids must not contain duplicates.");
        expect(quizRepository.insert).not.toHaveBeenCalled();
    });
});

describe("US-008/CA-7 - DefaultQuizService.createQuiz(input) requires every question id to be a well formed UUID", () => {
    it.each([
        ["a string that is not a UUID", "pas-un-uuid"],
        ["a number", 42],
        ["null", null],
        ["an array that holds a well formed UUID", ["019d6c17-1c08-7161-9358-fe4a116fb3ff"]]
    ])("should refuse %s among the ids, look no question up and store nothing", (_label, malformed) => {
        const questionIds = [...QUESTION_IDS.slice(0, 9), malformed as string];

        expect(() => service.createQuiz({ name: "Culture générale", question_ids: questionIds })).toThrow(InvalidUuidError);
        expect(questionExistenceChecker.exists).not.toHaveBeenCalled();
        expect(quizRepository.insert).not.toHaveBeenCalled();
    });
    it("should judge the form of an id and not its version", () => {
        const notVersion7 = "018e4f5a-0000-0000-0000-000000000000";

        expect(service.createQuiz({ name: "Culture générale", question_ids: [...QUESTION_IDS.slice(0, 9), notVersion7] }).question_count).toBe(10);
    });
});

describe("US-008/CA-8 - DefaultQuizService.createQuiz(input) requires every question to exist", () => {
    it("should name the first unknown question of the list, in the order given, and store nothing", () => {
        const unknown = [QUESTION_IDS[6], QUESTION_IDS[3]];
        vi.mocked(questionExistenceChecker.exists).mockImplementation(id => !unknown.includes(id));

        const create = () => service.createQuiz({ name: "Culture générale", question_ids: QUESTION_IDS });

        expect(create).toThrow(QuestionNotFoundError);
        expect(create).toThrow(expect.objectContaining({ questionId: QUESTION_IDS[3] }));
        expect(quizRepository.insert).not.toHaveBeenCalled();
    });
    it("should look every question of the quiz up", () => {
        service.createQuiz({ name: "Culture générale", question_ids: QUESTION_IDS });

        expect(vi.mocked(questionExistenceChecker.exists).mock.calls.map(([id]) => id)).toEqual(QUESTION_IDS);
    });
});

describe("US-008/CA-4 - DefaultQuizService.createQuiz(input) refuses a name already taken", () => {
    it("should refuse the name when the repository says it is taken, asking about the normalized name, and store nothing", () => {
        vi.mocked(quizRepository.isNameTaken).mockImplementation(name => name === "Culture générale");

        expect(() => service.createQuiz({ name: "  Culture   générale ", question_ids: QUESTION_IDS })).toThrow(QuizAlreadyExistsError);
        expect(quizRepository.insert).not.toHaveBeenCalled();
        expect(quizRepository.isNameTaken).toHaveBeenCalledExactlyOnceWith("Culture générale", QUIZ_ID);
    });
});

describe("US-008/CA-15 - DefaultQuizService.getAll(page, limit, name)", () => {
    const ITEM: QuizListItem = {
        id: QUIZ_ID, name: "Culture générale", created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null,
        question_summary: { total: 10, by_level: { "1": { MCQ: 0, SPEED: 10 } } }
    };

    it("should return the quizzes of the page with the page, the limit, the total of quizzes and the number of pages", () => {
        vi.mocked(quizRepository.getAll).mockReturnValue([ITEM]);
        vi.mocked(quizRepository.count).mockReturnValue(41);

        expect(service.getAll(2, 20, "cul")).toEqual({ data: [ITEM], page: 2, limit: 20, total: 41, total_pages: 3 });
    });
    it("should ask the repository for the page and the name, and count the quizzes of that name", () => {
        service.getAll(2, 20, "cul");

        expect(quizRepository.getAll).toHaveBeenCalledExactlyOnceWith(2, 20, "cul");
        expect(quizRepository.count).toHaveBeenCalledExactlyOnceWith("cul");
    });
});

describe("US-008/CA-24 to CA-26 - DefaultQuizService.getQuizById(id)", () => {
    it("should refuse an id that is not the id of a quiz with a not found error", () => {
        vi.mocked(quizRepository.getById).mockReturnValue(undefined);

        expect(() => service.getQuizById(QUIZ_ID)).toThrow(NotFoundError);
    });
    it.each(["pas-un-uuid", "", "019d6cdd-30db-7437-ac57-5826c069522"])("should refuse the id %j, which is not well formed, without looking it up", (id) => {
        expect(() => service.getQuizById(id)).toThrow(InvalidUuidError);
        expect(quizRepository.getById).not.toHaveBeenCalled();
    });
    it("should return the quiz the repository holds under the id, with its questions in order", () => {
        const quiz = { id: QUIZ_ID, name: "Culture générale", question_ids: [...QUESTION_IDS].reverse(), created_at: "2026-11-28T10:00:00.000Z", last_updated_at: null };
        vi.mocked(quizRepository.getById).mockReturnValue(quiz);

        expect(service.getQuizById(QUIZ_ID)).toEqual(quiz);
        expect(quizRepository.getById).toHaveBeenCalledExactlyOnceWith(QUIZ_ID);
    });
});

const STORED: Quiz = { id: QUIZ_ID, name: "Culture générale", question_ids: QUESTION_IDS, created_at: "2026-11-27T08:00:00.000Z", last_updated_at: null };

describe("US-008/CA-27, CA-30 and CA-11 - DefaultQuizService.updateQuiz(id, input)", () => {
    beforeEach(() => {
        vi.mocked(quizRepository.getById).mockReturnValue(STORED);
    });

    it("should return the quiz in the format of the creation, with the new name, the number of questions, the stored creation date and the current date as last update", () => {
        const updated = service.updateQuiz(QUIZ_ID, { name: "Culture générale révisée", question_ids: QUESTION_IDS });

        expect(updated).toEqual({
            id: QUIZ_ID,
            name: "Culture générale révisée",
            question_count: 10,
            created_at: "2026-11-27T08:00:00.000Z",
            last_updated_at: "2026-11-28T10:00:00.000Z"
        });
    });
    it("should hand the quiz, with the questions in the order given, to the repository", () => {
        const reversed = [...QUESTION_IDS].reverse();

        service.updateQuiz(QUIZ_ID, { name: "Culture générale", question_ids: reversed });

        expect(quizRepository.update).toHaveBeenCalledExactlyOnceWith({
            id: QUIZ_ID,
            name: "Culture générale",
            question_ids: reversed,
            created_at: "2026-11-27T08:00:00.000Z",
            last_updated_at: "2026-11-28T10:00:00.000Z"
        });
    });
    it("should normalize the name, in the returned quiz and in the stored one", () => {
        const updated = service.updateQuiz(QUIZ_ID, { name: "  Mon   quiz  ", question_ids: QUESTION_IDS });

        expect(updated.name).toBe("Mon quiz");
        expect(quizRepository.update).toHaveBeenCalledWith(expect.objectContaining({ name: "Mon quiz" }));
    });
});

describe("US-008/CA-29 - DefaultQuizService.updateQuiz(id, input) applies the rules of the creation before it looks the quiz up", () => {
    const NAME_RULES = "Quiz name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.";
    const NINE = QUESTION_IDS.slice(0, 9);
    const WITH_DUPLICATE = [...QUESTION_IDS.slice(0, 9), ...QUESTION_IDS.slice(0, 1)];
    const WITH_MALFORMED = [...QUESTION_IDS.slice(0, 9), "pas-un-uuid"];

    function update(name: string, questionIds: string[]) {
        return () => service.updateQuiz(QUIZ_ID, { name, question_ids: questionIds });
    }

    it.each([
        ["a name of the wrong form", update("culture", QUESTION_IDS), ValidationError, NAME_RULES],
        ["fewer than 10 questions", update("Culture générale", NINE), ValidationError, "Quiz question_ids must contain at least 10 entries."],
        ["a question twice", update("Culture générale", WITH_DUPLICATE), ValidationError, "Quiz question_ids must not contain duplicates."],
        ["an id that is not well formed", update("Culture générale", WITH_MALFORMED), InvalidUuidError, undefined]
    ])("should refuse %s, without looking the quiz or the questions up and without writing", (_label, attempt, error, message) => {
        expect(attempt).toThrow(error);
        if (message !== undefined) {
            expect(attempt).toThrow(message);
        }
        expect(quizRepository.getById).not.toHaveBeenCalled();
        expect(questionExistenceChecker.exists).not.toHaveBeenCalled();
        expect(quizRepository.update).not.toHaveBeenCalled();
    });
    it.each([
        ["the form of the name before the number of questions", update("culture", NINE), NAME_RULES],
        ["the number of questions before the duplicates", update("Culture générale", [...NINE.slice(0, 8), ...NINE.slice(0, 1)]), "Quiz question_ids must contain at least 10 entries."],
        ["the duplicates before the form of the ids", update("Culture générale", [...WITH_MALFORMED.slice(0, 8), "pas-un-uuid", "pas-un-uuid"]), "Quiz question_ids must not contain duplicates."]
    ])("should judge %s", (_label, attempt, message) => {
        expect(attempt).toThrow(message);
    });
});

describe("US-008/CA-29 - DefaultQuizService.updateQuiz(id, input) requires every question to exist", () => {
    beforeEach(() => {
        vi.mocked(quizRepository.getById).mockReturnValue(STORED);
    });

    it("should name the first unknown question of the list, in the order given, and write nothing", () => {
        const unknown = [QUESTION_IDS[6], QUESTION_IDS[3]];
        vi.mocked(questionExistenceChecker.exists).mockImplementation(id => !unknown.includes(id));

        const update = () => service.updateQuiz(QUIZ_ID, { name: "Culture générale", question_ids: QUESTION_IDS });

        expect(update).toThrow(QuestionNotFoundError);
        expect(update).toThrow(expect.objectContaining({ questionId: QUESTION_IDS[3] }));
        expect(quizRepository.update).not.toHaveBeenCalled();
    });
    it("should look every question of the new list up, and not those of the stored quiz", () => {
        const reversed = [...QUESTION_IDS].reverse();

        service.updateQuiz(QUIZ_ID, { name: "Culture générale", question_ids: reversed });

        expect(vi.mocked(questionExistenceChecker.exists).mock.calls.map(([questionId]) => questionId)).toEqual(reversed);
    });
});

describe("US-008/CA-33 - DefaultQuizService.updateQuiz(id, input) refuses an id that is not the id of a quiz", () => {
    it("should refuse it with a not found error, before looking any question up, and write nothing", () => {
        vi.mocked(quizRepository.getById).mockReturnValue(undefined);
        vi.mocked(questionExistenceChecker.exists).mockReturnValue(false);

        const update = () => service.updateQuiz(QUIZ_ID, { name: "Culture générale", question_ids: QUESTION_IDS });

        expect(update).toThrow(NotFoundError);
        expect(quizRepository.getById).toHaveBeenCalledExactlyOnceWith(QUIZ_ID);
        expect(questionExistenceChecker.exists).not.toHaveBeenCalled();
        expect(quizRepository.update).not.toHaveBeenCalled();
    });
});

describe("US-008/CA-31 - DefaultQuizService.updateQuiz(id, input) leaves a quiz that the request repeats as it is", () => {
    const UPDATED_BEFORE: Quiz = { ...STORED, last_updated_at: "2026-11-27T09:00:00.000Z" };
    const UNCHANGED = { id: QUIZ_ID, name: "Culture générale", question_count: 10, created_at: "2026-11-27T08:00:00.000Z", last_updated_at: "2026-11-27T09:00:00.000Z" };

    beforeEach(() => {
        vi.mocked(quizRepository.getById).mockReturnValue(UPDATED_BEFORE);
    });

    it.each([
        ["the same name and the same questions", "Culture générale"],
        ["the same name once normalized and the same questions", "  Culture   générale "]
    ])("should return the stored quiz in the format of the creation, with its last update date, and write nothing, for %s", (_label, name) => {
        const updated = service.updateQuiz(QUIZ_ID, { name, question_ids: [...QUESTION_IDS] });

        expect(updated).toEqual(UNCHANGED);
        expect(quizRepository.update).not.toHaveBeenCalled();
    });
});

describe("US-008/CA-31 - DefaultQuizService.updateQuiz(id, input) writes whatever differs from the stored quiz", () => {
    const EXTRA_ID = "019d6c17-1c08-7161-9358-fe4a116fb310";
    const SWAPPED = [...QUESTION_IDS.slice(1, 2), ...QUESTION_IDS.slice(0, 1), ...QUESTION_IDS.slice(2)];

    beforeEach(() => {
        vi.mocked(quizRepository.getById).mockReturnValue(STORED);
    });

    it.each([
        ["the name in another case, which is a change and not a clash of the quiz with itself", "CULTURE générale", QUESTION_IDS],
        ["the same name and the same questions in another order", "Culture générale", SWAPPED],
        ["the same name and a question replaced", "Culture générale", [...QUESTION_IDS.slice(0, 9), EXTRA_ID]],
        ["the same name and a question added at the end", "Culture générale", [...QUESTION_IDS, EXTRA_ID]],
        ["a new name and the same questions", "Culture générale révisée", QUESTION_IDS]
    ])("should write %s, with the current date as last update", (_label, name, questionIds) => {
        const updated = service.updateQuiz(QUIZ_ID, { name, question_ids: questionIds });

        expect(quizRepository.update).toHaveBeenCalledExactlyOnceWith({ ...STORED, name, question_ids: questionIds, last_updated_at: "2026-11-28T10:00:00.000Z" });
        expect(updated).toEqual({ id: QUIZ_ID, name, question_count: questionIds.length, created_at: "2026-11-27T08:00:00.000Z", last_updated_at: "2026-11-28T10:00:00.000Z" });
    });
});

describe("US-008/CA-4 and CA-29 - DefaultQuizService.updateQuiz(id, input) refuses a name that another quiz holds", () => {
    beforeEach(() => {
        vi.mocked(quizRepository.getById).mockReturnValue(STORED);
        vi.mocked(quizRepository.isNameTaken).mockReturnValue(true);
    });

    it("should refuse the name, asking the repository about the normalized name and the quiz itself, and write nothing", () => {
        const update = () => service.updateQuiz(QUIZ_ID, { name: "  Culture   révisée ", question_ids: QUESTION_IDS });

        expect(update).toThrow(QuizAlreadyExistsError);
        expect(quizRepository.isNameTaken).toHaveBeenCalledExactlyOnceWith("Culture révisée", QUIZ_ID);
        expect(quizRepository.update).not.toHaveBeenCalled();
    });
    it("should judge the questions before the name", () => {
        vi.mocked(questionExistenceChecker.exists).mockReturnValue(false);

        expect(() => service.updateQuiz(QUIZ_ID, { name: "Culture révisée", question_ids: QUESTION_IDS })).toThrow(QuestionNotFoundError);
        expect(quizRepository.isNameTaken).not.toHaveBeenCalled();
    });
    it("should not ask about the name of a request that repeats the stored quiz", () => {
        const updated = service.updateQuiz(QUIZ_ID, { name: "Culture générale", question_ids: QUESTION_IDS });

        expect(updated.id).toBe(QUIZ_ID);
        expect(quizRepository.isNameTaken).not.toHaveBeenCalled();
    });
});

describe("US-008/CA-36, CA-37 and CA-39 - DefaultQuizService.deleteQuiz(id) removes the finished games of the quiz, then the quiz, in one transaction", () => {
    beforeEach(() => {
        vi.mocked(quizRepository.getById).mockReturnValue({ id: QUIZ_ID, name: "Culture générale", question_ids: QUESTION_IDS, created_at: "2026-11-27T08:00:00.000Z", last_updated_at: null });
    });

    it("should delete the finished games of the quiz, then the quiz, between the beginning and the end of a transaction, and answer nothing", () => {
        const answer = service.deleteQuiz(QUIZ_ID);

        expect(answer).toBeUndefined();
        expect(quizGames.deleteFinishedOf).toHaveBeenCalledExactlyOnceWith(QUIZ_ID);
        expect(quizRepository.delete).toHaveBeenCalledExactlyOnceWith(QUIZ_ID);
        expect(calls).toEqual(["begin", "delete the finished games", "delete the quiz", "commit"]);
    });
});

describe("US-008/CA-40 and CA-41 - DefaultQuizService.deleteQuiz(id) judges the id before it deletes anything", () => {
    it.each(["not-a-uuid", "", QUIZ_ID.toUpperCase().slice(0, -1)])("should refuse the malformed id %j and touch nothing", (id) => {
        expect(() => service.deleteQuiz(id)).toThrow(InvalidUuidError);
        expect(calls).toEqual([]);
    });
    it("should refuse a quiz that is not stored and touch nothing", () => {
        vi.mocked(quizRepository.getById).mockReturnValue(undefined);

        expect(() => service.deleteQuiz(QUIZ_ID)).toThrow(NotFoundError);
        expect(calls).toEqual([]);
    });
});

describe("US-008/CA-38 and US-010/CA-52 - DefaultQuizService.deleteQuiz(id) refuses a quiz that the active game carries", () => {
    beforeEach(() => {
        vi.mocked(quizRepository.getById).mockReturnValue({ id: QUIZ_ID, name: "Culture générale", question_ids: QUESTION_IDS, created_at: "2026-11-27T08:00:00.000Z", last_updated_at: null });
        vi.mocked(quizGames.hasActiveGameOf).mockImplementation(quizId => { calls.push(`ask for the active game of ${quizId}`); return true; });
    });

    it("should refuse the quiz, asking inside the transaction whether the active game carries it, and delete nothing", () => {
        expect(() => service.deleteQuiz(QUIZ_ID)).toThrow(QuizInUseError);

        expect(calls).toEqual(["begin", `ask for the active game of ${QUIZ_ID}`]);
    });
    it("should delete the quiz and its finished games, asking first, when the active game carries another quiz", () => {
        vi.mocked(quizGames.hasActiveGameOf).mockImplementation(quizId => { calls.push(`ask for the active game of ${quizId}`); return false; });

        service.deleteQuiz(QUIZ_ID);

        expect(calls).toEqual(["begin", `ask for the active game of ${QUIZ_ID}`, "delete the finished games", "delete the quiz", "commit"]);
    });
    it("should judge the id and the existence of the quiz before the active game", () => {
        vi.mocked(quizRepository.getById).mockReturnValue(undefined);

        expect(() => service.deleteQuiz(QUIZ_ID)).toThrow(NotFoundError);
        expect(quizGames.hasActiveGameOf).not.toHaveBeenCalled();
    });
});
