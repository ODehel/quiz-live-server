export interface QuestionUsage {
    isInQuiz(questionId: string): boolean;
    hasAnswers(questionId: string): boolean;
}
