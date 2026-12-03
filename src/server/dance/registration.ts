import 'server-only';
import { prisma } from '../db';
import { createOrderNumber, createPartnerCode, createPublicToken } from '../crypto/tokens';
import { evaluateDanceWindow, getDanceSettings, hasFreeSpot } from './settings';
import type { DanceRegistrationInput } from '@/lib/validation/dance';

/**
 * Anlegen einer Tanzkurs-Anmeldung (noch unbezahlt).
 *
 * Reihenfolge wie beim Shop: Zeitraum und Plätze werden hier – unmittelbar vor dem
 * Anlegen – erneut geprüft, nicht nur beim Rendern des Formulars. Der Preis kommt aus den
 * Einstellungen und wird als Snapshot gespeichert; Stripe muss später genau ihn melden.
 */

export type CreateRegistrationResult =
  | { ok: true; registrationId: string }
  | { ok: false; code: 'CLOSED' | 'FULL' | 'PARTNER'; message: string }
  /** Mit dieser Adresse läuft schon eine Anmeldung – der Aufrufer schickt ihr den Link. */
  | { ok: false; code: 'DUPLICATE'; existingId: string };

const MAX_TOKEN_ATTEMPTS = 5;

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 'P2002';
}

/** Die Person, die über Code oder Einladung als Wunschpartner angegeben wurde. */
export async function findInviter(params: { partnerCode?: string; inviteToken?: string }) {
  const where = params.inviteToken
    ? { inviteToken: params.inviteToken }
    : params.partnerCode
      ? { partnerCode: params.partnerCode }
      : null;
  if (!where) return null;

  const inviter = await prisma.danceRegistration.findUnique({
    where,
    select: { id: true, firstName: true, lastName: true, paymentStatus: true, partnerId: true },
  });
  // Code und Einladungslink gibt es erst nach der Zahlung – eine unbezahlte Anmeldung
  // ist für andere nicht auffindbar.
  if (!inviter || inviter.paymentStatus !== 'PAID') return null;
  return inviter;
}

export async function createDanceRegistration(
  input: Omit<DanceRegistrationInput, 'acceptedTerms'> & { inviteToken?: string },
): Promise<CreateRegistrationResult> {
  const settings = await getDanceSettings();

  const window = evaluateDanceWindow(settings);
  if (!window.isOpen) {
    return {
      ok: false,
      code: 'CLOSED',
      message:
        window.state === 'NOT_STARTED' ? 'Die Anmeldung hat noch nicht begonnen.' : 'Die Anmeldung ist bereits geschlossen.',
    };
  }

  // Eine Adresse, eine laufende Anmeldung. Abgemeldete oder erstattete zählen nicht.
  const existing = await findActiveRegistrationByEmail(input.email);
  if (existing) return { ok: false, code: 'DUPLICATE', existingId: existing.id };

  if (!(await hasFreeSpot(settings))) {
    return { ok: false, code: 'FULL', message: 'Der Tanzkurs ist leider ausgebucht.' };
  }

  let requestedPartnerId: string | null = null;
  if (input.inviteToken || input.partnerCode) {
    const inviter = await findInviter({
      ...(input.inviteToken ? { inviteToken: input.inviteToken } : {}),
      ...(input.partnerCode ? { partnerCode: input.partnerCode } : {}),
    });
    if (!inviter) return { ok: false, code: 'PARTNER', message: 'Diesen Partnercode gibt es nicht.' };
    if (inviter.partnerId) {
      return {
        ok: false,
        code: 'PARTNER',
        message: `${inviter.firstName} ${inviter.lastName} hat schon eine Tanzpartnerin bzw. einen Tanzpartner. Melde dich ohne Code an – auf deiner Anmeldeseite siehst du dann, wer noch jemanden sucht.`,
      };
    }
    requestedPartnerId = inviter.id;
  }

  for (let attempt = 0; attempt < MAX_TOKEN_ATTEMPTS; attempt += 1) {
    try {
      const created = await prisma.danceRegistration.create({
        data: {
          registrationNumber: createOrderNumber('TK'),
          publicToken: createPublicToken(),
          inviteToken: createPublicToken(),
          partnerCode: createPartnerCode(),
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          gender: input.gender,
          requestedPartnerId,
          amountCents: settings.priceCents,
        },
        select: { id: true },
      });
      return { ok: true, registrationId: created.id };
    } catch (error) {
      // Kollision bei Nummer oder Partnercode: neu würfeln. Bei 30 Bit und ~100 Anmeldungen
      // passiert das praktisch nie, muss aber trotzdem sauber behandelt werden.
      if (isUniqueConstraintError(error) && attempt < MAX_TOKEN_ATTEMPTS - 1) continue;
      throw error;
    }
  }

  throw new Error('Anmeldung konnte nicht angelegt werden');
}

export async function findRegistrationByPublicToken(token: string) {
  return prisma.danceRegistration.findUnique({
    where: { publicToken: token },
    include: {
      partner: { select: { firstName: true, lastName: true } },
      requestedPartner: { select: { firstName: true, lastName: true } },
    },
  });
}

/** Die laufende Anmeldung zu einer E-Mail-Adresse (abgemeldete und erstattete zählen nicht). */
export async function findActiveRegistrationByEmail(email: string) {
  return prisma.danceRegistration.findFirst({
    where: { email, paymentStatus: { in: ['PENDING', 'FAILED', 'PAID'] } },
    select: { id: true },
    orderBy: { createdAt: 'desc' },
  });
}

export async function findInviteByToken(inviteToken: string) {
  return prisma.danceRegistration.findUnique({
    where: { inviteToken },
    select: { id: true, firstName: true, lastName: true, paymentStatus: true, partnerId: true },
  });
}
