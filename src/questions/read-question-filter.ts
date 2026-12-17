import { UuidValidator } from "../common/uuid-validator.interface";
import { InvalidFilterError } from "./invalid-filter-error";
import { QuestionFilter, QuestionFilterQuery } from "./question-filter.interface";
import { Question } from "./question.interface";
import { ThemeExistenceChecker } from "./theme-existence-checker.interface";

// The filters of the list of questions read from the query (US-006): a filter that is given and not valid refuses the whole list.
// A parameter that is not a filter is ignored.
export function readQuestionFilter(query: QuestionFilterQuery, uuidValidator: UuidValidator, themeExistenceChecker: ThemeExistenceChecker): QuestionFilter {
    return {
        theme_id: readThemeId(query.theme_id, uuidValidator, themeExistenceChecker),
        type: readType(query.type),
        ...readLevels(query),
        ...readRange(query.time_limit_min, query.time_limit_max, "time_limit"),
        ...readRange(query.points_min, query.points_max, "points")
    };
}

// The exact level, or a range of levels, never both.
function readLevels(query: QuestionFilterQuery): Pick<QuestionFilter, "level" | "level_min" | "level_max"> {
    const level = readInteger(query.level);
    const range = readRange(query.level_min, query.level_max, "level");
    if (level !== undefined && (range.level_min !== undefined || range.level_max !== undefined)) {
        throw new InvalidFilterError();
    }
    return { level, ...range };
}

// The bounds of a range, each one optional and an integer, the minimum never above the maximum.
function readRange<Name extends string>(minimum: unknown, maximum: unknown, name: Name): { [Key in `${Name}_min` | `${Name}_max`]?: number } {
    const min = readInteger(minimum);
    const max = readInteger(maximum);
    if (min !== undefined && max !== undefined && min > max) {
        throw new InvalidFilterError();
    }
    return { [`${name}_min`]: min, [`${name}_max`]: max } as { [Key in `${Name}_min` | `${Name}_max`]?: number };
}

// Digits only: a sign, a decimal point, an exponent, a space, an empty or a repeated value is not an integer.
function readInteger(value: unknown): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== "string" || !/^\d+$/.test(value)) {
        throw new InvalidFilterError();
    }
    return Number(value);
}

// A single well-formed UUID that references an existing theme; an empty or repeated one is refused.
function readThemeId(themeId: unknown, uuidValidator: UuidValidator, themeExistenceChecker: ThemeExistenceChecker): string | undefined {
    if (themeId === undefined) {
        return undefined;
    }
    if (typeof themeId !== "string" || !uuidValidator.validate(themeId) || !themeExistenceChecker.exists(themeId)) {
        throw new InvalidFilterError();
    }
    return themeId;
}

// Exactly MCQ or SPEED; an empty or repeated one is neither.
function readType(type: unknown): Question["type"] | undefined {
    if (type === undefined) {
        return undefined;
    }
    if (type !== "MCQ" && type !== "SPEED") {
        throw new InvalidFilterError();
    }
    return type;
}
