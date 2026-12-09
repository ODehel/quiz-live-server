import { FastifyInstance } from "fastify";
import { serveFiles } from "../routes/file-serving";
import { SoundRouteConfiguration } from "./sound-route-configuration.interface";

type SoundFileRouteConfiguration = Pick<SoundRouteConfiguration, "soundFiles" | "uuidValidator" | "tokenValidator" | "tokenDecoder">;

// The files of the jingles are read with any valid token, admin or buzzer (US-017/CA-38 and CA-39, decision #201).
export default function soundFileRoute(app: FastifyInstance, options: SoundFileRouteConfiguration) {
    serveFiles(app, '/uploads/sounds/', () => 'audio/wav', { files: options.soundFiles, tokenValidator: options.tokenValidator, tokenDecoder: options.tokenDecoder });
}
