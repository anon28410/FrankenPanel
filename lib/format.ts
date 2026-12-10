/**
 * Format an ISO timestamp deterministically in UTC (`HH:MM:SS UTC`)
 * so SSR HTML and client hydration always match regardless of locale/timezone.
 */
export function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${date.toISOString().slice(11, 19)} UTC`;
}

/**
 * Format an ISO timestamp deterministically in UTC (`YYYY-MM-DD HH:MM UTC`)
 * so SSR HTML and client hydration always match regardless of locale/timezone.
 */
export function formatUtcDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const isoStr = date.toISOString();
  return `${isoStr.slice(0, 10)} ${isoStr.slice(11, 16)} UTC`;
}
