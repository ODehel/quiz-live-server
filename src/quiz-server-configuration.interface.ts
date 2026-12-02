import { Clock } from './common/clock.interface'
import { Network } from './common/network.interface'
import { Uptime } from './common/uptime.interface'
import { FastifyInstance } from 'fastify'

export interface QuizServerConfiguration {
    clock : Clock
    network : Network
    uptime : Uptime
    version : string
    port : number
    rateLimitMiddleware : (app: FastifyInstance) => Promise<void>
}
