import { UploadedMedia } from "../common/media-formats";
import { MediaType } from "./media-format";
import { Question } from "./question.interface";

export interface MediaService {
    // Stores the file of the media, in place of the one that the question has, and returns the question.
    upload(questionId: string, type: MediaType, file: UploadedMedia): Promise<Question>;
    // Removes the file of the media, and forgets its path.
    remove(questionId: string, type: MediaType): Promise<void>;
}
