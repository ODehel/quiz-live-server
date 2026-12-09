import { JPEG_FORMAT, MediaFormat, WAV_FORMAT } from "../common/media-formats";

export type MediaType = 'image' | 'audio';

// Decision #194: the hub accepts these two formats only.
export const MEDIA_FORMATS: Record<MediaType, MediaFormat> = {
    image: JPEG_FORMAT,
    audio: WAV_FORMAT
};

// The name of the file that an upload writes (US-016/CA-5): the UUID of the question, its type and the extension of its format.
export function mediaFilename(questionId: string, type: MediaType): string {
    return `${questionId}-${type}.${MEDIA_FORMATS[type].extension}`;
}

// The names that the media files are served by (US-016/CA-37): a UUID, a type and the extension of a format, each type with any extension;
// the groups are the UUID of the question and the extension.
export const MEDIA_FILENAME_PATTERN = new RegExp(`^(?<questionId>.+)-(?:${Object.keys(MEDIA_FORMATS).join('|')})\\.(?<extension>${Object.values(MEDIA_FORMATS).map(format => format.extension).join('|')})$`);

export function isMediaType(value: unknown): value is MediaType {
    return value === 'image' || value === 'audio';
}
