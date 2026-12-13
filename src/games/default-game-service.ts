import { Clock } from "../common/clock.interface";
import { isJsonObject, isPresent } from "../common/find-body-refusal";
import { NotFoundError } from "../common/not-found-error";
import { paginate } from "../common/paginate";
import { Pagination } from "../common/pagination.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { ActiveGameExistsError } from "./active-game-exists-error";
import { ConnectedBuzzers } from "./connected-buzzers.interface";
import { CreateGameInput } from "./create-game-input.interface";
import { GameAlreadyStartedError } from "./game-already-started-error";
import { GameMemory } from "./game-memory.interface";
import { GameRepository } from "./game-repository.interface";
import { GameStartAnnouncer } from "./game-start-announcer.interface";
import { GameStatus } from "./game-status.interface";
import { GameService } from "./game-service.interface";
import { Game } from "./game.interface";
import { ImmutableFieldError } from "./immutable-field-error";
import { InvalidTransitionError } from "./invalid-transition-error";
import { InvalidUuidError } from "./invalid-uuid-error";
import { ParticipantNotFoundError } from "./participant-not-found-error";
import { PatchGameInput } from "./patch-game-input.interface";
import { QuizExistenceChecker } from "./quiz-existence-checker.interface";
import { QuizNotFoundError } from "./quiz-not-found-error";
import { QuizSummaries } from "./quiz-summaries.interface";
import { StartedGame } from "./started-game.interface";
import { UpdateGameInput } from "./update-game-input.interface";
import { ValidationError } from "./validation-error";

const MIN_PARTICIPANTS = 1;
const MAX_PARTICIPANTS = 10;
const MAX_NAME_LENGTH = 50;
const NOT_A_RENAME = "Participant must be an object with an order and a name.";

// The participants of a game in the order of the list of names, numbered from 1 (CA-10, CA-30).
function numbered(names: string[]): Game["participants"] {
    return names.map((name, index) => ({ order: index + 1, name }));
}

// Whether the list of names is the list of the participants of the game, name for name, in their order.
function sameNames(participants: Game["participants"], names: string[]): boolean {
    return participants.length === names.length && participants.every((participant, index) => participant.name === names[index]);
}

// The names of the participants once those given are renamed, by the order of the game, then the orders the game does not have in the order given.
function namesOnceRenamed(participants: Game["participants"], renamed: Game["participants"]): string[] {
    const names = new Map(participants.map(participant => [participant.order, participant.name]));
    renamed.forEach(rename => names.set(rename.order, rename.name));
    return [...names.values()];
}

// The first value that appears again, in the order of the list; undefined when each appears once.
function firstRepeated<T>(values: T[]): T | undefined {
    return values.find((value, index) => values.indexOf(value) < index);
}

// An object of an order and a name, nothing else, once the type of its fields is judged.
function isRename(entry: Record<string, unknown>): entry is Record<string, unknown> & Game["participants"][number] {
    return Object.keys(entry).length === 2 && isPresent(entry.order) && isPresent(entry.name);
}

// A change of the participants of a game: the list the game has once it is written, and how to write it at the date given.
interface ParticipantsChange {
    participants: Game["participants"];
    write: (updatedAt: string) => void;
}

export class DefaultGameService implements GameService {
    constructor(private clock: Clock, private uuidGenerator: UuidGenerator, private gameRepository: GameRepository,
        private quizExistenceChecker: QuizExistenceChecker, private uuidValidator: UuidValidator, private connectedBuzzers: ConnectedBuzzers, private gameMemory: GameMemory,
        private quizSummaries: QuizSummaries, private gameStartAnnouncer: GameStartAnnouncer) {
    }

    createGame(input: CreateGameInput): Game {
        const { quiz_id: quizId, participants } = input;
        this.rejectMalformedId(quizId);
        this.rejectBadParticipants(participants);
        this.rejectUnknownQuiz(quizId);

        const game: Game = {
            id: this.uuidGenerator.generate(),
            quiz_id: quizId,
            status: "PENDING",
            created_at: this.clock.now().toISOString(),
            last_updated_at: null,
            participants: numbered(participants)
        };

        if (!this.gameRepository.insertIfNoActiveGame(game)) {
            throw new ActiveGameExistsError();
        }
        return game;
    }

    getGameById(id: string): Game {
        return this.getStoredGame(id);
    }

    startGame(id: string): StartedGame {
        const game = this.getStoredGame(id);
        if (game.status !== "PENDING") {
            throw new InvalidTransitionError(game.status, "OPEN");
        }
        const startedAt = this.clock.now().toISOString();
        const buzzers = this.connectedBuzzers.inConnectionOrder();
        const buzzerOf = (participant: { order: number }) => buzzers[participant.order - 1];
        const assignments = game.participants.flatMap(participant => {
            const buzzer = buzzerOf(participant);
            return buzzer === undefined ? [] : [{ order: participant.order, sub: buzzer.sub }];
        });
        const quiz = this.quizSummaries.summaryOf(game.quiz_id);
        this.gameRepository.start(id, startedAt, assignments);
        this.gameStartAnnouncer.announce({ quiz_name: quiz.name, question_count: quiz.question_count, player_count: game.participants.length });
        return {
            ...game, status: "OPEN", last_updated_at: startedAt,
            participants: game.participants.map(participant => ({ ...participant, buzzer_username: buzzerOf(participant)?.username ?? null }))
        };
    }

    // The PUT: the list given replaces that of the game (CA-22, CA-30).
    updateGame(id: string, input: UpdateGameInput): Game {
        return this.applyUpdate(id, input, game => this.replacementOf(game, input.participants));
    }

    // The PATCH: each participant given is renamed by its order (CA-37).
    patchGame(id: string, input: PatchGameInput): Game {
        return this.applyUpdate(id, input, game => this.renamingOf(game, input.participants));
    }

    // The only transition a client asks for is OPEN to COMPLETED; the others (CA-25 to CA-29, CA-42) are not in the machine. Only a PENDING game takes other
    // participants (decision #223). Every check is made before any write.
    private applyUpdate(id: string, input: { quiz_id?: string, status?: string }, participantsChangeOf: (game: Game) => ParticipantsChange | undefined): Game {
        const game = this.getStoredGame(id);
        this.rejectChangedQuiz(game.quiz_id, input.quiz_id);
        this.rejectForbiddenTransition(game.status, input.status);
        const change = participantsChangeOf(game);
        if (change !== undefined && game.status !== "PENDING") {
            throw new GameAlreadyStartedError();
        }
        const updatedAt = this.clock.now().toISOString();
        if (input.status !== undefined) {
            // The transition passed only on an OPEN game: the participants are not changed there.
            this.gameRepository.transition(id, "COMPLETED", updatedAt);
            return { ...game, status: "COMPLETED", last_updated_at: updatedAt };
        }
        if (change !== undefined) {
            change.write(updatedAt);
            return { ...game, last_updated_at: updatedAt, participants: change.participants };
        }
        return game;
    }

    deleteGame(id: string): void {
        this.rejectMalformedId(id);
        this.gameMemory.forgetGame(id);
        if (!this.gameRepository.delete(id)) {
            throw new NotFoundError();
        }
    }

    getAll(page: number, limit: number): Pagination<Game> {
        return paginate(this.gameRepository, page, limit);
    }

    private getStoredGame(id: string): Game {
        this.rejectMalformedId(id);
        const game = this.gameRepository.getById(id);
        if (game === undefined) {
            throw new NotFoundError();
        }
        return game;
    }

    // The quiz id is compared as written to that of the game, a malformed one included (CA-24).
    private rejectChangedQuiz(storedQuizId: string, quizId: string | undefined): void {
        if (quizId !== undefined && quizId !== storedQuizId) {
            throw new ImmutableFieldError("quiz_id");
        }
    }

    private rejectForbiddenTransition(current: GameStatus, target: string | undefined): void {
        if (target !== undefined && (current !== "OPEN" || target !== "COMPLETED")) {
            throw new InvalidTransitionError(current, target);
        }
    }

    // The new list of the game, undefined when no list is given or when it is the stored one. The list follows the rules of the creation.
    private replacementOf(game: Game, names: string[] | undefined): ParticipantsChange | undefined {
        if (names === undefined) {
            return undefined;
        }
        this.rejectBadParticipants(names);
        if (sameNames(game.participants, names)) {
            return undefined;
        }
        const participants = numbered(names);
        return { participants, write: updatedAt => this.gameRepository.replaceParticipants(game.id, participants, updatedAt) };
    }

    // The participants of the game once those given are renamed, undefined when none is given or when each has the name given.
    private renamingOf(game: Game, entries: unknown[] | undefined): ParticipantsChange | undefined {
        if (entries === undefined) {
            return undefined;
        }
        const renamed = this.renamesOf(entries);
        this.rejectDuplicateNames(namesOnceRenamed(game.participants, renamed));
        const storedNames = new Map(game.participants.map(participant => [participant.order, participant.name]));
        const absent = renamed.find(rename => !storedNames.has(rename.order));
        if (absent !== undefined) {
            throw new ParticipantNotFoundError(absent.order);
        }
        const changed = renamed.filter(rename => storedNames.get(rename.order) !== rename.name);
        if (changed.length === 0) {
            return undefined;
        }
        const participants = game.participants.map(participant => changed.find(rename => rename.order === participant.order) ?? participant);
        return { participants, write: updatedAt => this.gameRepository.renameParticipants(game.id, changed, updatedAt) };
    }

    // The participants given, each an object of an order and a name, nothing else; a mistyped field is judged before a missing or an unknown one (decision #10).
    private renamesOf(entries: unknown[]): Game["participants"] {
        if (entries.length === 0) {
            throw new ValidationError("Game participants must contain at least one entry.");
        }
        if (!entries.every(isJsonObject)) {
            throw new ValidationError(NOT_A_RENAME);
        }
        this.rejectBadOrders(entries);
        this.rejectBadNames(entries.map(entry => entry.name).filter(isPresent));
        if (!entries.every(isRename)) {
            throw new ValidationError(NOT_A_RENAME);
        }
        const repeated = firstRepeated(entries.map(entry => entry.order));
        if (repeated !== undefined) {
            throw new ValidationError(`Participant order ${repeated} is not unique.`);
        }
        return entries;
    }

    // An order given is an integer from 1 to 10 (CA-39), the bound of the participants of a game.
    private rejectBadOrders(entries: Record<string, unknown>[]): void {
        if (entries.some(entry => isPresent(entry.order) && (!Number.isInteger(entry.order) || (entry.order as number) < 1 || (entry.order as number) > MAX_PARTICIPANTS))) {
            throw new ValidationError(`Participant order must be an integer from 1 to ${MAX_PARTICIPANTS}.`);
        }
    }

    private rejectMalformedId(id: string): void {
        if (!this.uuidValidator.validate(id)) {
            throw new InvalidUuidError();
        }
    }

    // The rules of a list of participants, the same at the creation and at the replacement (CA-8, CA-9, CA-9a, CA-31).
    private rejectBadParticipants(participants: string[]): void {
        this.rejectBadParticipantCount(participants);
        this.rejectBadNames(participants);
        this.rejectDuplicateNames(participants);
    }

    private rejectBadParticipantCount(participants: string[]): void {
        if (participants.length < MIN_PARTICIPANTS || participants.length > MAX_PARTICIPANTS) {
            throw new ValidationError(`Game participants must contain ${MIN_PARTICIPANTS} to ${MAX_PARTICIPANTS} entries.`);
        }
    }

    // The names come from a request body: the type of the array says string[], not what its entries are.
    private rejectBadNames(participants: unknown[]): void {
        if (participants.some(name => typeof name !== "string" || [...name].length < 1 || [...name].length > MAX_NAME_LENGTH)) {
            throw new ValidationError(`Participant name must be a string of 1 to ${MAX_NAME_LENGTH} characters.`);
        }
    }

    private rejectDuplicateNames(participants: string[]): void {
        const repeated = firstRepeated(participants);
        if (repeated !== undefined) {
            throw new ValidationError(`Participant name "${repeated}" is not unique.`);
        }
    }

    private rejectUnknownQuiz(quizId: string): void {
        if (!this.quizExistenceChecker.exists(quizId)) {
            throw new QuizNotFoundError();
        }
    }
}
