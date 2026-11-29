import { Clock } from "../common/clock.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { ConnectedBuzzers } from "./connected-buzzers.interface";
import { AnswerIgnoredReason, AnswerRecording, ChoicesRevelation, GamePilot, QuestionCorrection, TitleAnnouncement } from "./game-pilot.interface";
import { ActiveGame, GamePilotRepository, QuestionResult } from "./game-pilot-repository.interface";
import { GameStatus } from "./game-status.interface";
import { correctAnswerOf, isAnswerValue, QuestionAnswers } from "./question-answers";
import { QuizQuestion, QuizQuestions } from "./quiz-questions.interface";

export class DefaultGamePilot implements GamePilot {
    private question: QuestionAnswers | undefined;

    constructor(private readonly clock: Clock, private readonly games: GamePilotRepository, private readonly quizQuestions: QuizQuestions,
        private readonly connectedBuzzers: ConnectedBuzzers, private readonly uuids: UuidGenerator) {
    }

    announceTitle(): TitleAnnouncement {
        const game = this.activeGameIn("OPEN");
        if (game === undefined) {
            return { kind: "invalid_state" };
        }
        const { title, time_limit } = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        this.games.transition(game.id, "QUESTION_TITLE", this.clock.now().toISOString());
        return { kind: "announced", question: { question_index: game.current_question_index, question_type: "MCQ", title, time_limit } };
    }

    revealChoices(): ChoicesRevelation {
        const game = this.activeGameIn("QUESTION_TITLE");
        if (game === undefined) {
            return { kind: "invalid_state" };
        }
        const { choices, time_limit } = this.quizQuestions.questionAt(game.quiz_id, game.current_question_index);
        const now = this.clock.now();
        const startedAt = now.toISOString();
        this.games.transition(game.id, "QUESTION_OPEN", startedAt);
        this.question = new QuestionAnswers(now);
        return { kind: "revealed", question: { question_index: game.current_question_index, choices, started_at: startedAt, time_limit } };
    }

    recordAnswer(sub: string, value: unknown): AnswerRecording {
        const game = this.games.getActive();
        const question = this.question;
        if (game?.status !== "QUESTION_OPEN" || question === undefined) {
            return ignored("INVALID_STATE", game, null);
        }
        const participant = this.games.participantOfBuzzer(game.id, sub);
        if (participant === undefined) {
            return ignored("UNKNOWN_PARTICIPANT", game, null);
        }
        if (!isAnswerValue(value)) {
            return ignored("INVALID_VALUE", game, participant.order);
        }
        if (question.isExpired()) {
            return ignored("TIMER_EXPIRED", game, participant.order);
        }
        if (question.hasAnswered(participant.order)) {
            return ignored("DUPLICATE_ANSWER", game, participant.order);
        }
        const timeMs = question.elapsedAt(this.clock.now());
        question.recordAnswerOf(participant.order, value, timeMs);
        return { kind: "recorded", participant_order: participant.order, participant_name: participant.name, answer: value, time_ms: timeMs };
    }

    expireQuestion(): void {
        this.question?.expire();
    }

    announceAllAnswered(): boolean {
        const game = this.activeGameIn("QUESTION_OPEN");
        const question = this.question;
        if (game === undefined || question === undefined || question.isExpired()) {
            return false;
        }
        const required = this.requiredParticipants(game.id);
        return required.length > 0 && required.every(order => question.hasAnswered(order)) && question.announceCompletion();
    }

    correctQuestion(): QuestionCorrection {
        const game = this.activeGameIn("QUESTION_OPEN");
        const question = this.question;
        if (game === undefined || question === undefined) {
            return { kind: "invalid_state" };
        }
        if (!question.isExpired() && !this.requiredParticipants(game.id).every(order => question.hasAnswered(order))) {
            return { kind: "answers_pending" };
        }
        const results = this.resultsOf(game, question, this.quizQuestions.questionAt(game.quiz_id, game.current_question_index));
        this.games.closeQuestion(game.id, results, this.clock.now().toISOString());
        return { kind: "corrected", game_id: game.id, question_index: game.current_question_index, participants_count: results.length };
    }

    // One result per participant of the game: what the participant answered, or nothing, and the points that earns.
    private resultsOf(game: ActiveGame, answers: QuestionAnswers, question: QuizQuestion): QuestionResult[] {
        const correctAnswer = correctAnswerOf(question.choices, question.correct_answer);
        return this.games.participantScores(game.id).map(({ order, score }) => {
            const given = answers.answerOf(order);
            const points = given !== undefined && given.answer === correctAnswer ? question.points : 0;
            return {
                id: this.uuids.generate(), question_id: question.id, participant_order: order, answer: given?.answer ?? null,
                time_ms: given?.time_ms ?? question.time_limit * 1000, points_earned: points, cumulative_score: score + points
            };
        });
    }

    // The participants whose buzzer is connected now: the players the question waits for.
    private requiredParticipants(gameId: string): number[] {
        return this.connectedBuzzers.inConnectionOrder().flatMap(({ sub }) => this.games.participantOfBuzzer(gameId, sub)?.order ?? []);
    }

    // The active game when it is in the given status; undefined when there is none or it is in another one.
    private activeGameIn(status: GameStatus): ActiveGame | undefined {
        const game = this.games.getActive();
        return game?.status === status ? game : undefined;
    }
}

// An answer that is not recorded, with the game it was meant for when there is one and the participant when the buzzer has one.
function ignored(reason: AnswerIgnoredReason, game: ActiveGame | undefined, participantOrder: number | null): AnswerRecording {
    return { kind: "ignored", reason, game_id: game?.id ?? null, participant_order: participantOrder };
}
