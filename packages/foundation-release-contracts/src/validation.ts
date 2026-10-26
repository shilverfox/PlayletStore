export class ReleaseError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "ReleaseError";
    this.code = code;
  }
}

export function fail(code: string): never {
  throw new ReleaseError(code);
}

export function object(
  value: any,
  required: string[],
  optional: string[] = [],
): void {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    required.some((k) => !Object.hasOwn(value, k)) ||
    Object.keys(value).some((k) => ![...required, ...optional].includes(k))
  )
    fail("invalid-schema");
}
