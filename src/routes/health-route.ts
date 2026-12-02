import { FastifyInstance } from "fastify";
import { INTERNAL_SERVER_ERROR } from "../common/error-codes";
import { sendErrorBody } from "../common/send-error-body";
import { HealthRouteConfiguration } from "./health-route-configuration.interface";

export default function healthRoute(app: FastifyInstance, configuration: HealthRouteConfiguration) {
    app.setErrorHandler((error, request, reply) => {
        request.log.error(error);
        sendErrorBody(reply, { status: 500, error: INTERNAL_SERVER_ERROR, message: 'An unexpected error occurred. Please try again later.' });
    });
    app.get('/api/v1/health', () => {
        return {
            status: 'ok',
            uptime_seconds: Math.round(configuration.uptime.seconds()),
            version: configuration.version,
            timestamp: configuration.clock.now().toISOString()
        }
    });
}
