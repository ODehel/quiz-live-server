import { Question } from "./question.interface";

// The filters of the list of questions, already validated; an absent filter keeps every question.
export interface QuestionFilter {
    theme_id?: string;
    type?: Question["type"];
}

// The filters of the list of questions as the query string gives them: each one may be absent, empty, repeated or malformed.
export interface QuestionFilterQuery {
    theme_id?: unknown;
    type?: unknown;
}
