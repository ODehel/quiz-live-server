import { MultipartFile } from "@fastify/multipart";
import { FastifyInstance } from "fastify";
import { acceptOneFile, Parts, requireMultipart, uploadLimitRefusal } from "../common/multipart-upload";
import { useRefusingErrorHandler } from "../common/refusing-error-handler";
import { SoundRouteConfiguration } from "./sound-route-configuration.interface";

export default async function soundRoute(app: FastifyInstance, options: SoundRouteConfiguration) {
    const { soundService, tokenValidator, tokenDecoder, middleware } = options;

    await middleware(app, { tokenValidator, tokenDecoder });

    app.register(async (upload) => {
        await acceptOneFile(upload);
        useRefusingErrorHandler(upload, uploadLimitRefusal);

        upload.post('/api/v1/sounds', { onRequest: requireMultipart }, async (request, reply) => {
            const body = request.body as Parts;
            const name = (body.name as { value: string }).value;
            const file = body.file as MultipartFile;

            const sound = await soundService.upload(name, { mimeType: file.mimetype, content: await file.toBuffer() });

            reply.status(201).send(sound);
        });
    });
}
