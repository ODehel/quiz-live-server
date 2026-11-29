interface QuestionTitle {
    question_index: number;
    question_type: "MCQ";
    title: string;
    time_limit: number;
}

interface QuestionChoices {
    question_index: number;
    choices: string[];
    started_at: string;
    time_limit: number;
}

export type TitleAnnouncement =
    | { kind: "announced", question: QuestionTitle }
    | { kind: "invalid_state" };

export type ChoicesRevelation =
    | { kind: "revealed", question: QuestionChoices }
    | { kind: "invalid_state" };

export interface GamePilot {
    announceTitle(): TitleAnnouncement;
    revealChoices(): ChoicesRevelation;
}
