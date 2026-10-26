/** Native constructors only. This factory is never an RN bridge method. */
export type SecurityErrorFactory = (code: string, message: string) => Error;
export class FoundationSecurityError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
export function defaultSecurityErrorFactory(code: string, message: string): Error {
  return new FoundationSecurityError(code, message);
}
