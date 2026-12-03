import { z } from 'zod';
import { emailSchema, nameSchema } from './order';

/**
 * Eingaben rund um den Tanzkurs. Wie im Shop gilt: Der Browser liefert Namen, E-Mail und
 * Wünsche – niemals einen Preis. Der kommt beim Anlegen aus den Einstellungen.
 */

export const DANCE_GENDERS = ['GIRL', 'BOY', 'OTHER'] as const;
export type DanceGenderValue = (typeof DANCE_GENDERS)[number];

export const DANCE_GENDER_LABEL: Record<DanceGenderValue, string> = {
  GIRL: 'Mädchen',
  BOY: 'Junge',
  OTHER: 'Divers / keine Angabe',
};

/**
 * Partnercodes werden abgetippt, oft vom Handy eines anderen. Deshalb großzügig beim
 * Lesen: Kleinbuchstaben, Leerzeichen und Bindestriche sind egal, und die im Alphabet
 * fehlenden Buchstaben werden wie in Crockford-Base32 auf ihre Doppelgänger abgebildet
 * (O → 0, I und L → 1).
 */
export function normalizePartnerCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export const partnerCodeSchema = z
  .string()
  .transform(normalizePartnerCode)
  .pipe(z.string().regex(/^[0-9A-HJKMNP-TV-Z]{6}$/, 'Der Code hat 6 Zeichen, z. B. 7F4K92.'));

export const danceRegistrationSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  email: emailSchema,
  gender: z.enum(DANCE_GENDERS, { error: 'Bitte auswählen' }),
  /** Leer = noch ohne Partnerin oder Partner. */
  partnerCode: z.union([z.literal(''), partnerCodeSchema]).optional(),
  acceptedTerms: z.literal(true, { error: 'Bitte bestätigen' }),
});

export type DanceRegistrationInput = z.infer<typeof danceRegistrationSchema>;

const dateTimeLocalSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Ungültiges Datum')
  .optional()
  .or(z.literal(''));

export const danceSettingsSchema = z.object({
  published: z.boolean(),
  title: z.string().trim().min(2, 'Mindestens 2 Zeichen').max(120),
  description: z.string().trim().max(10000),
  /** "20,00" aus dem Formular, wird zu Cent normalisiert. */
  price: z.string().trim().min(1, 'Preis fehlt').max(12),
  registrationStartAt: dateTimeLocalSchema,
  registrationEndAt: dateTimeLocalSchema,
  maxParticipants: z.union([z.literal(''), z.coerce.number().int().min(1).max(10000)]),
  terms: z.string().trim().max(10000),
});
