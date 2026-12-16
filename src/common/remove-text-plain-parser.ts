import { FastifyInstance } from "fastify";

// Without this removal Fastify parses a text/plain body as a string and the route answers 400 instead of the 415 of the specification.
export function removeTextPlainParser(plugin: FastifyInstance): void {
    plugin.removeContentTypeParser('text/plain');
}
