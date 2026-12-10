import { StoredSound } from "./sound.interface";

export interface SoundRepository {
    // False when the name is already taken: nothing is stored.
    insert(sound: StoredSound): boolean;
    getById(id: string): StoredSound | undefined;
    getAll(page: number, limit: number): StoredSound[];
    count(): number;
    isNameTaken(name: string): boolean;
    delete(id: string): void;
}
