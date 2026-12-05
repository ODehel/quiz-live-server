// The closings of a connection for a token that is not accepted, whether it is the token of an authentication or the one of a refresh.
export const WS_CLOSE_INVALID_TOKEN = { code: 4001, reason: "Invalid token." } as const;
export const WS_CLOSE_TOKEN_EXPIRED = { code: 4002, reason: "Token expired." } as const;
