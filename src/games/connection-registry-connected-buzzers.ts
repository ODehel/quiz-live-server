import { ConnectionRegistry } from "../websocket/connection-registry";
import { ConnectedBuzzer, ConnectedBuzzers } from "./connected-buzzers.interface";

export class ConnectionRegistryConnectedBuzzers implements ConnectedBuzzers {
    constructor(private readonly registry: ConnectionRegistry) {
    }

    inConnectionOrder(): ConnectedBuzzer[] {
        return this.registry.players().map(({ sub, username }) => ({ sub, username }));
    }
}
