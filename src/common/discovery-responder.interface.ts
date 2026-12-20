// What answers the buzzers looking for the hub on the network (US-023): started before the hub listens, stopped with it.
export interface DiscoveryResponder {
    start(): Promise<void>
    stop(): Promise<void>
}
