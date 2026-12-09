import { Clock } from "../common/clock.interface";
import { MediaStorage } from "../common/media-storage.interface";
import { NotFoundError } from "../common/not-found-error";
import { InvalidMediaTypeError } from "./invalid-media-type-error";
import { MEDIA_FORMATS, mediaFilename, MediaType } from "./media-format";
import { MediaNotFoundError } from "./media-not-found-error";
import { MediaReporter } from "./media-reporter.interface";
import { MediaService, UploadedMedia } from "./media-service.interface";
import { QuestionRepository } from "./question-repository.interface";
import { Question } from "./question.interface";

const PATH_PREFIX = '/uploads/questions/';

const pathOf = (question: Question, type: MediaType): string | null => type === 'image' ? question.image_path : question.audio_path;

const withPath = (question: Question, type: MediaType, path: string | null): Question =>
    type === 'image' ? { ...question, image_path: path } : { ...question, audio_path: path };

const filenameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export class DefaultMediaService implements MediaService {
    constructor(private clock: Clock, private questionRepository: QuestionRepository, private storage: MediaStorage, private reporter: MediaReporter) {
    }

    async upload(questionId: string, type: MediaType, file: UploadedMedia): Promise<Question> {
        const format = MEDIA_FORMATS[type];

        if (file.mimeType !== format.mimeType || !format.hasSignature(file.content)) {
            throw new InvalidMediaTypeError();
        }

        const question = this.getExistingQuestion(questionId);
        const previousPath = pathOf(question, type);
        const filename = mediaFilename(questionId, type);

        if (previousPath !== null) {
            await this.removeFile(questionId, type, filenameOf(previousPath));
        }

        await this.storage.write(filename, file.content);

        const updated = this.store(withPath(question, type, PATH_PREFIX + filename));

        if (previousPath === null) {
            this.reporter.uploaded({ questionId, mediaType: type, filename, mimeType: file.mimeType, sizeBytes: file.content.length });
        } else {
            this.reporter.replaced({ questionId, mediaType: type, oldFilename: filenameOf(previousPath), newFilename: filename });
        }

        return updated;
    }

    async remove(questionId: string, type: MediaType): Promise<void> {
        const question = this.getExistingQuestion(questionId);
        const path = pathOf(question, type);

        if (path === null) {
            throw new MediaNotFoundError();
        }

        const filename = filenameOf(path);

        await this.removeFile(questionId, type, filename);

        this.store(withPath(question, type, null));
        this.reporter.deleted({ questionId, mediaType: type, filename });
    }

    private getExistingQuestion(id: string): Question {
        const question = this.questionRepository.getById(id);

        if (question === undefined) {
            throw new NotFoundError();
        }

        return question;
    }

    // An old file that cannot be removed (already absent, for instance) must not stop the operation: it is reported.
    private async removeFile(questionId: string, type: MediaType, filename: string): Promise<void> {
        try {
            await this.storage.remove(filename);
        } catch (error) {
            this.reporter.deleteFileError({ questionId, mediaType: type, filename, error: error instanceof Error ? error.message : String(error) });
        }
    }

    private store(question: Question): Question {
        const updated = { ...question, last_updated_at: this.clock.now().toISOString() };
        this.questionRepository.update(updated);
        return updated;
    }
}
