import { describe, expect, it } from 'vitest';
import { danceRegistrationSchema, normalizePartnerCode, partnerCodeSchema } from '@/lib/validation/dance';

describe('Partnercode', () => {
  it('verzeiht Kleinbuchstaben, Leerzeichen, Bindestriche und Verwechsler', () => {
    expect(normalizePartnerCode(' 7f4-k92 ')).toBe('7F4K92');
    expect(normalizePartnerCode('o1lI')).toBe('0111');
  });

  it('akzeptiert nur sechs Zeichen aus dem Alphabet', () => {
    expect(partnerCodeSchema.safeParse('7f4k92').success).toBe(true);
    expect(partnerCodeSchema.safeParse('7F4K9').success).toBe(false);
    expect(partnerCodeSchema.safeParse('7F4KU2').success).toBe(false);
  });
});

describe('Anmeldeformular', () => {
  const base = { firstName: 'Lena', lastName: 'Muster', email: 'Lena@Example.de', gender: 'GIRL', acceptedTerms: true };

  it('normalisiert die E-Mail-Adresse und lässt den Code optional', () => {
    const parsed = danceRegistrationSchema.parse({ ...base, partnerCode: '' });
    expect(parsed.email).toBe('lena@example.de');
  });

  it('verlangt die Bestätigung der Bedingungen', () => {
    expect(danceRegistrationSchema.safeParse({ ...base, acceptedTerms: false }).success).toBe(false);
  });

  it('verlangt Junge, Mädchen oder Divers', () => {
    const { gender: _omitted, ...withoutGender } = base;
    expect(danceRegistrationSchema.safeParse(withoutGender).success).toBe(false);
    expect(danceRegistrationSchema.safeParse({ ...base, gender: 'HERR' }).success).toBe(false);
    expect(danceRegistrationSchema.safeParse({ ...base, gender: 'BOY' }).success).toBe(true);
  });
});
