// The files of the media of the questions, as they are served. A name is the one of a file of the store, never a path.
export interface MediaFiles {
    read(filename: string): Promise<Buffer | undefined>;
}
