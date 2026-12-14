import { AnnouncedMedia, QuestionMediaFile } from "../games/game-pilot.interface";

// What a client is sent to show the image, or play the sound, of the question to come (US-016 CA-41, CA-42), at its announcement and at its replay (US-019 CA-41).
export interface QuestionMediaMessage {
    type: "question_media";
    question_index: number;
    media: AnnouncedMedia;
    url: string;
}

// The absolute URL of the file is the media base URL followed by the path stored, without any other change (US-016 CA-50, CA-51).
export function questionMediaOf(mediaBaseUrl: string, { question_index, media, path }: QuestionMediaFile): QuestionMediaMessage {
    return { type: "question_media", question_index, media, url: mediaBaseUrl + path };
}
