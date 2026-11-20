import type { ReleaseNativeIO } from '@foundation/release-runtime/native-io-v3';
import type { IdentityTicket } from '@foundation/session/lite';

export type {
  ReleaseNativeFiles,
  ReleaseNativeIO,
} from '@foundation/release-runtime/native-io-v3';
export type PortableReleaseIOOptions = Readonly<{
  controlTimeoutMs?: number;
  digest(text: string): Promise<string>;
  internalHost: boolean;
  origin: string;
  scopeKey: string;
  signal: AbortSignal;
  ticket: IdentityTicket;
}>;
/** Each host supplies its real native backend. No protocol discovery or fallback here. */
export type PortableReleaseIOFactory = (
  options: PortableReleaseIOOptions,
) => Promise<ReleaseNativeIO>;

export async function createPortableReleaseIO(
  options: {
    factory: PortableReleaseIOFactory;
    resources: Readonly<{
      assertCurrent(ticket: IdentityTicket): void;
      capture(): IdentityTicket;
      signal: AbortSignal;
    }>;
  } & Omit<PortableReleaseIOOptions, 'ticket'>,
): Promise<ReleaseNativeIO> {
  const { factory, resources, ...input } = options;
  const ticket = resources.capture();
  const check = () => {
    if (input.signal.aborted || resources.signal.aborted)
      throw new Error('release-native-closed');
    resources.assertCurrent(ticket);
  };
  check();
  const io = await factory({ ...input, ticket });
  try {
    check();
    const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
      check();
      const value = await work();
      check();
      return value;
    };
    const files: ReleaseNativeIO['files'] = {
      async acquireModuleLock(name, timeout) {
        check();
        const token = await io.files.acquireModuleLock(name, timeout);
        try {
          check();
          return token;
        } catch (error) {
          await io.files.releaseModuleLock(token);
          throw error;
        }
      },
      // Negative release and disposal never need a current ticket.
      fileUrl: (path) => guarded(() => io.files.fileUrl(path)),
      inspectFile: (path) => guarded(() => io.files.inspectFile(path)),
      listChildren: (path) => guarded(() => io.files.listChildren(path)),
      mkdir: (path) => guarded(() => io.files.mkdir(path)),
      moveDirectory: (source, target) =>
        guarded(() => io.files.moveDirectory(source, target)),
      readText: (path) => guarded(() => io.files.readText(path)),
      releaseModuleLock: (token) => io.files.releaseModuleLock(token),
      removeTree: (path) => guarded(() => io.files.removeTree(path)),
      writeTextAtomic: (path, text) =>
        guarded(() => io.files.writeTextAtomic(path, text)),
    };
    return {
      ...io,
      async createDownloader(context) {
        check();
        const downloader = await io.createDownloader(context);
        try {
          check();
        } catch (error) {
          await downloader.dispose();
          throw error;
        }
        return {
          dispose: () => downloader.dispose(),
          download: (input) => guarded(() => downloader.download(input)),
        };
      },
      executionFiles(launch, context) {
        check();
        const execution = io.executionFiles(launch, context);
        return {
          fileUrl: (path) => guarded(() => execution.fileUrl(path)),
          readText: (path) => guarded(() => execution.readText(path)),
        };
      },
      files,
      network: Object.assign(
        (...arguments_: Parameters<typeof io.network>) =>
          guarded(() => io.network(...arguments_)),
        { dispose: () => io.network.dispose() },
      ),
    };
  } catch (error) {
    // Disposal is negative authorization and must still physically drain a stale owner.
    await io.network.dispose();
    throw error;
  }
}
