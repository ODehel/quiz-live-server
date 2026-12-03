export interface BuzzerUsernames {
    // The username of the user with that subject; rejects when there is none.
    usernameOf(sub: string): Promise<string>;
}
