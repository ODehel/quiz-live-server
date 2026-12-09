import { StoredSound } from "./sound.interface";

export interface SoundRepository {
    insert(sound: StoredSound): void;
    getById(id: string): StoredSound | undefined;
    getAll(page: number, limit: number): StoredSound[];
    count(): number;
    isNameTaken(name: string): boolean;
    delete(id: string): void;
}
