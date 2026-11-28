import { Clock } from "../common/clock.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { QuestionExistenceChecker } from "./question-existence-checker.interface";
import { QuizRepository } from "./quiz-repository.interface";
import { Quiz } from "./quiz.interface";

export class DefaultQuizService {
    constructor(private clock: Clock, private uuidGenerator: UuidGenerator, private quizRepository: QuizRepository,
        private questionExistenceChecker: QuestionExistenceChecker, private uuidValidator: UuidValidator) {
    }

    createQuiz(input: CreateQuizInput): CreatedQuiz {
        const quiz: Quiz = {
            id: this.uuidGenerator.generate(),
            name: this.trimBlanks(input.name),
            question_ids: input.question_ids,
            created_at: this.clock.now().toISOString(),
            last_updated_at: null
        };

        this.quizRepository.insert(quiz);

        return { id: quiz.id, name: quiz.name, question_count: quiz.question_ids.length, created_at: quiz.created_at, last_updated_at: quiz.last_updated_at };
    }

    private trimBlanks(name: string): string {
        return name.trim().replace(/\s+/g, ' ');
    }
}
