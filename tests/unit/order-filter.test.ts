import { describe, expect, it } from 'vitest';
import { orderFilterSchema } from '@/lib/validation/admin';

/**
 * Das GET-Formular der Bestellübersicht schickt für "Alle" leere Werte. Früher ließ ein
 * einziger leerer Wert die ganze Prüfung scheitern – und damit fielen alle Filter weg.
 */
describe('Filter der Bestellübersicht', () => {
  it('behandelt leere Felder als "kein Filter" und behält die übrigen', () => {
    const filter = orderFilterSchema.parse({
      suche: 'Muster',
      produkt: '',
      zahlung: 'PAID',
      sammelbestellung: '',
      ausgabe: '',
    });
    expect(filter).toEqual({ suche: 'Muster', zahlung: 'PAID', seite: 1 });
  });

  it('verwirft nur den kaputten Wert, nicht die anderen', () => {
    const filter = orderFilterSchema.parse({ zahlung: 'BEZAHLT', ausgabe: 'NOT_DISTRIBUTED', seite: 'x' });
    expect(filter).toEqual({ ausgabe: 'NOT_DISTRIBUTED', seite: 1 });
  });

  it('nimmt eine Produkt-ID, aber keine beliebigen Zeichen', () => {
    expect(orderFilterSchema.parse({ produkt: 'cmx6882t40000pj7dgnkicmcb' }).produkt).toBe('cmx6882t40000pj7dgnkicmcb');
    expect(orderFilterSchema.parse({ produkt: "x' OR 1=1" }).produkt).toBeUndefined();
  });

  it('nimmt bei doppelten Parametern den ersten', () => {
    expect(orderFilterSchema.parse({ zahlung: ['PAID', 'FAILED'], seite: ['2', '3'] })).toEqual({ zahlung: 'PAID', seite: 2 });
  });

  it('nimmt Größen wie XL oder 3XL, aber keine Sonderzeichen', () => {
    expect(orderFilterSchema.parse({ groesse: '3XL' }).groesse).toBe('3XL');
    expect(orderFilterSchema.parse({ groesse: '<script>' }).groesse).toBeUndefined();
  });
});
