import { QuestionCount, QuestionSummary, QuestionType } from "./quiz-list-item.interface";

const LEVELS = [1, 2, 3, 4, 5];

export function buildQuestionSummary(counts: QuestionCount[]): QuestionSummary {
    return {
        total: sum(counts),
        by_level: Object.fromEntries(LEVELS.map(level => [String(level), { MCQ: countOf(counts, level, "MCQ"), SPEED: countOf(counts, level, "SPEED") }]))
    };
}

function countOf(counts: QuestionCount[], level: number, type: QuestionType): number {
    return sum(counts.filter(count => count.level === level && count.type === type));
}

function sum(counts: QuestionCount[]): number {
    return counts.reduce((total, { count }) => total + count, 0);
}
