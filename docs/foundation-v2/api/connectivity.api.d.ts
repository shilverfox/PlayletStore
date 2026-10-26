export type Connectivity = Readonly<{
    schemaVersion: 1;
    realmId: string;
    sequence: number;
    connection: 'connected' | 'disconnected' | 'unknown';
    type: 'wifi' | 'cellular' | 'ethernet' | 'vpn' | 'other' | 'none' | 'unknown';
    validated: 'yes' | 'no' | 'unknown';
    expensive: boolean | null;
    constrained: boolean | null;
}>;
export type Observation = {
    kind: 'state';
    state: Connectivity;
} | {
    kind: 'closed';
    reason: 'disposed' | 'unavailable' | 'invalid';
};
export declare function validateConnectivity(raw: unknown): Connectivity;
export declare class ConnectivityObserver {
    private closed;
    private state?;
    private terminal?;
    private listeners;
    private pending?;
    private remove?;
    private queued;
    private publishing;
    private deliveries;
    constructor(privateNative: {
        getSnapshot: (request: {
            protocolVersion: 1;
        }) => Promise<unknown>;
    }, privateEvents: {
        addListener: (name: string, fn: (v: unknown) => void) => {
            remove: () => void;
        };
    });
    private readonly read;
    private readonly events;
    subscribe(fn: (v: Observation) => void): () => void;
    private publish;
    start(): Promise<void>;
    private accept;
    dispose(): void;
    private finish;
}
/** Advisory policy only: a network change never replays a write or guarantees server reachability. */
export declare function permitsPrefetch(s: Connectivity): boolean;
