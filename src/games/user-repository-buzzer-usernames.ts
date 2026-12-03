import { NotFoundError } from "../common/not-found-error";
import { UserRepository } from "../users/user-repository.interface";
import { BuzzerUsernames } from "./buzzer-usernames.interface";

export class UserRepositoryBuzzerUsernames implements BuzzerUsernames {
    constructor(private readonly userRepository: UserRepository) {
    }

    async usernameOf(sub: string): Promise<string> {
        const user = await this.userRepository.retrieveById(sub);
        if (user === undefined) {
            throw new NotFoundError();
        }
        return user.username;
    }
}
