import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Shortest term any search box acts on, so a single keystroke never scans the estate. */
export const SEARCH_MIN_CHARS = 3

/** True when a typed term is long enough to search on. */
export function isSearchable(term: string): boolean {
  return term.trim().length >= SEARCH_MIN_CHARS
}

/** Groups thousands so large inventory counts stay readable (198,045). */
export function formatCount(value: number): string {
  return value.toLocaleString("en-US")
}

/**
 * The end user's own time zone, resolved from their browser/OS — which mirrors
 * each user's Windows / Power Platform personal regional setting. Dataverse
 * stores date/time values in UTC; the UI renders them in the signed-in user's
 * local zone, so every user sees times in their own time zone.
 */
export const USER_TIME_ZONE =
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"

/** Returns the YYYY-MM-DD calendar-day key for a date, evaluated in the user's time zone. */
export function userDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: USER_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}

/**
 * Render a Dataverse UTC timestamp in the signed-in user's time zone. Returns
 * an empty string for missing or unparseable values so callers can render a
 * placeholder without repeating the guard.
 */
export function formatDateTime(
  iso?: string | null,
  options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }
): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: USER_TIME_ZONE }).format(date)
}
