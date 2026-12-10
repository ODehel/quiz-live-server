export interface SoundFile {
    soundId: string;
    name: string;
    filename: string;
}

export interface UploadedSoundFile extends SoundFile {
    sizeBytes: number;
}

export interface UnremovedSoundFile {
    soundId: string;
    filename: string;
    error: string;
}

export interface SoundReporter {
    uploaded(file: UploadedSoundFile): void;
    deleted(file: SoundFile): void;
    // The file of a jingle could not be removed from the disk: the deletion goes on (US-017/CA-21), the refusal of a name taken too (#205).
    deleteFileError(file: UnremovedSoundFile): void;
}
