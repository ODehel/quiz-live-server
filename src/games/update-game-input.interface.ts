// The body of the update of a game: the status is the only field the update knows, and it is a string, whatever its value.
export interface UpdateGameInput {
    status: string;
}
