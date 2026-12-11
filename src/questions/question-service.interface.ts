import { Pagination } from "../common/pagination.interface";
import { CreateMcqInput } from "./create-mcq-input.interface";
import { CreateSpeedInput } from "./create-speed-input.interface";
import { Question } from "./question.interface";

export interface QuestionService {
    createQuestion(input: CreateMcqInput | CreateSpeedInput): Question;
    updateQuestion(id: string, input: CreateMcqInput | CreateSpeedInput): Question;
    getQuestionById(id: string): Question;
    getAll(page: number, limit: number): Pagination<Question>;
    deleteQuestion(id: string): Promise<void>;
}
