import { Clock } from "../common/clock.interface";
import { NotFoundError } from "../common/not-found-error";
import { paginate } from "../common/paginate";
import { Pagination } from "../common/pagination.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { UuidValidator } from "../common/uuid-validator.interface";
import { ActiveGameExistsError } from "./active-game-exists-error";
import { ConnectedBuzzers } from "./connected-buzzers.interface";
import { CreateGameInput } from "./create-game-input.interface";
import { GameAlreadyStartedError } from "./game-already-started-error";
import { GameId, gameIdOf } from "./game-id";
import { QuizId, quizIdOf } from "../quizzes/quiz-id";
import { GameMemory } from "./game-memory.interface";
import { GameRepository } from "./game-repository.interface";
import { GameRemoval } from "./game-removal.interface";
import { GameStartAnnouncer } from "./game-start-announcer.interface";
import { GameAbandonmentAnnouncer } from "./game-abandonment-announcer.interface";
import { GameCompletionAnnouncer } from "./game-completion-announcer.interface";
import { GameStatus } from "./game-status.interface";
import { GameService } from "./game-service.interface";
import { Game } from "./game.interface";
import { ListedGame } from "./listed-game.interface";
import { ImmutableFieldError } from "./immutable-field-error";
import { InvalidTransitionError } from "./invalid-transition-error";
import { InvalidUuidError } from "../common/invalid-uuid-error";
import { ParticipantNotFoundError } from "./participant-not-found-error";
import { namesOnceRenamed, renamesOf } from "./participant-renames";
import { rejectBadParticipants, rejectDuplicateNames } from "./participant-rules";
import { PatchGameInput } from "./patch-game-input.interface";
import { QuizExistenceChecker } from "./quiz-existence-checker.interface";
import { QuizNotFoundError } from "./quiz-not-found-error";
import { QuizSummaries } from "./quiz-summaries.interface";
import { StartedGame } from "./started-game.interface";
import { UpdateGameInput } from "./update-game-input.interface";

// The participants of a game in the order of the list of names, numbered from 1 (CA-10, CA-30).
function numbered(names: string[]): Game["participants"] {
    return names.map((name, index) => ({ order: index + 1, name }));
}

// Whether the list of names is the list of the participants of the game, name for name, in their order.
function sameNames(participants: Game["participants"], names: string[]): boolean {
    return participants.length === names.length && participants.every((participant, index) => participant.name === names[index]);
}

// A change of the participants of a game: the list the game has once it is written, and how to write it at the date given.
interface ParticipantsChange {
    participants: Game["participants"];
    write: (updatedAt: string) => void;
}

// The statuses of a game that no buzzer holds on a question: not started yet (no buzzer was told game_started) or finished.
const UNSTARTED_OR_FINISHED: GameStatus[] = ["PENDING", "COMPLETED", "IN_ERROR"];

function isAbandonable(status: GameStatus): boolean {
    return !UNSTARTED_OR_FINISHED.includes(status);
}

export class DefaultGameService implements GameService {
    constructor(private clock: Clock, private uuidGenerator: UuidGenerator, private gameRepository: GameRepository,
        private quizExistenceChecker: QuizExistenceChecker, private uuidValidator: UuidValidator, private connectedBuzzers: ConnectedBuzzers, private gameMemory: GameMemory,
        private quizSummaries: QuizSummaries, private gameStartAnnouncer: GameStartAnnouncer, private gameAbandonmentAnnouncer: GameAbandonmentAnnouncer,
        private gameCompletionAnnouncer: GameCompletionAnnouncer, private gameRemoval: GameRemoval) {
    }

    createGame(input: CreateGameInput): Game {
        const { participants } = input;
        const quizId = this.validQuizId(input.quiz_id);
        rejectBadParticipants(participants);
        this.rejectUnknownQuiz(quizId);

        const game: Game = {
            id: gameIdOf(this.uuidGenerator.generate()),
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
        const seated = game.participants.flatMap(participant => {
            const buzzer = buzzerOf(participant);
            return buzzer === undefined ? [] : [{ ...participant, sub: buzzer.sub }];
        });
        const quiz = this.quizSummaries.summaryOf(game.quiz_id);
        this.gameRepository.start(game.id, startedAt, seated.map(({ order, sub }) => ({ order, sub })));
        this.gameStartAnnouncer.announce({ quiz_name: quiz.name, question_count: quiz.question_count, player_count: game.participants.length },
            seated.map(({ sub, name }) => ({ sub, participant_name: name })));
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
            this.gameRepository.transition(game.id, "COMPLETED", updatedAt);
            void this.gameCompletionAnnouncer.announce(game.id);
            return { ...game, status: "COMPLETED", last_updated_at: updatedAt };
        }
        if (change !== undefined) {
            change.write(updatedAt);
            return { ...game, last_updated_at: updatedAt, participants: change.participants };
        }
        return game;
    }

    deleteGame(id: string): void {
        const gameId = this.validGameId(id);
        const status = this.gameRepository.getById(gameId)?.status;
        this.gameMemory.forgetGame(gameId);
        if (!this.gameRemoval.delete(gameId)) {
            throw new NotFoundError();
        }
        // A game started and not finished leaves the buzzers on its last question (CA-70); the others have nothing of it on a buzzer.
        if (status !== undefined && isAbandonable(status)) {
            this.gameAbandonmentAnnouncer.announce(gameId);
        }
    }

    getAll(page: number, limit: number): Pagination<ListedGame> {
        return paginate({ getAll: (pageAsked, limitAsked) => this.gameRepository.getAll(pageAsked, limitAsked).map(game => this.listed(game)), count: () => this.gameRepository.count() }, page, limit);
    }

    private listed(game: Game): ListedGame {
        return { ...game, quiz_name: this.quizSummaries.summaryOf(game.quiz_id).name };
    }

    private getStoredGame(id: string): Game {
        const game = this.gameRepository.getById(this.validGameId(id));
        if (game === undefined) {
            throw new NotFoundError();
        }
        return game;
    }

    // The quiz id is compared as written to that of the game, a malformed one included (CA-24).
    private rejectChangedQuiz(storedQuizId: string, quizId: string | undefined): void {
        if (quizId !== undefined && quizId !== storedQuizId) {
            throw new ImmutableFieldError();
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
        rejectBadParticipants(names);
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
        const renamed = renamesOf(entries);
        rejectDuplicateNames(namesOnceRenamed(game.participants, renamed));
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

    // The only places where an id given by a client becomes a GameId or a QuizId: once judged a UUID.
    private validGameId(id: string): GameId {
        this.rejectMalformedId(id);
        return gameIdOf(id);
    }

    private validQuizId(id: string): QuizId {
        this.rejectMalformedId(id);
        return quizIdOf(id);
    }

    private rejectMalformedId(id: string): void {
        if (!this.uuidValidator.validate(id)) {
            throw new InvalidUuidError();
        }
    }

    private rejectUnknownQuiz(quizId: QuizId): void {
        if (!this.quizExistenceChecker.exists(quizId)) {
            throw new QuizNotFoundError();
        }
    }
}
