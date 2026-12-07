import { describe, expect, it } from 'vitest';
import { isMediaType, MEDIA_FORMATS } from './media-format';

const bytes = (...values: number[]) => Buffer.from(values);
const ascii = (text: string) => Buffer.from(text, 'latin1');
const wav = (riff: string, wave: string) => Buffer.concat([ascii(riff), bytes(0x24, 0, 0, 0), ascii(wave), bytes(1, 2, 3)]);

describe('US-016/CA-1, CA-10 and CA-9 (decision #194) - The image format is JPEG, recognised by its magic bytes', () => {
    const jpeg = MEDIA_FORMATS.image;

    it('accepts image/jpeg, stored with the extension jpg', () => {
        expect(jpeg.mimeType).toBe('image/jpeg');
        expect(jpeg.extension).toBe('jpg');
    });

    it('recognises the bytes FF D8 FF', () => {
        expect(jpeg.hasSignature(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00))).toBe(true);
    });

    it('recognises the three bytes alone', () => {
        expect(jpeg.hasSignature(bytes(0xff, 0xd8, 0xff))).toBe(true);
    });

    it.each([
        ['a first byte that differs', bytes(0xfe, 0xd8, 0xff, 0xe0)],
        ['a second byte that differs', bytes(0xff, 0xd9, 0xff, 0xe0)],
        ['a third byte that differs', bytes(0xff, 0xd8, 0xfe, 0xe0)],
        ['two bytes only', bytes(0xff, 0xd8)],
        ['no byte', bytes()],
        ['the bytes of a PNG', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
        ['the bytes of a WAV', wav('RIFF', 'WAVE')]
    ])('refuses %s', (_name, content) => {
        expect(jpeg.hasSignature(content)).toBe(false);
    });
});

describe('US-016/CA-2, CA-10 and CA-9 (decision #194) - The audio format is WAV, recognised by its magic bytes', () => {
    const audio = MEDIA_FORMATS.audio;

    it('accepts audio/wav, stored with the extension wav', () => {
        expect(audio.mimeType).toBe('audio/wav');
        expect(audio.extension).toBe('wav');
    });

    it('recognises RIFF, four bytes of size, then WAVE', () => {
        expect(audio.hasSignature(wav('RIFF', 'WAVE'))).toBe(true);
    });

    it('recognises the twelve bytes alone', () => {
        expect(audio.hasSignature(Buffer.concat([ascii('RIFF'), bytes(0, 0, 0, 0), ascii('WAVE')]))).toBe(true);
    });

    it.each([
        ['a RIFF that is not the first four bytes', wav('RIFX', 'WAVE')],
        ['a form type other than WAVE', wav('RIFF', 'AVI ')],
        ['a form type that differs by its last byte', wav('RIFF', 'WAVF')],
        ['eleven bytes only', Buffer.concat([ascii('RIFF'), bytes(0, 0, 0, 0), ascii('WAV')])],
        ['no byte', bytes()],
        ['the bytes of a JPEG', bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0)]
    ])('refuses %s', (_name, content) => {
        expect(audio.hasSignature(content)).toBe(false);
    });
});

describe('US-016/CA-8 and CA-19 - The type of a media is image or audio', () => {
    it.each(['image', 'audio'])('accepts %s', (value) => {
        expect(isMediaType(value)).toBe(true);
    });

    it.each(['video', 'Image', 'AUDIO', '', ' image', 'constructor', 'toString', '__proto__', 42, null, undefined, ['image'], { toString: () => 'image' }])('refuses %j', (value) => {
        expect(isMediaType(value)).toBe(false);
    });
});
