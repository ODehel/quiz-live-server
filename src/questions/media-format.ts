export type MediaType = 'image' | 'audio';

interface MediaFormat {
    mimeType: string;
    extension: string;
    hasSignature(content: Buffer): boolean;
}

const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const RIFF = 'RIFF';
const WAVE = 'WAVE';
const WAVE_OFFSET = 8;

// Decision #194: the hub accepts these two formats only. The bytes are judged, never the extension nor the type announced by the client.
export const MEDIA_FORMATS: Record<MediaType, MediaFormat> = {
    image: {
        mimeType: 'image/jpeg',
        extension: 'jpg',
        hasSignature: content => content.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)
    },
    audio: {
        mimeType: 'audio/wav',
        extension: 'wav',
        hasSignature: content => content.toString('latin1', 0, RIFF.length) === RIFF
            && content.toString('latin1', WAVE_OFFSET, WAVE_OFFSET + WAVE.length) === WAVE
    }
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
