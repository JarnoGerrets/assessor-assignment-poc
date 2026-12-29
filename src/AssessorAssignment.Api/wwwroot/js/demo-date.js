// The API sends a calendar date, so format it without a browser-local time conversion.
const date = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'long', timeZone: 'UTC' });

export function demoDateLabel(referenceDate) {
  return referenceDate ? `Demodatum · ${date.format(new Date(referenceDate))}` : '';
}
