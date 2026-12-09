import { NotFoundError } from "../common/not-found-error";
import { QuestionRepository } from "../questions/question-repository.interface";
import { QuizRepository } from "../quizzes/quiz-repository.interface";
import { QuizQuestion, QuizQuestions } from "./quiz-questions.interface";

export class RepositoryQuizQuestions implements QuizQuestions {
    constructor(private readonly quizRepository: QuizRepository, private readonly questionRepository: QuestionRepository) {
    }

    hasQuestionAt(quizId: string, index: number): boolean {
        return this.questionIdAt(quizId, index) !== undefined;
    }

    questionAt(quizId: string, index: number): QuizQuestion {
        const questionId = this.questionIdAt(quizId, index);
        const question = questionId === undefined ? undefined : this.questionRepository.getById(questionId);
        if (question === undefined) {
            throw new NotFoundError();
        }
        return {
            id: question.id, type: question.type, title: question.title, time_limit: question.time_limit, choices: question.type === "MCQ" ? question.choices : [],
            correct_answer: question.correct_answer, points: question.points, image_path: question.image_path, audio_path: question.audio_path
        };
    }

    // The id of the question at that place in the order of the quiz; undefined when the quiz or that place does not exist.
    private questionIdAt(quizId: string, index: number): string | undefined {
        return this.quizRepository.getById(quizId)?.question_ids[index];
    }
}
