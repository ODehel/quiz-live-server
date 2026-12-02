import { FastifyInstance } from "fastify";
import { HealthRouteConfiguration } from "./health-route-configuration.interface";

export default function healthRoute(app: FastifyInstance, configuration: HealthRouteConfiguration) {
    app.get('/api/v1/health', () => {
        return {
            status: 'ok',
            uptime_seconds: Math.round(configuration.uptime.seconds()),
            version: configuration.version,
            timestamp: configuration.clock.now().toISOString()
        }
    });
}
