import { UploadedMedia } from "../common/media-formats";
import { Pagination } from "../common/pagination.interface";
import { Sound } from "./sound.interface";

export interface SoundService {
    // Stores the file and the jingle under a name already normalised, and returns the jingle.
    upload(name: string, file: UploadedMedia): Promise<Sound>;
    getAll(page: number, limit: number): Pagination<Sound>;
    getById(id: string): Sound;
    // Removes the file of the jingle, then the jingle.
    remove(id: string): Promise<void>;
}
