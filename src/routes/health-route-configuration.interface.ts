import { Clock } from "../common/clock.interface";
import { Uptime } from "../common/uptime.interface";

export interface HealthRouteConfiguration {
    clock: Clock;
    uptime: Uptime;
    version: string;
}
