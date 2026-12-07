// The files of the media of the questions. A name is the one of a file of the store, never a path.
export interface MediaStorage {
    write(filename: string, content: Buffer): Promise<void>;
    // Refuses when the file cannot be removed, the file being absent included.
    remove(filename: string): Promise<void>;
}
