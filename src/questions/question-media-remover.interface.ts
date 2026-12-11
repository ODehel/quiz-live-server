import { Question } from "./question.interface";

// The files of the media of a question that the base no longer has.
export interface QuestionMediaRemover {
    // Never refuses: a file that cannot be removed is reported, and the others are removed.
    removeMediaOf(question: Question): Promise<void>;
}
