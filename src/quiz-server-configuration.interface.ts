import type { FastifyBaseLogger } from 'fastify'
import { ApplicationFiles } from './common/application-files.interface'
import { Clock } from './common/clock.interface'
import { Network } from './common/network.interface'
import { Uptime } from './common/uptime.interface'
import { UuidGenerator } from './common/uuid-generator.interface'
import { HubCertificate } from './common/hub-certificate.interface'
import { DiscoveryResponder } from './common/discovery-responder.interface'
import { FastifyInstance } from 'fastify'
import { TokenRouteConfiguration } from './authentication/token-route-configuration.interface'
import { ThemeRouteConfiguration } from './themes/theme-route-configuration.interface'
import { WsRouteConfiguration } from './websocket/ws-route-configuration.interface'
import { QuestionRouteConfiguration } from './questions/question-route-configuration.interface'
import { MediaFileRouteConfiguration } from './questions/media-file-route-configuration.interface'
import { QuizRouteConfiguration } from './quizzes/quiz-route-configuration.interface'
import { GameRouteConfiguration } from './games/game-route-configuration.interface'
import { CertificateRouteConfiguration } from './routes/certificate-route-configuration.interface'
import { SoundRouteConfiguration } from './sounds/sound-route-configuration.interface'

export interface QuizServerConfiguration {
    clock : Clock
    network : Network
    uptime : Uptime
    version : string
    port : number
    // What the hub presents in TLS, the only way it listens (US-024).
    certificate : HubCertificate
    rateLimitMiddleware : (app: FastifyInstance) => Promise<void>
    discovery : DiscoveryResponder
    // The correlation id of each HTTP request (US-022 CA-16).
    requestIds : UuidGenerator
    // The only logger of the hub (US-022 CA-5), also the one of Fastify.
    logger : FastifyBaseLogger
}

// What QuizServer is built from: its own configuration, then the one of each of its routes, by name.
export interface QuizServerConfigurations {
    server : QuizServerConfiguration
    token : TokenRouteConfiguration
    theme : ThemeRouteConfiguration
    ws : WsRouteConfiguration
    question : QuestionRouteConfiguration
    mediaFile : MediaFileRouteConfiguration
    quiz : QuizRouteConfiguration
    game : GameRouteConfiguration
    sound : SoundRouteConfiguration
    certificate : CertificateRouteConfiguration
    application : ApplicationFiles
}
