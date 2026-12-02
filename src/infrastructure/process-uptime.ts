import { Uptime } from "../common/uptime.interface";

export class ProcessUptime implements Uptime {
    seconds(): number {
        return process.uptime()
    }
}
