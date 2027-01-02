import { beforeEach, describe, expect, it } from "vitest";
import { Theme } from "./theme.interface";
import { SpeedQuestion } from "../questions/speed-question.interface";
import { SqliteThemeRepository } from "./sqlite-theme-repository";
import { SqliteQuestionRepository } from "../questions/sqlite-question-repository";
import Database from "better-sqlite3";
import { questionIdOf } from "../questions/question-id";

let database: Database.Database;
let repository: SqliteThemeRepository;
let theme: Theme;
beforeEach(() => {
    database = new Database(":memory:");
    repository = new SqliteThemeRepository(database);
    // Le constructeur crée la table des questions, que isUsedInQuestions interroge
    new SqliteQuestionRepository(database);
    theme = {
        id: "019d6c17-1c08-7161-9358-fe4a116fa388",
        name: "Theme test",
        created_at: new Date().toISOString(),
        last_updated_at: null
    };
});

describe("US-004/CA-09 - SqliteThemeRepository.getById(theme)", () => {
    it("should return the theme with the specified ID", () => {
        // Arrange
        repository.insert(theme);
        // Act
        const searchedTheme = repository.getById(theme.id);
        // Assert
        expect(searchedTheme?.id).toBe(theme.id);
        expect(searchedTheme?.name).toBe(theme.name);
        expect(searchedTheme?.created_at).toBe(theme.created_at);
        expect(searchedTheme?.last_updated_at).toBe(theme.last_updated_at);
    });
});

describe("US-004/CA-001 - SqliteThemeRepository.insert(theme)", () => {
    it("should create the themes table if it does not exist", () => {
        const count = repository.count();
        // Assert
        expect(count).toBe(0);
    });
    it("should insert a theme into the database", () => {
        // Act
        repository.insert(theme);
        // Assert
        const count = repository.count();
        expect(count).toBe(1);
    });
});

describe("US-004/CA-04 - Case insensitive for getById", () => {
    it("should return the theme even if the case is different", () => {
        repository.insert(theme);
        const existingTheme = repository.getByName("ThEmE tEsT");
        // Assert
        expect(existingTheme).not.toBeUndefined();
    });
});

describe("US-004/CA-4 - A theme name is found whatever the case of its accented letters", () => {
    it.each([
        ["uppercase", "Géographie", "GÉOGRAPHIE"],
        ["lowercase", "GÉOGRAPHIE", "Géographie"],
    ])("should find the theme when the searched name is in %s", (_description, storedName, searchedName) => {
        repository.insert({ ...theme, name: storedName });
        expect(repository.getByName(searchedName)).toEqual({ ...theme, name: storedName });
    });

    it("should not find the theme when the accents differ", () => {
        repository.insert({ ...theme, name: "Géographie" });
        expect(repository.getByName("Geographie")).toBeUndefined();
    });
});

describe("US-004/CA-13 - Retrieve a list of themes with pagination", () => {
    let otherTheme: Theme;
    beforeEach(() => {
        otherTheme = {
            id: "019d979f-6a51-7c7c-879f-b2b8a20d8273",
            name: "Other theme test",
            created_at: new Date().toISOString(),
            last_updated_at: null
        };
        repository.insert(theme);
        repository.insert(otherTheme);
    });
    it("should give a list with the first theme", () => {
        const themes: Theme[] = repository.getAll(0, 1);
        expect(themes.length).toBe(1);
    });
    it("should give a list with the second theme", () => {
        const themes: Theme[] = repository.getAll(0, 2);
        expect(themes.length).toBe(2);
    });
});

describe("US-004/CA-14 - Retrieve a list of themes with pagination in the correct order", () => {
    let otherTheme: Theme;
    beforeEach(() => {
        otherTheme = {
            id: "019d979f-6a51-7c7c-879f-b2b8a20d8273",
            name: "Other theme test",
            created_at: new Date("2028-04-17 10:00:00").toISOString(),
            last_updated_at: null
        };
        repository.insert(theme);
        repository.insert(otherTheme);
    });
    it("should give a list with the first theme", () => {
        const themes: Theme[] = repository.getAll(1, 1);
        expect(themes.length).toBe(1);
        expect(themes[0]?.name).toBe("Other theme test");
    });
    it("should give a list with the second theme", () => {
        const themes: Theme[] = repository.getAll(2, 1);
        expect(themes.length).toBe(1);
        expect(themes[0]?.name).toBe("Theme test");
    });
});

describe("US-004/CA-14 - SqliteThemeRepository breaks the ties on the creation date", () => {
    let lowestIdTheme: Theme;
    let middleIdTheme: Theme;
    let highestIdTheme: Theme;

    beforeEach(() => {
        // Même date de création, ids et noms volontairement croisés : ni l'ordre d'insertion,
        // ni son inverse, ni l'ordre des ids ou des noms (dans un sens ou l'autre) ne donnent l'ordre attendu.
        const createdAt = "2026-01-01T10:00:00.000Z";
        lowestIdTheme = { ...theme, id: "019d6c17-1c08-7161-9358-fe4a116fa38a", name: "Zeta", created_at: createdAt };
        middleIdTheme = { ...theme, id: "019d6c17-1c08-7161-9358-fe4a116fa38b", name: "Alpha", created_at: createdAt };
        highestIdTheme = { ...theme, id: "019d6c17-1c08-7161-9358-fe4a116fa38c", name: "Mike", created_at: createdAt };
    });

    it("should return the theme with the highest id first when themes share the same creation date", () => {
        // Arrange
        repository.insert(middleIdTheme);
        repository.insert(highestIdTheme);
        repository.insert(lowestIdTheme);
        // Act
        const themes: Theme[] = repository.getAll(1, 20);
        // Assert
        expect(themes.map(t => t.id)).toEqual([highestIdTheme.id, middleIdTheme.id, lowestIdTheme.id]);
    });
});

describe("US-004/CA-14 - SqliteThemeRepository orders on the creation date when it contradicts the ids", () => {
    let firstIdTheme: Theme;
    let secondIdTheme: Theme;
    let thirdIdTheme: Theme;
    let fourthIdTheme: Theme;

    beforeEach(() => {
        // Dates de création toutes différentes et opposées aux ids : ni l'ordre des ids, ni celui des noms,
        // ni l'ordre d'insertion (dans un sens ou l'autre), ni l'ordre croissant des dates ne donnent l'ordre attendu.
        // Ordre attendu (du plus récent au plus ancien) : second, fourth, first, third.
        firstIdTheme = { ...theme, id: "019d6c17-1c08-7161-9358-fe4a116fa38a", name: "Alpha", created_at: "2026-02-01T10:00:00.000Z" };
        secondIdTheme = { ...theme, id: "019d6c17-1c08-7161-9358-fe4a116fa38b", name: "Charlie", created_at: "2026-04-01T10:00:00.000Z" };
        thirdIdTheme = { ...theme, id: "019d6c17-1c08-7161-9358-fe4a116fa38c", name: "Bravo", created_at: "2026-01-01T10:00:00.000Z" };
        fourthIdTheme = { ...theme, id: "019d6c17-1c08-7161-9358-fe4a116fa38d", name: "Delta", created_at: "2026-03-01T10:00:00.000Z" };
    });

    it("should return the most recently created theme first whatever its id", () => {
        // Arrange
        repository.insert(thirdIdTheme);
        repository.insert(secondIdTheme);
        repository.insert(firstIdTheme);
        repository.insert(fourthIdTheme);
        // Act
        const themes: Theme[] = repository.getAll(1, 20);
        // Assert
        expect(themes.map(t => t.id)).toEqual([secondIdTheme.id, fourthIdTheme.id, firstIdTheme.id, thirdIdTheme.id]);
    });
});

describe("US-004/CA-18 - Retrieve an empty list of themes if page is more than total_pages", () => {
    let otherTheme: Theme;
    beforeEach(() => {
        otherTheme = {
            id: "019d979f-6a51-7c7c-879f-b2b8a20d8273",
            name: "Other theme test",
            created_at: new Date("2028-04-17 10:00:00").toISOString(),
            last_updated_at: null
        };
        repository.insert(theme);
        repository.insert(otherTheme);
    });
    it("should give an empty list", () => {
        const themes: Theme[] = repository.getAll(3, 1);
        expect(themes.length).toBe(0);
    });
});

describe("US-004/CA-19 - Retrieve an empty list of themes if table is empty", () => {
    it("should give an empty list", () => {
        const themes: Theme[] = repository.getAll(1, 1);
        expect(themes.length).toBe(0);
    });
});

describe("US-004/CA-20 - Update the theme", () => {
    it("should update the last_updated_date and return a 200 HTML code", () => {
        repository.insert(theme);
        const updatedName = "Updated name for theme test";
        const date = "2026-04-17 16:33:00";
        theme.name = updatedName;
        theme.last_updated_at = date;
        repository.update(theme);
        const updatedTheme = repository.getById(theme.id);
        expect(updatedTheme?.name).toBe(updatedName);
        expect(updatedTheme?.last_updated_at).toBe(date);
    });
});

describe("US-004/CA-28 - Delete a theme without associated questions", () => {
    it("should delete the theme", () => {
        repository.insert(theme);
        repository.delete("019d6c17-1c08-7161-9358-fe4a116fa388");
        expect(repository.count()).toBe(0);
    });
});

describe("US-005/CA-48 - Tell whether a theme is used in questions", () => {
    it("should report the theme as used when a question references it", () => {
        // Arrange : une question liée au thème, dans la même base que le repository thème
        repository.insert(theme);
        const question: SpeedQuestion = {
            id: questionIdOf("019d6c17-1c08-7161-9358-fe4a116fa001"),
            type: "SPEED",
            theme_id: theme.id,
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
        new SqliteQuestionRepository(database).insert(question);
        // Act
        const used = repository.isUsedInQuestions(theme.id);
        // Assert
        expect(used).toBe(true);
    });
    it("should report the theme as unused when no question references it", () => {
        // Arrange
        repository.insert(theme);
        // Act
        const used = repository.isUsedInQuestions(theme.id);
        // Assert
        expect(used).toBe(false);
    });
});
