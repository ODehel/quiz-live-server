import { BuzzerSub } from "./buzzer-sub";

export interface GameStartAnnouncement {
    quiz_name: string;
    question_count: number;
    player_count: number;
}

// The participant that a buzzer plays for.
export interface PlayerSeat {
    sub: BuzzerSub;
    participant_name: string;
}

export interface GameStartAnnouncer {
    // Tells the buzzers connected now that the game starts, each with the name of its own participant, null for a buzzer without a seat; it never fails the start.
    announce(announcement: GameStartAnnouncement, seats: PlayerSeat[]): void;
}
