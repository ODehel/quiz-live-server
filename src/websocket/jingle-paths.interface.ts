// The jingles in the database (US-017/CA-25): the path of the file of a jingle, relative to the root of the hub as the API answers its url.
export interface JinglePaths {
    pathOf(soundId: string): string | undefined;
}
