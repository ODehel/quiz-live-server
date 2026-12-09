import { WAV_FORMAT } from "../common/media-formats";

// Where the files of the jingles are served, relative to the root of the hub (US-017/CA-37 to CA-45).
export const SOUND_FILES_URL = '/uploads/sounds/';

// The name of the file that an upload writes (US-017/CA-2): the UUID of the jingle and the extension of the wav.
export const soundFilename = (soundId: string): string => `${soundId}.${WAV_FORMAT.extension}`;

// The names that the files of the jingles are served by (US-017/CA-44), the inverse of soundFilename; the group is the UUID of the jingle.
export const SOUND_FILENAME_PATTERN = new RegExp(`^(?<soundId>.+)\\.${WAV_FORMAT.extension}$`);

// The url of the file of a jingle, relative to the root of the hub, as the API answers it (US-017/CA-1) and as the buzzers are sent it after the base (CA-37).
export const soundUrl = (filename: string): string => SOUND_FILES_URL + filename;
