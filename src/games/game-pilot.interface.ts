export interface QuestionTitle {
    question_index: number;
    question_type: "MCQ";
    title: string;
    time_limit: number;
}

export type TitleAnnouncement =
    | { kind: "announced", question: QuestionTitle }
    | { kind: "invalid_state" };

export interface GamePilot {
    announceTitle(): TitleAnnouncement;
}
