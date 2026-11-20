import type { IdentityTicket } from '@foundation/session/lite';
export type PortableImageBinding = {
  cancelPortable(requestId: string): Promise<unknown>;
  loadPortable(input: {
    moduleId: string;
    public: boolean;
    requestId: string;
    ticket: IdentityTicket;
    uri: string;
  }): Promise<{ token: string }>;
  readonly portableImage: 1;
  releasePortable(token: string): Promise<unknown>;
};
/** Physical cancellation and late-result rejection both belong to this owner. */
export function portableImageRequest(options: {
  moduleId: string;
  native: PortableImageBinding;
  public: boolean;
  requestId: string;
  resources: {
    assertCurrent(ticket: IdentityTicket): void;
    capture(): IdentityTicket;
    signal: AbortSignal;
  };
  uri: string;
}) {
  const {
    moduleId,
    native,
    public: isPublic,
    requestId,
    resources,
    uri,
  } = options;
  const candidate = native as Partial<PortableImageBinding> | undefined;
  if (
    candidate?.portableImage !== 1 ||
    typeof candidate.loadPortable !== 'function' ||
    typeof candidate.cancelPortable !== 'function' ||
    typeof candidate.releasePortable !== 'function'
  )
    throw new Error('image-portable-provider-required');
  const ticket = resources.capture();
  let ended = false,
    token: string | undefined;
  const cancel = () => {
    ended = true;
    void native.cancelPortable(requestId).catch(() => {});
    if (token) {
      const current = token;
      token = undefined;
      void native.releasePortable(current).catch(() => {});
    }
  };
  resources.signal.addEventListener('abort', cancel, { once: true });
  const promise = (async () => {
    if (resources.signal.aborted) throw new Error('image-owner-ended');
    const reply = await native.loadPortable({
      moduleId,
      public: isPublic,
      requestId,
      ticket,
      uri,
    });
    const rawReply = reply as null | Partial<{ token: unknown }> | undefined;
    if (!rawReply || typeof rawReply.token !== 'string' || !rawReply.token)
      throw new Error('image-portable-reply');
    try {
      resources.assertCurrent(ticket);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ended/signal can change while awaiting native.loadPortable.
      if (ended || resources.signal.aborted)
        throw new Error('image-owner-ended');
    } catch (error) {
      await native.releasePortable(rawReply.token);
      throw error;
    }
    token = rawReply.token;
    return rawReply.token;
  })();
  return {
    dispose() {
      resources.signal.removeEventListener('abort', cancel);
      cancel();
    },
    promise,
  };
}
