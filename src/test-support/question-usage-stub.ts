import { vi } from "vitest";
import { QuestionUsage } from "../questions/question-usage.interface";

export function unusedQuestionUsage(): QuestionUsage {
    return { isInQuiz: vi.fn().mockReturnValue(false), wasPlayed: vi.fn().mockReturnValue(false), isInActiveGame: vi.fn().mockReturnValue(false) };
}
