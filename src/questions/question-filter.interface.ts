import { Question } from "./question.interface";

// The filters of the list of questions, already validated; an absent filter keeps every question.
// A range keeps the bounds it gives (inclusive); the exact level and a range of levels are never both given.
export interface QuestionFilter {
    theme_id?: string;
    type?: Question["type"];
    level?: number;
    level_min?: number;
    level_max?: number;
    time_limit_min?: number;
    time_limit_max?: number;
    points_min?: number;
    points_max?: number;
}

// The filters of the list of questions as the query string gives them: each one may be absent, empty, repeated or malformed.
export interface QuestionFilterQuery {
    theme_id?: unknown;
    type?: unknown;
    level?: unknown;
    level_min?: unknown;
    level_max?: unknown;
    time_limit_min?: unknown;
    time_limit_max?: unknown;
    points_min?: unknown;
    points_max?: unknown;
}
