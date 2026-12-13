// US-004/CA-32: the header reads `Bearer <token>`, the prefix exact (capital B, lower case rest) followed by one space; any other header holds no token.
const BEARER_HEADER = /^Bearer (\S.*)$/;

export function readBearerToken(authorization: string | undefined): string | undefined {
    return authorization === undefined ? undefined : BEARER_HEADER.exec(authorization)?.[1];
}
