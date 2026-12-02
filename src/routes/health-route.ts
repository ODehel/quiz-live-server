import { FastifyInstance } from "fastify";

export default function healthRoute(app: FastifyInstance) {
    app.get('/api/v1/health', () => {
        return { status: 'ok' }
    });
}
