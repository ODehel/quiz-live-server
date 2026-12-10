import { ProtectionMiddleware } from "../authentication/protection-middleware.interface";

// A protection that registers its hook only after an await, as an asynchronous middleware may: it refuses every request with 401 and no body.
// A route that would declare itself without awaiting it would serve its files before the hook exists.
export const refusingAfterAnAwait: ProtectionMiddleware = async (app) => {
    await new Promise(resolve => setImmediate(resolve));
    app.addHook("onRequest", async (_request, reply) => {
        await reply.code(401).send();
    });
};
