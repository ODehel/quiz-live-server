import { Clock } from "../common/clock.interface";
import { Transaction } from "../common/transaction.interface";
import { normalizeName } from "../common/normalize-name";
import { NotFoundError } from "../common/not-found-error";
import { paginate } from "../common/paginate";
import { Pagination } from "../common/pagination.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { QuestionId, questionIdOf } from "../questions/question-id";
import { CreateQuizInput } from "./create-quiz-input.interface";
import { CreatedQuiz } from "./created-quiz.interface";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { QuestionNotFoundError } from "./question-not-found-error";
import { QuestionExistenceChecker } from "./question-existence-checker.interface";
import { QuizId, quizIdOf } from "./quiz-id";
import { QuizGames } from "./quiz-games.interface";
import { QuizAlreadyExistsError } from "./quiz-already-exists-error";
import { QuizBeingPlayedError } from "./quiz-being-played-error";
import { QuizInUseError } from "./quiz-in-use-error";
import { QuizListItem } from "./quiz-list-item.interface";
import { QuizRepository } from "./quiz-repository.interface";
import { QuizService } from "./quiz-service.interface";
import { Quiz } from "./quiz.interface";
import { ValidationError } from "../common/validation-error";

const MIN_QUESTIONS = 10;

export class DefaultQuizService implements QuizService {
    constructor(private clock: Clock, private uuidGenerator: UuidGenerator, private quizRepository: QuizRepository,
        private questionExistenceChecker: QuestionExistenceChecker, private uuidValidator: UuidValidator,
        private readonly quizGames: QuizGames, private readonly transaction: Transaction) {
    }

    createQuiz(input: CreateQuizInput): CreatedQuiz {
        const { name, questionIds } = this.validate(input);
        this.rejectUnknownQuestion(questionIds);
        const id = quizIdOf(this.uuidGenerator.generate());
        this.rejectTakenName(name, id);

        const quiz: Quiz = {
            id: id,
            name: name,
            question_ids: questionIds,
            created_at: this.clock.now().toISOString(),
            last_updated_at: null
        };

        this.quizRepository.insert(quiz);

        return this.summarise(quiz);
    }

    updateQuiz(id: QuizId, input: CreateQuizInput): CreatedQuiz {
        const { name, questionIds } = this.validate(input);
        const stored = this.getQuizById(id);
        this.rejectUnknownQuestion(questionIds);
        if (this.isRepeatedBy(stored, name, questionIds)) {
            return this.summarise(stored);
        }
        this.rejectTakenName(name, stored.id);
        this.rejectUpdateOfQuizBeingPlayed(stored.id);

        const quiz: Quiz = {
            id: stored.id,
            name: name,
            question_ids: questionIds,
            created_at: stored.created_at,
            last_updated_at: this.clock.now().toISOString()
        };

        this.quizRepository.update(quiz);

        return this.summarise(quiz);
    }

    // A quiz that was played is hidden, not removed: the results of its games are read from its questions (US-013).
    deleteQuiz(id: QuizId): void {
        const quiz = this.getQuizById(id);
        this.transaction.run(() => {
            this.rejectQuizOfActiveGame(quiz.id);
            if (this.quizGames.hasGameOf(quiz.id)) {
                this.quizRepository.hide(quiz.id);
            } else {
                this.quizRepository.delete(quiz.id);
            }
        });
    }

    getQuizById(id: QuizId): Quiz {
        const quiz = this.quizRepository.getById(id);
        if (quiz === undefined) {
            throw new NotFoundError();
        }
        return quiz;
    }

    getAll(page: number, limit: number, name: string): Pagination<QuizListItem> {
        return paginate({ getAll: (pageAsked, limitAsked) => this.quizRepository.getAll(pageAsked, limitAsked, name), count: () => this.quizRepository.count(name) }, page, limit);
    }

    // The rules of a quiz name and of its questions, in the order of the creation (ranks 8 to 11 of the POST, 10 to 13 of the PUT).
    private validate(input: CreateQuizInput): { name: string, questionIds: QuestionId[] } {
        const name = this.formatName(input.name);
        this.rejectTooFewQuestions(input.question_ids);
        this.rejectDuplicates(input.question_ids);
        return { name, questionIds: this.validQuestionIds(input.question_ids) };
    }

    // Same name, to the case, and same questions in the same order, as received.
    private isRepeatedBy(stored: Quiz, name: string, questionIds: QuestionId[]): boolean {
        return stored.name === name && stored.question_ids.length === questionIds.length && stored.question_ids.every((id, rank) => id === questionIds[rank]);
    }

    private summarise(quiz: Quiz): CreatedQuiz {
        return { id: quiz.id, name: quiz.name, question_count: quiz.question_ids.length, created_at: quiz.created_at, last_updated_at: quiz.last_updated_at };
    }

    private rejectTooFewQuestions(questionIds: string[]): void {
        if (questionIds.length < MIN_QUESTIONS) {
            throw new ValidationError(`Quiz question_ids must contain at least ${MIN_QUESTIONS} entries.`);
        }
    }

    private rejectDuplicates(questionIds: string[]): void {
        if (new Set(questionIds).size !== questionIds.length) {
            throw new ValidationError("Quiz question_ids must not contain duplicates.");
        }
    }

    // The only place where the ids given by a client become QuestionIds: once judged UUIDs. They come from a request body: the type of the array says string[], not what its entries are.
    private validQuestionIds(questionIds: unknown[]): QuestionId[] {
        if (questionIds.some(id => typeof id !== "string" || !this.uuidValidator.validate(id))) {
            throw new InvalidUuidError();
        }
        return (questionIds as string[]).map(id => questionIdOf(id));
    }

    private rejectUnknownQuestion(questionIds: QuestionId[]): void {
        const unknownId = questionIds.find(id => !this.questionExistenceChecker.exists(id));
        if (unknownId !== undefined) {
            throw new QuestionNotFoundError(unknownId);
        }
    }

    private rejectQuizOfActiveGame(quizId: QuizId): void {
        if (this.quizGames.hasActiveGameOf(quizId)) {
            throw new QuizInUseError();
        }
    }

    private rejectUpdateOfQuizBeingPlayed(quizId: QuizId): void {
        if (this.quizGames.hasActiveGameOf(quizId)) {
            throw new QuizBeingPlayedError();
        }
    }

    private rejectTakenName(name: string, quizId: QuizId): void {
        if (this.quizRepository.isNameTaken(name, quizId)) {
            throw new QuizAlreadyExistsError();
        }
    }

    private formatName(name: string): string {
        const trimmedName = normalizeName(name);
        if (!/^[\p{Lu}][\p{L}\p{N} '-]{1,38}[\p{L}\p{N}]$/u.test(trimmedName)) {
            throw new ValidationError("Quiz name must be 3 to 40 characters, start with an uppercase letter, end with a letter or digit, and contain only letters, digits, spaces, apostrophes and hyphens.");
        }
        return trimmedName;
    }
}
