import { QuestionCount, QuestionSummary } from "./quiz-list-item.interface";

export function buildQuestionSummary(counts: QuestionCount[]): QuestionSummary {
    return {
        total: counts.length,
        by_level: {
            "1": { MCQ: 0, SPEED: 0 },
            "2": { MCQ: 0, SPEED: 0 },
            "3": { MCQ: 0, SPEED: 0 },
            "4": { MCQ: 0, SPEED: 0 },
            "5": { MCQ: 0, SPEED: 0 }
        }
    };
}
