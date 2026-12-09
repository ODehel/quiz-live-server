// The url of the file of a jingle, relative to the root of the hub, as the API answers it (US-017/CA-1) and as the buzzers are sent it after the base (CA-37).
export const soundUrl = (filename: string): string => `/uploads/sounds/${filename}`;
