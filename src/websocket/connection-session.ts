import { UserRole } from "../users/user-role";

// What one connection is: whether it has begun to authenticate and, once registered, who it is.
export class ConnectionSession {
    authenticated = false;
    subject: string | undefined;
    username: string | undefined;
    role: UserRole | undefined;
}
