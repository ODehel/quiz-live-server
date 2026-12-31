import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../common/clock.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { DefaultThemeService } from "./default-theme-service";
import { Theme } from "./theme.interface";
import { ThemeRepository } from "./theme-repository.interface";
import { ValidationError } from "../common/validation-error";
import { ConflictError } from "../common/conflict-error";
import { Pagination } from "../common/pagination.interface";
import { NotFoundError } from "../common/not-found-error";
import { ThemeHasQuestionsError } from "./theme-has-questions-error";

let clock: Clock;
let uuidGenerator: UuidGenerator;
let themeRepository: ThemeRepository;
let defaultThemeService: DefaultThemeService;

beforeEach(() => {
    clock = { now: vi.fn().mockReturnValue(new Date("2026-04-08T13:32:00Z")) };
    uuidGenerator = { generate: vi.fn().mockReturnValue("019d6cdd-30db-7437-ac57-5826c0695222") };
    themeRepository = {
        count: vi.fn(),
        insert: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        getById: vi.fn(),
        getByName: vi.fn(),
        getAll: vi.fn(),
        isUsedInQuestions: vi.fn()
    };
    defaultThemeService = new DefaultThemeService(clock, uuidGenerator, themeRepository);
});

describe("US-004/CA-001 - When the service is called to create a theme", () => {
    let theme: Theme;
    beforeEach(() => {
        theme = defaultThemeService.createTheme("Test Theme");
    });
    it("should create a theme with the provided name and the current date as creation date", () => {
        assert.equal(theme.id, uuidGenerator.generate());
        assert.equal(theme.name, "Test Theme");
        assert.equal(theme.created_at, clock.now().toISOString());
        assert.isNull(theme.last_updated_at);
    });
    it("should call the create from repository with the created theme", () => {
        assert.equal(uuidGenerator.generate, uuidGenerator.generate);
        assert.equal(clock.now, clock.now);
        expect(themeRepository.insert).toHaveBeenCalledWith(theme);
    });
});

describe("US-004/CA-002 - When the service is called to create a theme with blank spaces in the name", () => {
    let theme: Theme;
    beforeEach(() => {
        theme = defaultThemeService.createTheme("  Test   Theme  With  Spaces  ");
    });
    it("should create a theme with the provided name and the current date as creation date", () => {
        assert.equal(theme.id, uuidGenerator.generate());
        assert.equal(theme.name, "Test Theme With Spaces");
        assert.equal(theme.created_at, clock.now().toISOString());

        assert.isNull(theme.last_updated_at);
    });
});

describe("US-004/CA-003 - When the service is called to create a theme with a name that doesn't respect the regex", () => {
    it("should throw a validation error", () => {
        expect(() => defaultThemeService.createTheme("Invalid@Name!")).toThrow(ValidationError);
    });
    it("should explain the theme name rules", () => {
        expect(() => defaultThemeService.createTheme("Invalid@Name!"))
            .toThrow("Theme name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.");
    });
});

describe("US-004/CA-003 - When the service is called to create a theme with a hyphen in the name", () => {
    it("should create a theme with the hyphenated name", () => {
        const theme = defaultThemeService.createTheme("Jean-Pierre");

        assert.equal(theme.name, "Jean-Pierre");
    });
});

describe("US-004/CA-003 - The theme name is judged as a whole: its first character, its characters and its last character", () => {
    it.each([
        ["a name that starts with a lowercase letter and holds an uppercase one", "aBcd"],
        ["a name with a character that is no letter, digit, space, apostrophe or hyphen", "Rock!roll"],
        ["a name that ends with a hyphen", "Musique-"],
        ["a name that ends with an apostrophe", "Musique'"],
    ])("should refuse %s", (_label, name) => {
        expect(() => defaultThemeService.createTheme(name)).toThrow(ValidationError);
    });
    it.each([
        ["digits in the middle", "Top 10 hits"],
        ["a digit at the end", "Top 10"],
        ["an apostrophe in the middle", "L'histoire"],
    ])("should accept a name with %s", (_label, name) => {
        expect(defaultThemeService.createTheme(name).name).toBe(name);
    });
});

describe("US-004/CA-004 - When the service is called to create a theme with a name that already exists", () => {
    beforeEach(() => {
        themeRepository.getByName = vi.fn().mockReturnValue({ id: "existing-id", name: "Existing Theme", created_at: "2026-04-08T13:32:00Z", last_updated_at: null });
    });
    it("should throw a validation error", () => {
        expect(() => defaultThemeService.createTheme("Existing Theme")).toThrow(ConflictError);
    });
});

describe("US-004/CA-09 - When the service is called to find a theme by its id", () => {
    it("should return the searched theme", () => {
        themeRepository.getById = vi.fn().mockReturnValue({ id: "existing-id", name: "Existing Theme", created_at: "2026-04-08T13:32:00Z", last_updated_at: null });
        const existingTheme = defaultThemeService.getById("existing-id");
        expect(existingTheme?.id).toBe("existing-id");
        expect(existingTheme?.name).toBe("Existing Theme");
        expect(existingTheme?.created_at).toBe("2026-04-08T13:32:00Z");
        expect(existingTheme?.last_updated_at).toBeNull();
    });
    it("should return undefined", () => {
        themeRepository.getById = vi.fn().mockReturnValue(undefined);
        const notexistingTheme = defaultThemeService.getById("not-existing-id");
        expect(notexistingTheme).toBeUndefined();
    });
});

describe("US-004/CA-13 - When the service is called to find all themes with pagination", () => {
    beforeEach(() => {
        themeRepository.count = vi.fn().mockReturnValue(10);
    });
    it("should return the first theme", () => {
        themeRepository.getAll = vi.fn().mockReturnValue([{ id: "existing-id", name: "Existing Theme", created_at: "2026-04-16T23:02:00Z", last_updated_at: null }] as Theme[]);
        const themes: Pagination<Theme> = defaultThemeService.getAll(0, 1);
        expect(themes.data?.length).toBe(1);
        expect(themes.limit).toBe(1);
        expect(themes.page).toBe(0);
        expect(themes.total).toBe(10);
        expect(themes.total_pages).toBe(10);
    });
    it("should return the two first themes", () => {
        themeRepository.getAll = vi.fn().mockReturnValue(
            [
                { id: "existing-id", name: "Existing Theme", created_at: "2026-04-16T23:02:00Z", last_updated_at: null },
                { id: "another-id", name: "Another Theme", created_at: "2026-04-16T23:09:00Z", last_updated_at: null }
            ] as Theme[]);
        const themes: Pagination<Theme> = defaultThemeService.getAll(0, 2);
        expect(themes.data?.length).toBe(2);
        expect(themes.limit).toBe(2);
        expect(themes.page).toBe(0);
        expect(themes.total).toBe(10);
        expect(themes.total_pages).toBe(5);
    });
});

describe("US-004/CA-18 - When the service lists a page beyond the total", () => {
    let result: Pagination<Theme>;
    beforeEach(() => {
        themeRepository.getAll = vi.fn().mockReturnValue([]);
        themeRepository.count = vi.fn().mockReturnValue(12);
        result = defaultThemeService.getAll(9999, 5);
    });
    it("should return an empty page that keeps the requested page and the real total and total of pages", () => {
        expect(themeRepository.getAll).toHaveBeenCalledWith(9999, 5);
        expect(result).toEqual({ data: [], page: 9999, limit: 5, total: 12, total_pages: 3 });
    });
});

describe("US-004/CA-19 - When the service lists the themes and none is stored", () => {
    let result: Pagination<Theme>;
    beforeEach(() => {
        themeRepository.getAll = vi.fn().mockReturnValue([]);
        themeRepository.count = vi.fn().mockReturnValue(0);
        result = defaultThemeService.getAll(1, 20);
    });
    it("should return an empty page with a total of 0 and no page at all", () => {
        expect(result).toEqual({ data: [], page: 1, limit: 20, total: 0, total_pages: 0 });
    });
});

describe("US-004/CA-20 - Update a theme name", () => {
    let update_date: string;
    let theme: Theme;
    let updated_name: string;
    beforeEach(() => {
        update_date = "2026-04-17T17:05:00.000Z";
        theme = defaultThemeService.createTheme("Mon thème préféré");
        clock.now = vi.fn().mockReturnValue(new Date(update_date));
        updated_name = "I love it";
    });
    it("should update the date", () => {
        themeRepository.getById = vi.fn().mockReturnValue(theme);
        const updated_theme = defaultThemeService.updateTheme(theme.id, updated_name);
        expect(updated_theme.name).toBe(updated_name);
        expect(updated_theme.last_updated_at).toBe(update_date);
    });
    it("should persist the updated theme", () => {
        themeRepository.getById = vi.fn().mockReturnValue(theme);
        const updated_theme = defaultThemeService.updateTheme(theme.id, updated_name);
        expect(themeRepository.update).toHaveBeenCalledExactlyOnceWith(updated_theme);
    });
    it("should throw a NotFoundError", () => {
        themeRepository.getById = vi.fn().mockReturnValue(undefined);
        expect(() => { defaultThemeService.updateTheme(theme.id, updated_name) }).toThrow(NotFoundError);
    });
});

describe("US-004/CA-21 - Update a formatted theme", () => {
    let theme: Theme;
    beforeEach(() => {
        theme = defaultThemeService.createTheme("Mon thème préféré");
        themeRepository.getById = vi.fn().mockReturnValue(theme);
    });
    it("should update with formatted name", () => {
        const updated_name = "    I   love     it    ";
        const updated_theme = defaultThemeService.updateTheme(theme.id, updated_name);
        expect(updated_theme.name).toBe("I love it");
    });
    it("should throw a validation error", () => {
        const updated_name = "A";
        expect(() => defaultThemeService.updateTheme(theme.id, updated_name)).toThrow(ValidationError);
    });
    it("should throw a conflict error", () => {
        themeRepository.getByName = vi.fn().mockReturnValue({ id: "019d9d6f-eae6-730c-96db-b81da74765e2", name: "An existing theme", created_at: "2026-04-23 10:29:30", last_updated_at: null });
        const update_name = "An existing theme";
        expect(() => defaultThemeService.updateTheme(theme.id, update_name)).toThrow(ConflictError);
    });
});

describe("US-004/CA-21 and CA-25 - The form of the name is judged before the existence of the theme (decision #99)", () => {
    beforeEach(() => {
        themeRepository.getById = vi.fn().mockReturnValue(undefined);
    });
    it("should throw a validation error, not a NotFoundError, for a malformed name on an unknown id", () => {
        expect(() => defaultThemeService.updateTheme("019d6cdd-30db-7437-ac57-5826c0695222", "m")).toThrow(ValidationError);
    });
    it("should still throw a NotFoundError for a well formed name on an unknown id", () => {
        expect(() => defaultThemeService.updateTheme("019d6cdd-30db-7437-ac57-5826c0695222", "Inconnu")).toThrow(NotFoundError);
    });
});

describe("US-004/CA-22 - Update a theme with the same name", () => {
    let theme: Theme;
    let updated_theme: Theme;
    beforeEach(() => {
        theme = defaultThemeService.createTheme("Test Theme");
        themeRepository.getById = vi.fn().mockReturnValue(theme);
    });
    it("should return a 200 and the update date unchanged", () => {
        updated_theme = defaultThemeService.updateTheme(theme.id, theme.name);
    });
    it("should return a 200 and the update date unchanged when formatted names are equal", () => {
        updated_theme = defaultThemeService.updateTheme(theme.id, "  TeST    tHeMe   ");
    });
    afterEach(() => {
        expect(updated_theme.id).toBe(theme.id);
        expect(updated_theme.name).toBe(theme.name);
        expect(updated_theme.created_at).toBe(theme.created_at);
        expect(updated_theme.last_updated_at).toBe(theme.last_updated_at);
        expect(themeRepository.update).not.toHaveBeenCalled();

    });
});

describe("US-004/CA-22 - Update a theme with its own name when the repository finds it by name", () => {
    let theme: Theme;
    beforeEach(() => {
        theme = defaultThemeService.createTheme("Test Theme");
        themeRepository.getById = vi.fn().mockReturnValue(theme);
        themeRepository.getByName = vi.fn().mockReturnValue(theme);
    });
    it.each([
        ["the same name", "Test Theme"],
        ["the same name in another case", "TEST theme"],
        ["the same name with extra blanks", "  Test    Theme  "],
    ])("should return the unchanged theme for %s", (_description, name) => {
        const updatedTheme = defaultThemeService.updateTheme(theme.id, name);
        expect(updatedTheme).toEqual(theme);
        expect(updatedTheme.last_updated_at).toBeNull();
        expect(themeRepository.update).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-22 - Update a theme with a name that differs only by its accents", () => {
    it.each([
        ["an accent added", "Cafe", "Café"],
        ["an accent removed", "Géographie", "Geographie"],
        ["an accent changed", "Élève", "Eleve"],
    ])("should rename the theme when %s", (_description, storedName, newName) => {
        const theme = defaultThemeService.createTheme(storedName);
        themeRepository.getById = vi.fn().mockReturnValue(theme);
        const updatedTheme = defaultThemeService.updateTheme(theme.id, newName);
        expect(updatedTheme.name).toBe(newName);
        expect(updatedTheme.last_updated_at).toBe("2026-04-08T13:32:00.000Z");
        expect(themeRepository.update).toHaveBeenCalledWith(updatedTheme);
    });

    it("should keep the theme unchanged when only the case of an accented letter differs", () => {
        const theme = defaultThemeService.createTheme("Géographie");
        themeRepository.getById = vi.fn().mockReturnValue(theme);
        const updatedTheme = defaultThemeService.updateTheme(theme.id, "GÉOGRAPHIE");
        expect(updatedTheme.name).toBe("Géographie");
        expect(updatedTheme.last_updated_at).toBeNull();
        expect(themeRepository.update).not.toHaveBeenCalled();
    });
});

describe("US-004/CA-28 - Delete a theme without associated questions", () => {
    it("should delete the theme with the id", () => {
        const theme = defaultThemeService.createTheme("Test Theme");
        themeRepository.getById = vi.fn().mockReturnValue(theme);
        defaultThemeService.deleteTheme(theme.id);
        expect(themeRepository.delete).toHaveBeenCalled();
    });
});

describe("US-004/CA-29 - Delete a theme with inexisting id", () => {
    it("should return a NotFoundError", () => {
        themeRepository.getById = vi.fn().mockReturnValue(undefined);
        expect(() => defaultThemeService.deleteTheme("019d6cdd-30db-7437-ac57-5826c0695222")).toThrow(NotFoundError);
    });
});

describe("US-004/CA-30 - Delete a theme used in questions", () => {
    it("should return a ThemeHasQuestionsError", () => {
        themeRepository.getById = vi.fn().mockReturnValue({ id: "019d6cdd-30db-7437-ac57-5826c0695222", name: "Theme Test", created_at: clock.now().toISOString(), last_updated_at: null });
        themeRepository.isUsedInQuestions = vi.fn().mockImplementation(() => { return true });
        expect(() => defaultThemeService.deleteTheme("019d6cdd-30db-7437-ac57-5826c0695222")).toThrow(ThemeHasQuestionsError);
    });
});
