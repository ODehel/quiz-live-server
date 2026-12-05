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

// The routes of the plugin do not read their body, whatever the content type announced (decision #82): a parser that drops it is given for JSON, and one for any other type.
export function ignoreRequestBody(plugin: FastifyInstance): void {
    ignoreJsonBody(plugin);
    plugin.addContentTypeParser('*', BODY_READ_AS_TEXT, dropBody);
}
