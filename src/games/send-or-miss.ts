// The game is written in the database already: a client that cannot be told (decision #190) neither fails the request nor keeps the others from the message.
export function sendOrMiss(socket: { send(data: string): void }, message: string): void {
    try {
        socket.send(message);
    } catch {
        // The client misses the message.
    }
}
