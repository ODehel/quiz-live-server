import { FastifyInstance, FastifyRequest } from "fastify";

// The body of a request that drops it is still read to the end, as text (the parser must consume what it ignores).
const BODY_READ_AS_TEXT = { parseAs: 'string' } as const;

function dropBody(_request: FastifyRequest, _body: string, done: (error: Error | null, body?: unknown) => void): void {
    done(null, null);
}

// The routes of the plugin do not read their body when it is announced as JSON.
export function ignoreJsonBody(plugin: FastifyInstance): void {
    plugin.addContentTypeParser('application/json', BODY_READ_AS_TEXT, dropBody);
}

// The routes of the plugin do not read their body, whatever the content type announced (decision #82). The header is removed before Fastify judges it: an empty one,
// or one that is not a media type, would be answered 415 without reaching any parser.
export function ignoreRequestBody(plugin: FastifyInstance): void {
    plugin.addHook('onRequest', (request, _reply, done) => {
        delete request.headers['content-type'];
        done();
    });
    plugin.addContentTypeParser('*', BODY_READ_AS_TEXT, dropBody);
}
