import { Clock } from "../common/clock.interface";
import { InvalidMediaTypeError } from "../common/invalid-media-type-error";
import { isOfFormat, UploadedMedia } from "../common/media-formats";
import { MediaStorage } from "../common/media-storage.interface";
import { NotFoundError } from "../common/not-found-error";
import { ActiveGameQuestions } from "./active-game-questions.interface";
import { MEDIA_FORMATS, mediaFilename, MediaType } from "./media-format";
import { MediaNotFoundError } from "./media-not-found-error";
import { MediaReporter } from "./media-reporter.interface";
import { MediaService } from "./media-service.interface";
import { QuestionMediaRemover } from "./question-media-remover.interface";
import { QuestionBeingPlayedError } from "./question-being-played-error";
import { questionIdOf } from "./question-id";
import { QuestionRepository } from "./question-repository.interface";
import { Question } from "./question.interface";

const PATH_PREFIX = '/uploads/questions/';

const pathOf = (question: Question, type: MediaType): string | null => type === 'image' ? question.image_path : question.audio_path;

const withPath = (question: Question, type: MediaType, path: string | null): Question =>
    type === 'image' ? { ...question, image_path: path } : { ...question, audio_path: path };

const filenameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export class DefaultMediaService implements MediaService, QuestionMediaRemover {
    constructor(private clock: Clock, private questionRepository: QuestionRepository, private storage: MediaStorage, private reporter: MediaReporter, private activeGame: ActiveGameQuestions) {
    }

    async upload(questionId: string, type: MediaType, file: UploadedMedia): Promise<Question> {
        if (!isOfFormat(file, MEDIA_FORMATS[type])) {
            throw new InvalidMediaTypeError();
        }

        const question = this.getExistingQuestion(questionId);
        this.rejectQuestionBeingPlayed(question);
        const previousPath = pathOf(question, type);
        const previousFilename = previousPath === null ? null : filenameOf(previousPath);
        const filename = mediaFilename(questionId, type);

        // Decision #208: the new file is written first, and takes the place of an old one of the same name; a write that fails keeps the old file and the base.
        // An old file of another name is removed once the new one is written, before the base.
        await this.storage.write(filename, file.content);

        if (previousFilename !== null && previousFilename !== filename) {
            await this.removeFile(questionId, type, previousFilename);
        }

        const updated = this.store(withPath(question, type, PATH_PREFIX + filename));

        if (previousFilename === null) {
            this.reporter.uploaded({ questionId, mediaType: type, filename, mimeType: file.mimeType, sizeBytes: file.content.length });
        } else {
            this.reporter.replaced({ questionId, mediaType: type, oldFilename: previousFilename, newFilename: filename });
        }

        return updated;
    }

    async remove(questionId: string, type: MediaType): Promise<void> {
        const question = this.getExistingQuestion(questionId);
        const path = pathOf(question, type);

        if (path === null) {
            throw new MediaNotFoundError();
        }

        this.rejectQuestionBeingPlayed(question);
        const filename = filenameOf(path);

        await this.removeFile(questionId, type, filename);

        this.store(withPath(question, type, null));
        this.reporter.deleted({ questionId, mediaType: type, filename });
    }

    // The question is no longer in the base: its media are removed from the disk and reported, the base is not written.
    async removeMediaOf(question: Question): Promise<void> {
        for (const type of Object.keys(MEDIA_FORMATS) as MediaType[]) {
            const path = pathOf(question, type);

            if (path !== null) {
                const filename = filenameOf(path);
                await this.removeFile(question.id, type, filename);
                this.reporter.deleted({ questionId: question.id, mediaType: type, filename });
            }
        }
    }

    private getExistingQuestion(id: string): Question {
        const question = this.questionRepository.getById(questionIdOf(id));

        if (question === undefined) {
            throw new NotFoundError();
        }

        return question;
    }

    private rejectQuestionBeingPlayed(question: Question): void {
        if (this.activeGame.isInActiveGame(question.id)) {
            throw new QuestionBeingPlayedError();
        }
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
