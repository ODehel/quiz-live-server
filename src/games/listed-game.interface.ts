import { Game } from "./game.interface";

// A game as the list gives it: with the name of its quiz, which no other read tells once the quiz is deleted.
export interface ListedGame extends Game {
    quiz_name: string;
}
