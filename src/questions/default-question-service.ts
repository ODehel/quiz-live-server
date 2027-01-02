import { Clock } from "../common/clock.interface";
import { NotFoundError } from "../common/not-found-error";
import { paginate } from "../common/paginate";
import { Pagination } from "../common/pagination.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { BaseQuestion } from "./base-question.interface";
import { ConflictError } from "../common/conflict-error";
import { CreateMcqInput } from "./create-mcq-input.interface";
import { CreateSpeedInput } from "./create-speed-input.interface";
import { InvalidThemeError } from "./invalid-theme-error";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { UuidValidator } from "../common/uuid-validator.interface";
import { ThemeIdRule } from "./theme-id-rule";
import { questionIdOf } from "./question-id";
import { readQuestionFilter } from "./read-question-filter";
import { QuestionBeingPlayedError } from "./question-being-played-error";
import { QuestionInGameError } from "./question-in-game-error";
import { QuestionInQuizError } from "./question-in-quiz-error";
import { QuestionMediaRemover } from "./question-media-remover.interface";
import { QuestionUsage } from "./question-usage.interface";
import { QuestionFilterQuery } from "./question-filter.interface";
import { QuestionRepository } from "./question-repository.interface";
import { QuestionService } from "./question-service.interface";
import { Question } from "./question.interface";
import { ThemeExistenceChecker } from "./theme-existence-checker.interface";
import { TypeChangeNotAllowedError } from "./type-change-not-allowed-error";
import { UnknownFieldsError } from "./unknown-fields-error";
import { ValidationError } from "../common/validation-error";

const CHOICES_COUNT = 4;
const SHORT_TEXT_MIN_LENGTH = 1;
const SHORT_TEXT_MAX_LENGTH = 40;
const PATCH_FIELDS = ["theme_id", "title", "correct_answer", "choices", "level", "time_limit", "points"];
const UPDATE_ALLOWED_FIELDS = ["id", "type", ...PATCH_FIELDS];
const UPDATE_REQUIRED_MCQ_FIELDS = PATCH_FIELDS;
const UPDATE_REQUIRED_SPEED_FIELDS = PATCH_FIELDS.filter(field => field !== "choices");

export type CreateQuestionInput = CreateMcqInput | CreateSpeedInput;

export class DefaultQuestionService implements QuestionService {
    private themeIdRule: ThemeIdRule;

    constructor(private clock: Clock, private uuidGenerator: UuidGenerator, private questionRepository: QuestionRepository, themeExistenceChecker: ThemeExistenceChecker, uuidValidator: UuidValidator, private questionUsage: QuestionUsage, private mediaRemover: QuestionMediaRemover) {
        this.themeIdRule = new ThemeIdRule(uuidValidator, themeExistenceChecker);
    }

    createQuestion(input: CreateQuestionInput): Question {
        this.rejectMalformedThemeId(input);

        this.rejectInvalidType(input);

        this.rejectChoicesOnSpeed(input);

        const { title, correctAnswer: trimmedCorrectAnswer } = this.validateFields(input);

        this.rejectUnknownTheme(input);

        if (this.questionRepository.getByTitle(title) !== undefined) {
            throw new ConflictError();
        }

        const base: BaseQuestion = {
            id: questionIdOf(this.uuidGenerator.generate()),
            theme_id: input.theme_id,
            title: title,
            correct_answer: trimmedCorrectAnswer,
            level: input.level,
            time_limit: input.time_limit,
            points: input.points,
            image_path: null,
            audio_path: null,
            created_at: this.clock.now().toISOString(),
            last_updated_at: null
        };

        const question: Question =
            input.type === "MCQ"
                ? { ...base, type: "MCQ", choices: input.choices.map(c => c.trim()) }
                : { ...base, type: "SPEED" };

        this.questionRepository.insert(question);

        return question;
    }

    updateQuestion(id: string, input: CreateQuestionInput): Question {
        this.rejectInvalidType(input);

        this.rejectUnknownFields(input);

        this.rejectMissingFields(input);

        this.rejectMalformedThemeId(input);

        const { title, correctAnswer } = this.validateFields(input);

        const existing = this.getExistingQuestion(id);

        if (input.type !== existing.type) {
            throw new TypeChangeNotAllowedError();
        }

        this.rejectChoicesOnSpeed(input);

        this.rejectUnknownTheme(input);

        const sameTitle = this.questionRepository.getByTitle(title);

        if (sameTitle !== undefined && sameTitle.id !== id) {
            throw new ConflictError();
        }

        if (this.carriesTheStoredData(input, existing, title, correctAnswer)) {
            return existing;
        }

        if (this.questionUsage.isInActiveGame(existing.id)) {
            throw new QuestionBeingPlayedError();
        }

        const updatedFields = {
            theme_id: input.theme_id,
            title: title,
            correct_answer: correctAnswer,
            level: input.level,
            time_limit: input.time_limit,
            points: input.points,
            last_updated_at: this.clock.now().toISOString()
        };

        const updated: Question =
            input.type === "MCQ"
                ? { ...existing, ...updatedFields, type: "MCQ", choices: input.choices.map(c => c.trim()) }
                : { ...existing, ...updatedFields, type: "SPEED" };

        this.questionRepository.update(updated);

        return updated;
    }

    patchQuestion(id: string, fields: Record<string, unknown>): Question {
        this.rejectUnpatchableFields(fields);

        const existing = this.getExistingQuestion(id);
        const stored = Object.fromEntries(["type", ...PATCH_FIELDS].filter(field => field in existing).map(field => [field, existing[field as keyof Question]]));

        return this.updateQuestion(id, { ...stored, ...fields } as unknown as CreateQuestionInput);
    }

    getQuestionById(id: string): Question {
        return this.getExistingQuestion(id);
    }

    getAll(page: number, limit: number, query: QuestionFilterQuery): Pagination<Question> {
        const filter = readQuestionFilter(query, this.themeIdRule);
        return paginate({ getAll: (pageAsked, limitAsked) => this.questionRepository.getAll(pageAsked, limitAsked, filter), count: () => this.questionRepository.count(filter) }, page, limit);
    }

    async deleteQuestion(id: string): Promise<void> {
        const question = this.getExistingQuestion(id);

        if (this.questionUsage.isInQuiz(question.id)) {
            throw new QuestionInQuizError();
        }

        if (this.questionUsage.wasPlayed(question.id)) {
            throw new QuestionInGameError();
        }

        this.questionRepository.delete(question.id);

        await this.mediaRemover.removeMediaOf(question);
    }

    private getExistingQuestion(id: string): Question {
        const question = this.questionRepository.getById(questionIdOf(id));

        if (question === undefined) {
            throw new NotFoundError();
        }

        return question;
    }

    private carriesTheStoredData(input: CreateQuestionInput, existing: Question, title: string, correctAnswer: string): boolean {
        return input.theme_id === existing.theme_id
            && title === existing.title
            && correctAnswer === existing.correct_answer
            && input.level === existing.level
            && input.time_limit === existing.time_limit
            && input.points === existing.points
            && this.hasTheStoredChoices(input, existing);
    }

    private hasTheStoredChoices(input: CreateQuestionInput, existing: Question): boolean {
        // No length comparison: validateChoices has already required exactly CHOICES_COUNT choices, as the stored question has.
        return input.type !== "MCQ" || existing.type !== "MCQ"
            || input.choices.every((choice, index) => choice.trim() === existing.choices[index]);
    }

    private rejectInvalidType(input: CreateQuestionInput): void {
        if (input.type !== "MCQ" && input.type !== "SPEED") {
            throw new ValidationError("Question type must be MCQ or SPEED.");
        }
    }

    private rejectUnknownFields(input: CreateQuestionInput): void {
        const unknownFields = Object.keys(input).filter(field => !UPDATE_ALLOWED_FIELDS.includes(field));
        if (unknownFields.length > 0) {
            throw new UnknownFieldsError(unknownFields);
        }
    }

    // What a patch cannot carry, judged before the question is read: a field outside the patchable ones, a type (even the stored one), a null field.
    private rejectUnpatchableFields(fields: Record<string, unknown>): void {
        const unknownFields = Object.keys(fields).filter(field => field !== "type" && !PATCH_FIELDS.includes(field));
        if (unknownFields.length > 0) {
            throw new UnknownFieldsError(unknownFields);
        }

        if ("type" in fields) {
            throw new TypeChangeNotAllowedError();
        }

        const nullField = PATCH_FIELDS.find(field => fields[field] === null);
        if (nullField !== undefined) {
            throw new ValidationError(`Question ${nullField} must not be null.`);
        }
    }

    private rejectMissingFields(input: CreateQuestionInput): void {
        const required = input.type === "MCQ" ? UPDATE_REQUIRED_MCQ_FIELDS : UPDATE_REQUIRED_SPEED_FIELDS;
        const record = input as unknown as Record<string, unknown>;
        const missing = required.find(field => record[field] === undefined || record[field] === null);
        if (missing !== undefined) {
            throw new ValidationError(`Question ${missing} is required.`);
        }
    }

    private rejectMalformedThemeId(input: CreateQuestionInput): void {
        if (!this.themeIdRule.isWellFormed(input.theme_id)) {
            throw new InvalidUuidError();
        }
    }

    private rejectUnknownTheme(input: CreateQuestionInput): void {
        if (!this.themeIdRule.isKnown(input.theme_id)) {
            throw new InvalidThemeError();
        }
    }

    private rejectChoicesOnSpeed(input: CreateQuestionInput): void {
        if (input.type === "SPEED" && "choices" in input) {
            throw new ValidationError("Question choices must be absent for a SPEED question.");
        }
    }

    private normalizeTitle(title: string): string {
        return title.trim().replace(/ +/g, " ");
    }

    private validateTitle(title: string): string {
        if (title.length < 10) {
            throw new ValidationError("Question title must be at least 10 characters long.");
        }
        if (title.length > 250) {
            throw new ValidationError("Question title must be at most 250 characters long.");
        }
        if (!/^\p{Lu}/u.test(title)) {
            throw new ValidationError("Question title must start with an uppercase letter.");
        }

        return title;
    }

    private rejectInvalidFieldTypes(input: CreateQuestionInput): void {
        if (typeof input.correct_answer !== "string") {
            throw new ValidationError("Question correct_answer must be a string.");
        }

        if (input.type === "MCQ") {
            if (!Array.isArray(input.choices)) {
                throw new ValidationError("Question choices must be an array.");
            }
            if (input.choices.some(c => typeof c !== "string")) {
                throw new ValidationError("Question choices must contain only strings.");
            }
        }

        if (typeof input.title !== "string") {
            throw new ValidationError("Question title must be a string.");
        }
    }

    private validateFields(input: CreateQuestionInput): { title: string, correctAnswer: string } {
        this.rejectInvalidFieldTypes(input);

        const title = this.validateTitle(this.normalizeTitle(input.title));

        const correctAnswer = this.validateAnswers(input);

        this.validateIntegerRange("level", input.level, 1, 5);
        this.validateIntegerRange("time_limit", input.time_limit, 5, 60, " seconds");
        this.validateIntegerRange("points", input.points, 1, 50);

        return { title, correctAnswer };
    }

    private validateAnswers(input: CreateQuestionInput): string {
        const trimmedCorrectAnswer = input.correct_answer.trim();
        if (input.type === "SPEED") {
            if (this.isInvalidShortTextLength(trimmedCorrectAnswer)) {
                throw new ValidationError(`Question correct_answer must be between ${SHORT_TEXT_MIN_LENGTH} and ${SHORT_TEXT_MAX_LENGTH} characters.`);
            }
        } else {
            const trimmedChoices = input.choices.map(c => c.trim());
            this.validateChoices(trimmedChoices);

            if (trimmedChoices.every(c => c.toLowerCase() !== trimmedCorrectAnswer.toLowerCase())) {
                throw new ValidationError("Question correct_answer must match one of the choices (case-insensitive).");
            }
        }

        return trimmedCorrectAnswer;
    }

    private validateChoices(choices: string[]): void {
        if (choices.length !== CHOICES_COUNT) {
            throw new ValidationError(`Question choices must contain exactly ${CHOICES_COUNT} entries.`);
        }
        if (choices.some(c => this.isInvalidShortTextLength(c))) {
            throw new ValidationError(`Question choices must each be between ${SHORT_TEXT_MIN_LENGTH} and ${SHORT_TEXT_MAX_LENGTH} characters.`);
        }
        if (new Set(choices.map(c => c.toLowerCase())).size !== choices.length) {
            throw new ValidationError("Question choices must be distinct (case-insensitive).");
        }
    }

    private isInvalidShortTextLength(value: string): boolean {
        return value.length < SHORT_TEXT_MIN_LENGTH || value.length > SHORT_TEXT_MAX_LENGTH;
    }

    private isOutOfRangeOrNotInteger(value: number, min: number, max: number): boolean {
        return !Number.isInteger(value) || value < min || value > max;
    }

    private validateIntegerRange(field: string, value: number, min: number, max: number, suffix: string = ""): void {
        if (this.isOutOfRangeOrNotInteger(value, min, max)) {
            throw new ValidationError(`Question ${field} must be an integer between ${min} and ${max}${suffix}.`);
        }
    }
}
