import { BuzzerSub, BuzzingBuzzer } from "./buzzer-sub";
import { GameId } from "./game-id";
import { GameStatus } from "./game-status.interface";
import { ParticipantOrder } from "./participant-order";
import { AnswerValue } from "./question-answers";
import { QuizId } from "../quizzes/quiz-id";
import { McqQuestionResult, SpeedQuestionResult } from "./question-result";
import { FinalRankingRow } from "./final-ranking";
import { RankedParticipant } from "./ranking";

export interface QuestionTitle {
    question_index: number;
    question_type: "MCQ";
    title: string;
    time_limit: number;
}

export interface QuestionOpen {
    question_index: number;
    question_type: "SPEED";
    title: string;
    started_at: string;
    time_limit: number;
}

export interface QuestionChoices {
    question_index: number;
    choices: string[];
    started_at: string;
    time_limit: number;
}

export type TitleAnnouncement =
    | { kind: "announced", question: QuestionTitle }
    | { kind: "opened", question: QuestionOpen, open: OpenQuestion }
    | { kind: "no_more_questions" }
    | { kind: "invalid_state" };

export type ChoicesRevelation =
    | { kind: "revealed", question: QuestionChoices, open: OpenQuestion }
    | { kind: "invalid_state" };

export type AnswerIgnoredReason = "INVALID_STATE" | "UNKNOWN_PARTICIPANT" | "INVALID_VALUE" | "TIMER_EXPIRED" | "DUPLICATE_ANSWER";

// A message that is not taken, with the game it was meant for when there is one and the participant when the buzzer has one.
export interface IgnoredMessage<Reason> {
    kind: "ignored";
    reason: Reason;
    game_id: GameId | null;
    participant_order: ParticipantOrder | null;
}

export type AnswerRecording =
    | { kind: "recorded", participant_order: ParticipantOrder, participant_name: string, answer: AnswerValue, time_ms: number }
    | IgnoredMessage<AnswerIgnoredReason>;

export type BuzzIgnoredReason = "INVALID_STATE" | "UNKNOWN_PARTICIPANT" | "ALREADY_INVALIDATED";

// time_ms is the time of the timer that had run when the buzzer buzzed; remaining_seconds is what was left on it, rounded up (decision #152), which is stopped until the question is open again (decision #284).
export type BuzzOutcome =
    | { kind: "locked", game_id: GameId, question_index: number, participant_order: ParticipantOrder, participant_name: string, time_ms: number, remaining_seconds: number }
    | IgnoredMessage<BuzzIgnoredReason>;

// What a buzzer that buzzed on a SPEED question got: its time is the one of its timer for the winner, the time limit for an invalidated buzzer (decision #149).
interface SpeedBuzzer {
    participant_order: ParticipantOrder;
    participant_name: string;
    status: "winner" | "invalidated";
    time_ms: number;
    points_earned: number;
    cumulative_score: number;
}

// What a participant of the game got for a SPEED question; buzzer_sub is the buzzer assigned to it, null when there is none.
interface SpeedParticipantResult {
    buzzer_sub: BuzzerSub | null;
    correct: boolean;
    points_earned: number;
    cumulative_score: number;
}

// A SPEED question that was closed: correct_answer is the text the question stores, winner is null when nobody won, buzzers has every buzzer that buzzed in the order
// of the buzzes, results every participant by order and ranking every participant by place.
export interface ClosedSpeedQuestion {
    game_id: GameId;
    question_index: number;
    correct_answer: string;
    winner: SpeedBuzzer | null;
    buzzers: SpeedBuzzer[];
    results: SpeedParticipantResult[];
    ranking: RankedParticipant[];
}

export type SpeedAnswerValidation =
    | { kind: "validated", question: ClosedSpeedQuestion }
    | { kind: "invalid_state" };

// The question is open again for every buzzer but the invalidated ones (invalidated_subs, the latest being invalidated_sub), with remaining_ms on its timer and remaining_seconds, the same rounded up (decision #152), for the clients;
// it is closed instead when no player is available or no time is left.
export type SpeedAnswerInvalidation =
    | { kind: "reopened", invalidated_sub: BuzzerSub, invalidated_subs: BuzzerSub[], remaining_ms: number, remaining_seconds: number, open: OpenQuestion }
    | { kind: "closed", invalidated_sub: BuzzerSub, question: ClosedSpeedQuestion }
    | { kind: "invalid_state" };

export type SpeedQuestionClosing =
    | { kind: "closed", question: ClosedSpeedQuestion }
    | { kind: "invalid_state" };

// What a participant of the game got for the question that was corrected; buzzer_sub is the buzzer assigned to it, null when there is none.
export interface ParticipantOutcome {
    participant_order: ParticipantOrder;
    participant_name: string;
    buzzer_sub: BuzzerSub | null;
    answer: AnswerValue | null;
    time_ms: number;
    correct: boolean;
    points_earned: number;
    cumulative_score: number;
}

// correct_answer is the letter of the correct proposition, null when no proposition is the correct answer; results has every participant by order, ranking every participant by place.
export interface CorrectedQuestion {
    kind: "corrected";
    game_id: GameId;
    question_index: number;
    participants_count: number;
    correct_answer: AnswerValue | null;
    results: ParticipantOutcome[];
    ranking: RankedParticipant[];
}

// What the admin is told of an MCQ that was corrected (US-011 CA-26): the letter of the right proposition, null when none is, what every participant got and the ranking.
export interface McqResultSummary {
    correct_answer: CorrectedQuestion["correct_answer"];
    results: Omit<ParticipantOutcome, "buzzer_sub">[];
    ranking: RankedParticipant[];
}

// What the admin is told of a SPEED question that was closed (US-012 CA-32): its winner, null when nobody won, the buzzers that buzzed and the ranking.
export interface SpeedResultSummary {
    winner: Omit<SpeedBuzzer, "status"> | null;
    buzzers: SpeedBuzzer[];
    ranking: RankedParticipant[];
}

export type QuestionCorrection =
    | CorrectedQuestion
    | { kind: "answers_pending" }
    | { kind: "invalid_state" };

export type NextQuestionMove =
    | { kind: "moved" }
    | { kind: "completed", ranking: FinalRankingRow[] }
    | { kind: "invalid_state" };

// The question a timer is started for: its game and its index. The end of that timer concerns this question only, whatever is open when it ends.
export interface OpenQuestion {
    game_id: GameId;
    question_index: number;
}

interface GameStateParticipant {
    order: number;
    name: string;
    cumulative_score: number;
    // The username of the buzzer assigned at the start, null when the participant has none.
    buzzer_username: string | null;
}

// The game in progress now, as a client that lost track of it is told: undefined when there is none, and for a game that is PENDING (it has not started).
export interface GameState {
    game_id: GameId;
    status: GameStatus;
    question_index: number;
    quiz_id: QuizId;
    participants: GameStateParticipant[];
    // When the question open was started and how long it lasts, in seconds; absent unless a question is open.
    started_at?: string;
    time_limit?: number;
    // The seconds left on the timer of the question open, rounded up, by the clock of the hub; the timer of a SPEED question is suspended while a buzzer holds it.
    remaining_seconds?: number;
    // For a game that is COMPLETED only: its final ranking.
    ranking?: RankedParticipant[];
}

// The answer of a participant to the MCQ open, as player_answered tells it.
interface PlayerAnswer {
    participant_order: ParticipantOrder;
    participant_name: string;
    answer: AnswerValue;
    time_ms: number;
}

// The buzzer that holds the SPEED question, as buzz_locked tells it.
export interface BuzzHolder {
    buzzer_username: string;
    participant_order: ParticipantOrder;
    participant_name: string;
}

// What only the admin is told of the question that the game is at, for the screen of a master that lost it: a buzzer never is, it would read the answers of the others.
export interface QuestionProgress {
    // For an MCQ open only: the answers received, by order of the participants, and whether every player required has answered, as all_answered tells it.
    player_answers?: PlayerAnswer[];
    all_answered?: boolean;
    // For a SPEED question open only: the buzzer that holds it, as buzz_locked tells it, null while nobody does, and the participants invalidated on it, the first invalidated first.
    buzz_holder?: BuzzHolder | null;
    invalidated_orders?: ParticipantOrder[];
    // For a question closed only: its result, as question_result_summary told it.
    question_result_summary?: McqResultSummary | SpeedResultSummary;
}

export type AdminGameState = GameState & QuestionProgress;

// What a buzzer that authenticates while a game is in progress is told of it: the question the game is at, its own score, the status of the game and the name of its participant, null without a seat.
interface GameResumption {
    question_index: number;
    cumulative_score: number;
    status: GameStatus;
    participant_name: string | null;
}

// The game in progress that a buzzer is told of, next to what it is told: the game is for the journal (US-019 CA-25), it is not sent to the buzzer.
export interface ResumedGame {
    game_id: GameId;
    resumption: GameResumption;
}

// A message that the buzzer which authenticates while a question is in play is sent again, as it was first sent, after game_resumed.
export type ReplayedMessage =
    | { type: "question_title" } & QuestionTitle
    | { type: "question_choices", remaining_seconds: number } & QuestionChoices
    | { type: "answer_received" }
    | { type: "buzz_invalidated" }
    | { type: "buzz_accepted", remaining_seconds: number }
    | { type: "buzz_locked", remaining_seconds: number } & BuzzHolder
    | { type: "question_open", remaining_seconds: number } & QuestionOpen
    | McqQuestionResult
    | SpeedQuestionResult
    | { type: "intermediate_ranking", ranking: IntermediateRankingRow[] }
    | { type: "game_completed", ranking: FinalRankingRow[] };

// A line of the intermediate ranking: the place of a participant with its order and the username of its buzzer, null when it has none.
export interface IntermediateRankingRow extends RankedParticipant {
    participant_order: ParticipantOrder;
    buzzer_username: string | null;
}

// The ranking of every participant from the scores saved, with the game it is of and its status; refused unless the game is between two questions (OPEN, QUESTION_CLOSED).
export type IntermediateRankingOutcome =
    | { kind: "ranked", game_id: GameId, game_status: GameStatus, ranking: IntermediateRankingRow[] }
    | { kind: "invalid_state" };

// The media of a question that the master announces to the buzzers (US-016/CA-41 and CA-42): the image, or the sound, which the upload calls audio.
export type AnnouncedMedia = "image" | "sound";

// The file of the media of the question to come, as stored, with the index of that question.
export type MediaLookup =
    | { kind: "found", question_index: number, path: string }
    | { kind: "media_not_found" }
    | { kind: "no_more_questions" }
    | { kind: "invalid_state" };

// A media of the question to come, with the index of that question and the path of its file as stored: the one the master announces, or the one replayed.
export interface QuestionMediaFile {
    question_index: number;
    media: AnnouncedMedia;
    path: string;
}

export interface GamePilot {
    // The state of the game in progress now.
    gameState(): Promise<GameState | undefined>;
    // The state that the admin is told: the one of the game in progress with the progress of its question, or, when none is active, the one of the last game when it is over.
    adminGameState(): Promise<AdminGameState | undefined>;
    // What the buzzer with that subject is told of the game in progress now; undefined when there is none and when it is PENDING. Read in one step, without waiting.
    resumptionOf(sub: BuzzerSub): ResumedGame | undefined;
    // What the buzzer with that subject is sent again of the question in play now, in the order it is sent. Read in one step, without waiting.
    replayOf(sub: BuzzerSub): ReplayedMessage[];
    // What a buzzer is told when it authenticates while no game is in progress: the final ranking of the last game, when it is over; undefined otherwise. Reads the usernames of the buzzers, so it waits for them.
    completionReplay(): Promise<ReplayedMessage | undefined>;
    announceTitle(): TitleAnnouncement;
    revealChoices(): ChoicesRevelation;
    // The answer of the buzzer with that subject to the question open now; the value is whatever the buzzer sent.
    recordAnswer(sub: BuzzerSub, value: unknown): AnswerRecording;
    // The buzz of the buzzer to the SPEED question open now: the first one locks the question on its participant.
    buzz(buzzer: BuzzingBuzzer): BuzzOutcome;
    // The admin validates the answer of the buzzer that holds the SPEED question: it wins the points, the only row saved, and the question is closed.
    validateAnswer(): SpeedAnswerValidation;
    // The admin invalidates the answer of the buzzer that holds the SPEED question: it is out of the question, which is open again with the time that was left.
    // Given heldBy, the buzzer that left, it is done only when that buzzer is the one that holds the question: any other buzzer changes nothing (invalid_state).
    invalidateAnswer(heldBy?: BuzzerSub): SpeedAnswerInvalidation;
    // The timer of the SPEED question open now is over and nobody has buzzed: closes it, no point given. A timer that is not the one of the question open now
    // closes nothing (invalid_state).
    closeExpiredSpeedQuestion(open: OpenQuestion): SpeedQuestionClosing;
    // The timer of the question open now is over: no answer is recorded for it any more, and the status of the game does not change.
    // True when the timer is the one of the question open now.
    expireQuestion(open: OpenQuestion): boolean;
    // The seconds left on the timer of the question open now, rounded up (decision #152), for the tick that tells the clients; undefined when that timer is not the one
    // of the question open now, is suspended (a buzzer holds the SPEED question), is over or has no time left: no tick is due then.
    secondsLeft(open: OpenQuestion): number | undefined;
    // True, once per question, when every player required by the question open now has answered it before its timer is over; false at any other time.
    announceAllAnswered(): boolean;
    // Closes the question open now: scores it, saves the result of every participant and moves the game to QUESTION_CLOSED.
    correctQuestion(): QuestionCorrection;
    // Opens the next question of the quiz: the game goes back to OPEN with the next question index.
    moveToNextQuestion(): Promise<NextQuestionMove>;
    // The ranking of the game between two questions, read from the scores saved: nothing is written and the status of the game does not change.
    intermediateRanking(): Promise<IntermediateRankingOutcome>;
    // The file of the image or of the sound of the question to come, which the master announces: the media found is kept in memory, as the one replayed from then on
    // (mediaToReplay); nothing is written to the database and the status of the game does not change.
    announceMedia(media: AnnouncedMedia): MediaLookup;
    // The media that the master announced last for the question to come, as stored now, which the buzzer that authenticates is sent again; undefined when there is none.
    // Read in one step, without waiting.
    mediaToReplay(): QuestionMediaFile | undefined;
}
