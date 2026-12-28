// Plan dates are Oman dates (UTC+4) wherever the reader is. A paid period ends at 00:00 the day after its last day, so its end is shown as that
// last day: "Jan 28", never the 29th.
const OMAN_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Muscat' });

const format = (time: number): string => (Number.isFinite(time) ? OMAN_DAY.format(time) : 'Not available');

/** The Oman calendar day of an instant, for example "Jan 29, 2028". */
export function formatOmanDay(value: string | null | undefined): string {
  return value ? format(new Date(value).getTime()) : 'Not available';
}

/** The last day of a period that ends at `endsAt`. */
export function formatLastOmanDay(endsAt: string | null | undefined): string {
  return endsAt ? format(new Date(endsAt).getTime() - 1) : 'Not available';
}
