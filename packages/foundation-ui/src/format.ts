export type UIFormatResult = Readonly<{
  status: "formatted" | "unsupported" | "invalid";
  text: string;
}>;
export function formatUINumber(
  value: number,
  locale: string,
  options: Intl.NumberFormatOptions = {},
): UIFormatResult {
  if (!Number.isFinite(value)) return { status: "invalid", text: "—" };
  try {
    if (
      typeof Intl === "undefined" ||
      typeof Intl.NumberFormat !== "function" ||
      Intl.NumberFormat.supportedLocalesOf(locale).length !== 1
    )
      return { status: "unsupported", text: String(value) };
    return {
      status: "formatted",
      text: new Intl.NumberFormat(locale, options).format(value),
    };
  } catch {
    return { status: "unsupported", text: String(value) };
  }
}
export function formatUIDate(
  value: number | Date,
  locale: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {},
): UIFormatResult {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { status: "invalid", text: "—" };
  try {
    if (
      typeof Intl === "undefined" ||
      typeof Intl.DateTimeFormat !== "function" ||
      !timeZone ||
      Intl.DateTimeFormat.supportedLocalesOf(locale).length !== 1
    )
      return { status: "unsupported", text: date.toISOString() };
    return {
      status: "formatted",
      text: new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(
        date,
      ),
    };
  } catch {
    return { status: "unsupported", text: date.toISOString() };
  }
}
