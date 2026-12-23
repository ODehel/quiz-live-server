import { Pause } from "../common/pause.interface";

export class SystemPause implements Pause {
    for(delayMs: number): void {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    }
}
