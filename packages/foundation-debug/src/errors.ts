export class DebugControllerError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "DebugControllerError";
    this.code = code;
  }
}
