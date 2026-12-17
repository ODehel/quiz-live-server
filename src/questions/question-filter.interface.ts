import { Question } from "./question.interface";

// The filters of the list of questions, already validated; an absent filter keeps every question.
export interface QuestionFilter {
    theme_id?: string;
    type?: Question["type"];
}
