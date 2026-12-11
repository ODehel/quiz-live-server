// The files of the media of the questions. A name is the one of a file of the store, never a path.
export interface MediaStorage {
    // Puts the content in place of the file of that name, if any (decision #208). Refuses when the content cannot be written whole:
    // the previous file of that name is then left intact, and nothing else is left in the store.
    write(filename: string, content: Buffer): Promise<void>;
    // Refuses when the file cannot be removed, the file being absent included.
    remove(filename: string): Promise<void>;
}
