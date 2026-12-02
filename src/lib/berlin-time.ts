/**
 * Umrechnung zwischen <input type="datetime-local"> und gespeicherten Zeitpunkten.
 *
 * Formulare im Adminbereich arbeiten in deutscher Ortszeit, gespeichert wird UTC. Beide
 * Richtungen stehen hier an einer Stelle, damit Shop und Tanzkurs gleich rechnen.
 */

/** "2026-09-20T12:00" im Browser ist lokale Zeit; ohne Zeitzone wäre die Auslegung Zufall. */
export function parseBerlinDateTime(value: string | undefined): Date | null {
  if (!value) return null;

  // Europe/Berlin ist je nach Datum UTC+1 oder UTC+2. Der Versatz wird für genau diesen
  // Zeitpunkt bestimmt, statt eine feste Stunde anzunehmen.
  const naive = new Date(`${value}:00Z`);
  if (Number.isNaN(naive.getTime())) return null;

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Berlin',
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(naive).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
  ) as Record<string, string>;

  const asBerlin = Date.UTC(
    Number(parts['year']),
    Number(parts['month']) - 1,
    Number(parts['day']),
    Number(parts['hour'] === '24' ? '0' : parts['hour']),
    Number(parts['minute']),
    Number(parts['second']),
  );

  const offsetMs = asBerlin - naive.getTime();
  return new Date(naive.getTime() - offsetMs);
}

/**
 * Wandelt einen gespeicherten Zeitpunkt (UTC) in den Wert um, den ein
 * <input type="datetime-local"> erwartet – und zwar in deutscher Ortszeit.
 * Ohne diese Umrechnung stünde im Formular je nach Jahreszeit eine oder zwei Stunden daneben.
 */
export function toBerlinDateTimeLocal(value: Date | null): string {
  if (!value) return '';

  const parts = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(value);

  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '00';

  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}
