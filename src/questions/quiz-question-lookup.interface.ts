export interface QuizQuestionLookup {
    // Whether at least one quiz holds the question.
    containsQuestion(questionId: string): boolean;
}
