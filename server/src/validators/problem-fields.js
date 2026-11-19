import { z } from "zod";

function isHttpUrl(value) {
  // URL() also accepts shorthand and silently repairs extra slashes and backslashes.
  if (!/^https?:\/\/[^/?#\\\s]/i.test(value)) return false;
  if (/[\s\\\x00-\x1f\x7f]|%(?![a-f0-9]{2})/iu.test(value)) return false;
  try {
    const { hostname } = new URL(value);
    if (hostname.startsWith("[")) return true; // URL has already validated IPv6.
    const host = hostname.replace(/\.$/, "");
    return host.length <= 253 && host.split(".").every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  } catch {
    return false;
  }
}

export const problemUrl = z.string({ error: "Invalid value type" }).trim().max(2048)
  .refine(isHttpUrl, "Expected an absolute HTTP or HTTPS URL with a valid hostname");

export const problemTags = z.array(
  z.string().trim().min(1).max(50).refine((tag) => !tag.includes(","), "Tags cannot contain commas")
).max(20).transform((tags) => [...new Set(tags)]);

// Normalize ISO minute precision and basic offsets before checking the calendar.
// Leave the fractional seconds intact until the dates have been compared.
const isoInstant = z.union([z.iso.date(), z.iso.datetime({ offset: true })], { error: "Invalid solved date" });
export const solvedDate = z.string().transform((value) => {
  if (!value.includes("T")) return value;
  return value.replace(/(T\d{2}:\d{2})(?=Z|[+-])/, "$1:00")
    .replace(/([+-]\d{2})(\d{2})?$/, (_, hours, minutes) => hours + ":" + (minutes ?? "00"));
}).pipe(isoInstant);

export function solvedDatesInOrder(first, last) {
  const difference = Date.parse(last) - Date.parse(first);
  if (difference !== 0) return difference > 0;
  // BSON dates have millisecond precision. Check any finer input precision before storage.
  const remainder = (value) => (value.match(/\.(\d+)/)?.[1] ?? "").slice(3);
  const start = remainder(first);
  const end = remainder(last);
  const precision = Math.max(start.length, end.length);
  return end.padEnd(precision, "0") >= start.padEnd(precision, "0");
}
