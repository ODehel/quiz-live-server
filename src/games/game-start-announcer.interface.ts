export interface GameStartAnnouncement {
    quiz_name: string;
    question_count: number;
    player_count: number;
}

export interface GameStartAnnouncer {
    // Tells the buzzers connected now that the game starts; it never fails the start.
    announce(announcement: GameStartAnnouncement): void;
}
