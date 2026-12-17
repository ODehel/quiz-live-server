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
        type: readType(query.type)
    };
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
