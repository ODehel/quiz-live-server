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
            && content.length >= WAVE_OFFSET + WAVE.length
            && content.toString('latin1', WAVE_OFFSET, WAVE_OFFSET + WAVE.length) === WAVE
    }
};

export function isMediaType(value: unknown): value is MediaType {
    return value === 'image' || value === 'audio';
}
