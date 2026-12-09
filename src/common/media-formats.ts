// A format of the files that the hub accepts (decision #194): the type announced by the client, the extension it is stored with, and its magic bytes.
export interface MediaFormat {
    mimeType: string;
    extension: string;
    hasSignature(content: Buffer): boolean;
}

// A file received by an upload.
export interface UploadedMedia {
    // The type announced by the client for the part of the file: it must be the one of the format, and the bytes must agree.
    mimeType: string;
    content: Buffer;
}

const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const RIFF = 'RIFF';
const WAVE = 'WAVE';
const WAVE_OFFSET = 8;

export const JPEG_FORMAT: MediaFormat = {
    mimeType: 'image/jpeg',
    extension: 'jpg',
    hasSignature: content => content.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)
};

export const WAV_FORMAT: MediaFormat = {
    mimeType: 'audio/wav',
    extension: 'wav',
    hasSignature: content => content.toString('latin1', 0, RIFF.length) === RIFF
        && content.toString('latin1', WAVE_OFFSET, WAVE_OFFSET + WAVE.length) === WAVE
};

// The bytes are judged with the type announced, never the extension nor the type alone.
export function isOfFormat(file: UploadedMedia, format: MediaFormat): boolean {
    return file.mimeType === format.mimeType && format.hasSignature(file.content);
}
