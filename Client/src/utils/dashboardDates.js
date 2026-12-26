const localDayFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
export const localDay = value => localDayFormat.format(value);
export const dayLabel = day => day ? dateFormat.format(new Date(day.slice(0, 10) + 'T00:00:00Z')) : 'Undated';

export function inPeriod(range) {
  const from = range.start && localDay(range.start);
  const through = range.end && localDay(range.end);
  return day => (!from && !through) || (day && (!from || day >= from) && (!through || day <= through));
}

// Show the most recent twelve calendar months containing the selected data span.
export function monthlySeries(records, getDay, fields) {
  const buckets = new Map();
  const zero = Object.fromEntries(Object.keys(fields).map(key => [key, 0]));
  for (const record of records) {
    const month = getDay(record)?.slice(0, 7);
    if (!month) continue;
    const bucket = buckets.get(month) ?? { ...zero };
    for (const [key, value] of Object.entries(fields)) bucket[key] += value(record);
    buckets.set(month, bucket);
  }
  if (!buckets.size) return [];
  const months = [...buckets.keys()].sort();
  const cursor = new Date(months.at(-1) + '-01T00:00:00Z');
  const result = [];
  while (result.length < 12) {
    const key = cursor.toISOString().slice(0, 7);
    if (key < months[0]) break;
    result.unshift({ label: monthFormat.format(cursor), ...(buckets.get(key) ?? zero) });
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  return result;
}
