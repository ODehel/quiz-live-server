export class QuestionNotFoundError extends Error {
    constructor(readonly questionId: string) {
        super(questionId);
    }
}
