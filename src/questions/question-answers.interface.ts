export interface QuestionAnswers {
    // Whether at least one answer is recorded for the question, in any game.
    hasAnswerFor(questionId: string): boolean;
}
