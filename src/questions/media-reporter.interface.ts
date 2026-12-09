import { MediaType } from "./media-format";

export interface MediaFile {
    questionId: string;
    mediaType: MediaType;
    filename: string;
}

export interface UploadedMediaFile extends MediaFile {
    mimeType: string;
    sizeBytes: number;
}

export interface ReplacedMediaFile {
    questionId: string;
    mediaType: MediaType;
    oldFilename: string;
    newFilename: string;
}

export interface UnremovedMediaFile extends MediaFile {
    error: string;
}

export interface MediaReporter {
    uploaded(file: UploadedMediaFile): void;
    replaced(file: ReplacedMediaFile): void;
    deleted(file: MediaFile): void;
    // The file of a media could not be removed from the disk: the operation goes on.
    deleteFileError(file: UnremovedMediaFile): void;
}
