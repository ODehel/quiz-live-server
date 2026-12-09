// A jingle as it is stored: its file is uploads/sounds/<filename>.
export interface StoredSound {
    id: string;
    name: string;
    filename: string;
    created_at: string;
}

// A jingle as the API answers it: its url is relative to the root of the hub (US-017/CA-1).
export interface Sound extends StoredSound {
    url: string;
}
