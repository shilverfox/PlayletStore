declare function moduleFallback(): {
  name: "foundation-module-fallback";
  errorLoadRemote(context: {
    id: string;
    lifecycle: string;
    from?: string;
  }):
    | { __esModule: true; default: () => unknown }
    | (() => { __esModule: true; default: () => unknown })
    | undefined;
};
export = moduleFallback;
