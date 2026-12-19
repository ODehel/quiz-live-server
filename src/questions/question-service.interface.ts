import { Pagination } from "../common/pagination.interface";
import { CreateMcqInput } from "./create-mcq-input.interface";
import { CreateSpeedInput } from "./create-speed-input.interface";
import { QuestionFilterQuery } from "./question-filter.interface";
import { Question } from "./question.interface";

export interface QuestionService {
    createQuestion(input: CreateMcqInput | CreateSpeedInput): Question;
    updateQuestion(id: string, input: CreateMcqInput | CreateSpeedInput): Question;
    patchQuestion(id: string, fields: Record<string, unknown>): Question;
    getQuestionById(id: string): Question;
    getAll(page: number, limit: number, query: QuestionFilterQuery): Pagination<Question>;
    deleteQuestion(id: string): Promise<void>;
}
