import { QuestionFilter } from "./question-filter.interface";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Question } from "./question.interface";
import { McqQuestion } from "./mcq-question.interface";
import { Theme } from "../themes/theme.interface";
import { SqliteThemeRepository } from "../themes/sqlite-theme-repository";
import { SqliteQuestionRepository } from "./sqlite-question-repository";
import SqliteDatabase, { Database } from "better-sqlite3";
import { questionIdOf } from "./question-id";

let repository: SqliteQuestionRepository;
let speedQuestion: Question;
let database: Database;

beforeEach(() => {
    database = new SqliteDatabase(":memory:");
    const parentTheme: Theme = { id: "019d6c17-1c08-7161-9358-fe4a116fa000", name: "Theme parent", created_at: new Date().toISOString(), last_updated_at: null };
    const themeRepository = new SqliteThemeRepository(database);
    themeRepository.insert(parentTheme);
    repository = new SqliteQuestionRepository(database);
    speedQuestion = {
        id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa388"),
        type: "SPEED",
        theme_id: "019d6c17-1c08-7161-9358-fe4a116fa000",
        title: "Quelle est la capitale de la France",
        correct_answer: "Paris",
        level: 3,
        time_limit: 30,
        points: 10,
        image_path: null,
        audio_path: null,
        created_at: new Date().toISOString(),
        last_updated_at: null
    };
});
afterEach(() => {
    database.close();
});

describe("US-005 - SqliteQuestionRepository persists and retrieves a SPEED question by title", () => {
    it("should return the inserted SPEED question when searched by its title", () => {
        // Arrange
        repository.insert(speedQuestion);
        // Act
        const found = repository.getByTitle(speedQuestion.title);
        // Assert
        expect(found).toMatchObject(speedQuestion);
    });
});

describe("US-005/CA-5 - A question is found by its title whatever the case of its accented letters", () => {
    it.each([
        ["uppercase", "Où se trouve Édimbourg", "OÙ SE TROUVE ÉDIMBOURG"],
        ["lowercase", "OÙ SE TROUVE ÉDIMBOURG", "où se trouve édimbourg"],
    ])("should find the question when the searched title is in %s", (_description, storedTitle, searchedTitle) => {
        repository.insert({ ...speedQuestion, title: storedTitle });
        expect(repository.getByTitle(searchedTitle)?.id).toBe(speedQuestion.id);
    });

    it("should not find the question when the accents differ", () => {
        repository.insert({ ...speedQuestion, title: "Où se trouve Édimbourg" });
        expect(repository.getByTitle("Ou se trouve Edimbourg")).toBeUndefined();
    });
});

describe("US-005 - SqliteQuestionRepository persists and retrieves the choices of an MCQ question", () => {
    it("should return the inserted MCQ question with its choices when searched by its title", () => {
        const mcqQuestion: McqQuestion = {
            id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa388"),
            type: "MCQ",
            theme_id: "019d6c17-1c08-7161-9358-fe4a116fa000",
            title: "Quelle est la capitale de la France",
            choices: ['Madrid', 'Paris', 'Lisbonne', 'Berlin'],
            correct_answer: "Paris",
            level: 3,
            time_limit: 30,
            points: 10,
            image_path: null,
            audio_path: null,
            created_at: new Date().toISOString(),
            last_updated_at: null
        };
        repository.insert(mcqQuestion);
        const found = repository.getByTitle(mcqQuestion.title);
        expect(found?.type).toBe("MCQ");
        expect((found as McqQuestion).choices).toEqual(mcqQuestion.choices);
    });
});

describe("US-005/CA-21 - SqliteQuestionRepository retrieves a question by its id", () => {
    it("should return the inserted SPEED question when searched by its id", () => {
        repository.insert(speedQuestion);
        const found = repository.getById(speedQuestion.id);
        expect(found).toEqual(speedQuestion);
    });
});

describe("US-005/CA-21 - SqliteQuestionRepository retrieves an MCQ question with its choices by its id", () => {
    it("should return the inserted MCQ question with its choices when searched by its id", () => {
        const mcqQuestion: McqQuestion = { ...speedQuestion, type: "MCQ", choices: ['Madrid', 'Paris', 'Lisbonne', 'Berlin'] };
        repository.insert(mcqQuestion);
        const found = repository.getById(mcqQuestion.id);
        expect(found).toEqual(mcqQuestion);
    });
});

describe("US-005/CA-26 - SqliteQuestionRepository lists the stored questions", () => {
    it("should return the inserted question when a single question is stored", () => {
        // Arrange
        repository.insert(speedQuestion);
        // Act
        const questions = repository.getAll(1, 20, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([speedQuestion.id]);
    });
});

describe("US-005/CA-26 - SqliteQuestionRepository counts the stored questions", () => {
    it("should return 1 when a single question is stored", () => {
        // Arrange
        repository.insert(speedQuestion);
        // Act
        const total = repository.count({});
        // Assert
        expect(total).toBe(1);
    });

    it("should return the total of stored questions even when it exceeds the default page size", () => {
        // Arrange
        for (let index = 0; index < 21; index++) {
            repository.insert({
                ...speedQuestion,
                id: questionIdOf(`019d6c17-1c08-7161-9358-fe4a116fb${index.toString().padStart(3, "0")}`),
                title: `Quelle est la question numero ${index}`
            });
        }
        // Act
        const total = repository.count({});
        // Assert
        expect(total).toBe(21);
    });
});

describe("US-005/CA-27 - SqliteQuestionRepository lists the most recent questions first", () => {
    let olderQuestion: Question;
    let newerQuestion: Question;

    beforeEach(() => {
        olderQuestion = { ...speedQuestion, created_at: "2026-01-01T10:00:00.000Z" };
        newerQuestion = {
            ...speedQuestion,
            id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa389"),
            title: "Quelle est la capitale du Portugal",
            correct_answer: "Lisbonne",
            created_at: "2026-01-02T10:00:00.000Z"
        };
    });

    it("should return the most recent question first when two questions are stored from the oldest to the newest", () => {
        // Arrange
        repository.insert(olderQuestion);
        repository.insert(newerQuestion);
        // Act
        const questions = repository.getAll(1, 20, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([newerQuestion.id, olderQuestion.id]);
    });

    it("should return the most recent question first when two questions are stored from the newest to the oldest", () => {
        // Arrange
        repository.insert(newerQuestion);
        repository.insert(olderQuestion);
        // Act
        const questions = repository.getAll(1, 20, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([newerQuestion.id, olderQuestion.id]);
    });
});

describe("US-005/CA-27 - SqliteQuestionRepository breaks the ties on the creation date", () => {
    let lowerIdQuestion: Question;
    let higherIdQuestion: Question;

    beforeEach(() => {
        lowerIdQuestion = { ...speedQuestion, created_at: "2026-01-01T10:00:00.000Z" };
        higherIdQuestion = {
            ...speedQuestion,
            id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa389"),
            title: "Quelle est la capitale du Portugal",
            correct_answer: "Lisbonne",
            created_at: "2026-01-01T10:00:00.000Z"
        };
    });

    it("should return the question with the highest id first when two questions share the same creation date", () => {
        // Arrange
        repository.insert(lowerIdQuestion);
        repository.insert(higherIdQuestion);
        // Act
        const questions = repository.getAll(1, 20, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([higherIdQuestion.id, lowerIdQuestion.id]);
    });

    it("should return the question with the highest id first regardless of the insertion order and the title", () => {
        // Arrange
        const higherIdFirstTitleQuestion = { ...higherIdQuestion, title: "Quelle est la capitale de l'Allemagne", correct_answer: "Berlin" };
        repository.insert(higherIdFirstTitleQuestion);
        repository.insert(lowerIdQuestion);
        // Act
        const questions = repository.getAll(1, 20, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([higherIdFirstTitleQuestion.id, lowerIdQuestion.id]);
    });
});

describe("US-005/CA-26 - SqliteQuestionRepository paginates the listed questions", () => {
    let oldestQuestion: Question;
    let middleQuestion: Question;
    let newestQuestion: Question;

    beforeEach(() => {
        oldestQuestion = { ...speedQuestion, created_at: "2026-01-01T10:00:00.000Z" };
        newestQuestion = {
            ...speedQuestion,
            id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa389"),
            title: "Quelle est la capitale du Portugal",
            correct_answer: "Lisbonne",
            created_at: "2026-01-03T10:00:00.000Z"
        };
        middleQuestion = {
            ...speedQuestion,
            id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa38a"),
            title: "Quelle est la capitale de l'Espagne",
            correct_answer: "Madrid",
            created_at: "2026-01-02T10:00:00.000Z"
        };
    });

    it("should return only the most recent questions up to the limit when more questions are stored", () => {
        // Arrange
        repository.insert(oldestQuestion);
        repository.insert(newestQuestion);
        repository.insert(middleQuestion);
        // Act
        const questions = repository.getAll(1, 2, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([newestQuestion.id, middleQuestion.id]);
    });

    it("should return only the most recent question when the limit is one", () => {
        // Arrange
        repository.insert(oldestQuestion);
        repository.insert(newestQuestion);
        repository.insert(middleQuestion);
        // Act
        const questions = repository.getAll(1, 1, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([newestQuestion.id]);
    });

    it("should return the questions of the requested page, skipping those of the previous pages", () => {
        // Arrange
        repository.insert(oldestQuestion);
        repository.insert(newestQuestion);
        repository.insert(middleQuestion);
        // Act
        const questions = repository.getAll(2, 2, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([oldestQuestion.id]);
    });

    it("should skip only the questions of the previous pages when the limit is one", () => {
        // Arrange
        repository.insert(oldestQuestion);
        repository.insert(newestQuestion);
        repository.insert(middleQuestion);
        // Act
        const questions = repository.getAll(2, 1, {});
        // Assert
        expect(questions.map(q => q.id)).toEqual([middleQuestion.id]);
    });
});

describe("US-005/CA-31 - SqliteQuestionRepository lists a page beyond the last page", () => {
    it("should return no question when the requested page is beyond the last page", () => {
        // Arrange
        repository.insert(speedQuestion);
        // Act
        const questions = repository.getAll(9999, 2, {});
        // Assert
        expect(questions).toEqual([]);
    });
});

describe("US-005/CA-32 - SqliteQuestionRepository lists an empty store", () => {
    it("should return no question when nothing is stored", () => {
        // Act
        const questions = repository.getAll(1, 20, {});
        // Assert
        expect(questions).toEqual([]);
    });

    it("should count 0 questions when nothing is stored", () => {
        // Act
        const total = repository.count({});
        // Assert
        expect(total).toBe(0);
    });
});

describe("US-005/CA-44 - SqliteQuestionRepository deletes a question", () => {
    it("should no longer find the deleted question by its id", () => {
        // Arrange
        repository.insert(speedQuestion);
        // Act
        repository.delete(speedQuestion.id);
        // Assert
        expect(repository.getById(speedQuestion.id)).toBeUndefined();
    });

    it("should keep the other stored questions", () => {
        // Arrange
        const otherQuestion: Question = { ...speedQuestion, id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa389"), title: "Quelle est la capitale de l'Italie" };
        repository.insert(speedQuestion);
        repository.insert(otherQuestion);
        // Act
        repository.delete(speedQuestion.id);
        // Assert
        expect(repository.getById(otherQuestion.id)?.title).toBe(otherQuestion.title);
        expect(repository.count({})).toBe(1);
    });
});

describe("US-005/CA-33 - SqliteQuestionRepository updates an MCQ question", () => {
    it("should return the updated fields and the new last_updated_at when searched by its id", () => {
        // Arrange
        const original: McqQuestion = { ...speedQuestion, type: "MCQ", choices: ['Madrid', 'Paris', 'Lisbonne', 'Berlin'] };
        repository.insert(original);
        const updated: McqQuestion = {
            ...original,
            title: "Quelle est la capitale de l'Espagne",
            choices: ['Madrid', 'Rome', 'Vienne', 'Oslo'],
            correct_answer: "Madrid",
            level: 4,
            time_limit: 45,
            points: 20,
            last_updated_at: "2026-11-07T21:00:00.000Z"
        };
        // Act
        repository.update(updated);
        // Assert
        expect(repository.getById(original.id)).toEqual(updated);
    });
});

describe("US-005/CA-34 - SqliteQuestionRepository updates a SPEED question", () => {
    it("should return the updated fields, still without choices, and the new last_updated_at when searched by its id", () => {
        // Arrange
        repository.insert(speedQuestion);
        const updated: Question = {
            ...speedQuestion,
            title: "Quelle est la capitale de l'Espagne",
            correct_answer: "Madrid",
            level: 4,
            time_limit: 45,
            points: 20,
            last_updated_at: "2026-11-08T12:00:00.000Z"
        };
        // Act
        repository.update(updated);
        // Assert
        const found = repository.getById(speedQuestion.id);
        expect(found).toEqual(updated);
        expect(found).not.toHaveProperty("choices");
    });
});

describe("US-016/CA-1 to CA-4, CA-15, CA-16, CA-22 and CA-23 - SqliteQuestionRepository persists the paths of the media of a question", () => {
    it("should return the image path and the audio path that an update wrote", () => {
        repository.insert(speedQuestion);
        const updated: Question = {
            ...speedQuestion,
            image_path: "/uploads/questions/019d6c17-1c08-7161-9358-fe4a116fa388-image.jpg",
            audio_path: "/uploads/questions/019d6c17-1c08-7161-9358-fe4a116fa388-audio.wav",
            last_updated_at: "2026-12-07T10:00:00.000Z"
        };

        repository.update(updated);

        expect(repository.getById(speedQuestion.id)).toEqual(updated);
    });

    it("should return null paths when an update wrote them back to null", () => {
        repository.insert({ ...speedQuestion, image_path: "/uploads/questions/a-image.jpg", audio_path: "/uploads/questions/a-audio.wav" });

        repository.update(speedQuestion);

        expect(repository.getById(speedQuestion.id)).toMatchObject({ image_path: null, audio_path: null });
    });
});

describe("US-006 - SqliteQuestionRepository lists and counts only the questions that the filter keeps", () => {
    const otherThemeId = "019d6c17-1c08-7161-9358-fe4a116fa001";
    let mcqQuestion: McqQuestion;
    let otherThemeQuestion: Question;

    beforeEach(() => {
        new SqliteThemeRepository(database).insert({ id: otherThemeId, name: "Autre theme", created_at: "2026-01-01T00:00:00.000Z", last_updated_at: null });
        mcqQuestion = { ...speedQuestion, id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa389"), type: "MCQ", title: "Quelle est la capitale du Portugal", choices: ["Madrid", "Paris", "Lisbonne", "Berlin"] };
        otherThemeQuestion = { ...speedQuestion, id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa38a"), theme_id: otherThemeId, title: "Quelle est la capitale de l'Espagne" };
        repository.insert(speedQuestion);
        repository.insert(mcqQuestion);
        repository.insert(otherThemeQuestion);
    });

    it("CA-1: should list only the questions of the theme", () => {
        const questions = repository.getAll(1, 20, { theme_id: otherThemeId });

        expect(questions.map(q => q.id)).toEqual([otherThemeQuestion.id]);
    });

    it("CA-2: should list only the questions of the type", () => {
        const questions = repository.getAll(1, 20, { type: "MCQ" });

        expect(questions.map(q => q.id)).toEqual([mcqQuestion.id]);
    });

    it("CA-7: should list only the questions that both the theme and the type keep", () => {
        const questions = repository.getAll(1, 20, { theme_id: speedQuestion.theme_id, type: "SPEED" });

        expect(questions.map(q => q.id)).toEqual([speedQuestion.id]);
    });

    it("should count only the questions that the filter keeps", () => {
        const total = repository.count({ theme_id: speedQuestion.theme_id, type: "SPEED" });

        expect(total).toBe(1);
    });
});

describe("US-006 - SqliteQuestionRepository lists and counts only the questions that the numeric filters keep", () => {
    // level, time_limit, points
    const questions: Array<[string, number, number, number]> = [
        ["019d6c17-1c08-7161-9358-fe4a116fa401", 1, 10, 100],
        ["019d6c17-1c08-7161-9358-fe4a116fa402", 3, 20, 300],
        ["019d6c17-1c08-7161-9358-fe4a116fa403", 5, 30, 500]
    ];
    const idsOf = (filter: QuestionFilter) => repository.getAll(1, 20, filter).map(q => q.id).sort();
    const ids = (...numbers: number[]) => numbers.map(n => questions.at(n)?.at(0));

    beforeEach(() => {
        questions.forEach(([id, level, time_limit, points], n) =>
            repository.insert({ ...speedQuestion, id: questionIdOf(id), title: `Question ${n}`, level, time_limit, points }));
    });

    it.each([
        ["CA-3: the exact level", { level: 3 }, [1]],
        ["CA-4: the minimum level, bound included", { level_min: 3 }, [1, 2]],
        ["CA-4: the maximum level, bound included", { level_max: 3 }, [0, 1]],
        ["CA-4: a range of levels", { level_min: 2, level_max: 4 }, [1]],
        ["CA-5: the minimum time limit, bound included", { time_limit_min: 20 }, [1, 2]],
        ["CA-5: the maximum time limit, bound included", { time_limit_max: 20 }, [0, 1]],
        ["CA-6: the minimum points, bound included", { points_min: 300 }, [1, 2]],
        ["CA-6: the maximum points, bound included", { points_max: 300 }, [0, 1]],
        ["CA-7: every filter together", { level_min: 3, time_limit_max: 20, points_min: 300 }, [1]],
        ["a level that no question has", { level: 7 }, []]
    ] as Array<[string, QuestionFilter, number[]]>)("%s", (_case, filter, expected) => {
        expect(idsOf(filter)).toEqual(ids(...expected));
        expect(repository.count(filter)).toBe(expected.length);
    });
});
