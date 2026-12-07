import { MediaType } from "./media-format";
import { Question } from "./question.interface";

export interface UploadedMedia {
    // The type announced by the client for the part of the file: it must be the one of the format of the media, and the bytes must agree.
    mimeType: string;
    content: Buffer;
}

export interface MediaService {
    // Stores the file of the media, in place of the one that the question has, and returns the question.
    upload(questionId: string, type: MediaType, file: UploadedMedia): Promise<Question>;
    // Removes the file of the media, and forgets its path.
    remove(questionId: string, type: MediaType): Promise<void>;
}
