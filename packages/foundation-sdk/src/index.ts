import { ModuleScope } from "../../foundation-core/src/index.ts";
export type CallEnvelope<T> = {
  protocolVersion: 1;
  requestId: string;
  moduleId: string;
  sessionId: string;
  capability: string;
  payload: T;
};
export type Capability = { name: string; protocolVersions: readonly number[] };
const requestSequences = new WeakMap<ModuleScope, number>();
export class FoundationClient {
  readonly scope: ModuleScope;
  private capabilities: Map<string, readonly number[]>;
  constructor(scope: ModuleScope, capabilities: readonly Capability[]) {
    this.scope = scope;
    this.capabilities = new Map();
    for (const capability of capabilities) {
      if (this.capabilities.has(capability.name))
        throw new Error(`Duplicate capability: ${capability.name}`);
      this.capabilities.set(capability.name, [...capability.protocolVersions]);
    }
  }
  supports(capability: string, protocolVersion = 1): boolean {
    return (
      this.capabilities.get(capability)?.includes(protocolVersion) ?? false
    );
  }
  call<Input, Output>(
    capability: string,
    payload: Input,
    transport: (
      request: CallEnvelope<Input>,
      signal: AbortSignal,
    ) => Promise<Output>,
    options: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<Output> {
    if (!this.supports(capability))
      return Promise.reject(
        new Error(`Unsupported capability or protocol: ${capability}`),
      );
    const sequence = (requestSequences.get(this.scope) ?? 0) + 1;
    requestSequences.set(this.scope, sequence);
    const request: CallEnvelope<Input> = {
      ...this.scope.identity,
      protocolVersion: 1,
      requestId: `${this.scope.identity.sessionId}:${sequence}`,
      capability,
      payload,
    };
    return this.scope.run((signal) => transport(request, signal), options);
  }
}
