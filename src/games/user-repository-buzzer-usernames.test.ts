import { describe, expect, it, vi } from "vitest";
import { NotFoundError } from "../common/not-found-error";
import { User } from "../users/user.interface";
import { UserRepository } from "../users/user-repository.interface";
import { UserRole } from "../users/user-role";
import { UserRepositoryBuzzerUsernames } from "./user-repository-buzzer-usernames";

function usernames(user: User | undefined): { buzzerUsernames: UserRepositoryBuzzerUsernames, userRepository: UserRepository } {
    const userRepository = { retrieveById: vi.fn().mockResolvedValue(user) } as unknown as UserRepository;
    return { buzzerUsernames: new UserRepositoryBuzzerUsernames(userRepository), userRepository };
}

describe("US-019/CA-14 - UserRepositoryBuzzerUsernames.usernameOf() gives the username of a subject", () => {
    it("should give the username of the user with that subject", async () => {
        const { buzzerUsernames, userRepository } = usernames({ id: "sub-1", username: "quiz_buzzer_01", password: "x", role: UserRole.PLAYER });

        await expect(buzzerUsernames.usernameOf("sub-1")).resolves.toBe("quiz_buzzer_01");
        expect(userRepository.retrieveById).toHaveBeenCalledExactlyOnceWith("sub-1");
    });

    it("should reject with a NotFoundError when no user has that subject", async () => {
        const { buzzerUsernames } = usernames(undefined);

        await expect(buzzerUsernames.usernameOf("sub-1")).rejects.toBeInstanceOf(NotFoundError);
    });
});
