import { ConnectionRegistry } from "../websocket/connection-registry";
import { buzzerSubOf } from "./buzzer-sub";
import { ConnectedBuzzer, ConnectedBuzzers } from "./connected-buzzers.interface";

export class ConnectionRegistryConnectedBuzzers implements ConnectedBuzzers {
    constructor(private readonly registry: ConnectionRegistry) {
    }

    inConnectionOrder(): ConnectedBuzzer[] {
        // An ISO 8601 UTC string of fixed width sorts as the instant does.
        return this.registry.players()
            .sort((first, second) => first.connectedAt.localeCompare(second.connectedAt))
            .map(({ sub, username }) => ({ sub: buzzerSubOf(sub), username }));
    }
}
