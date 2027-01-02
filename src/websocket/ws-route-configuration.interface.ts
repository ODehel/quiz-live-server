import { ExpirationExtractor } from "../authentication/expiration-extractor";
import { ParticipantResolver } from "../authentication/participant-resolver.interface";
import { SubjectExtractor } from "../authentication/subject-extractor.interface";
import { TokenDecoder } from "../authentication/token-decoder.interface";
import { TokenValidator } from "../authentication/token-validator.interface";
import { Clock } from "../common/clock.interface";
import { Scheduler } from "../common/scheduler.interface";
import { WsConnectionPolicy } from "./ws-connection-policy";
import { ConnectionRegistry } from "./connection-registry";
import { GamePilot } from "../games/game-pilot.interface";
import { WsEventReporter } from "./ws-event-reporter.interface";
import { JinglePaths } from "./jingle-paths.interface";
import { UuidGenerator } from "../common/uuid-generator.interface";
import { QuestionTimer } from "./question-timer";
import { UuidValidator } from "../common/uuid-validator.interface";

export interface WsRouteConfiguration {
    registry: ConnectionRegistry;
    gamePilot: GamePilot;
    // The timer of the question open now, which the deletion of the game cancels as the route does.
    questionTimer: QuestionTimer;
    tokenValidator: TokenValidator;
    scheduler: Scheduler;
    subjectExtractor: SubjectExtractor;
    // Reads the role of the token that renews the one of a connection (US-021 CA-13).
    tokenDecoder: TokenDecoder;
    participantResolver: ParticipantResolver;
    expirationExtractor: ExpirationExtractor;
    clock: Clock;
    wsEventReporter: WsEventReporter;
    wsConnectionPolicy: WsConnectionPolicy;
    maxConnections: number;
    // The base of the absolute URL of a media file announced to the buzzers, written before the path stored (US-016/CA-50 and CA-51).
    // Asked at each send, never kept: the box can change the address of the hub while it runs.
    mediaBaseUrl: () => string;
    jinglePaths: JinglePaths;
    // The form of the sound_id of a jingle is judged as the ids of the routes are (US-017/CA-28, decision #1).
    uuidValidator: UuidValidator;
    // The correlation id of each message received (US-022 CA-23), as requestIds is the one of each HTTP request.
    messageIds: UuidGenerator;
}
