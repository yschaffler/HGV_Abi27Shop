import 'server-only';
import type Stripe from 'stripe';
import { prisma } from '../db';
import { appUrl } from '../env';
import { logger } from '../logger';
import { stripe } from '../stripe/client';
import { paymentMethodTypes } from '../stripe/payment-methods';
import type { ConfirmationResult } from '../mail/order-confirmation';
import type { WebhookProcessResult } from '../stripe/webhook';
import { sendDanceConfirmation, sendDancePairedNotice } from './mail';
import { pairRegistrations } from './pairing';
import { getDanceSettings, hasFreeSpot } from './settings';

/**
 * Zahlung der Tanzkurs-Anmeldung über Stripe Checkout.
 *
 * Es gelten dieselben Regeln wie bei den Bestellungen (siehe stripe/webhook.ts):
 * bezahlt wird nur, was Stripe bestätigt; Session-ID, Betrag und Währung müssen zur
 * gespeicherten Anmeldung passen; Statuswechsel sind bedingte Updates.
 *
 * Unterschieden werden Tanzkurs- und Shop-Zahlungen über `metadata.kind = "dance"`. Die
 * Metadaten setzt ausschließlich dieser Server beim Anlegen der Session, und Stripe
 * signiert die Webhooks – von außen lässt sich daran nichts drehen.
 */

const SESSION_LIFETIME_SECONDS = 30 * 60;
const KIND = 'dance';

export function isDanceSession(session: Pick<Stripe.Checkout.Session, 'metadata'>): boolean {
  return session.metadata?.['kind'] === KIND;
}

function registrationIdFromSession(session: Stripe.Checkout.Session): string | null {
  return session.metadata?.['danceRegistrationId'] ?? null;
}

type SessionTarget = {
  id: string;
  registrationNumber: string;
  publicToken: string;
  email: string;
  amountCents: number;
  paymentAttempts: number;
};

async function createSession(target: SessionTarget, title: string): Promise<{ url: string; sessionId: string }> {
  const session = await stripe().checkout.sessions.create(
    {
      mode: 'payment',
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'eur',
            unit_amount: target.amountCents,
            product_data: { name: `${title} · Anmeldung ${target.registrationNumber}` },
          },
        },
      ],
      customer_email: target.email,
      client_reference_id: `dance_${target.id}`,
      metadata: { kind: KIND, danceRegistrationId: target.id, registrationNumber: target.registrationNumber },
      payment_intent_data: {
        metadata: { kind: KIND, danceRegistrationId: target.id, registrationNumber: target.registrationNumber },
        description: `${title} ${target.registrationNumber}`,
      },
      ...(paymentMethodTypes() ? { payment_method_types: paymentMethodTypes() } : {}),
      locale: 'de',
      expires_at: Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS,
      success_url: appUrl(`/tanzkurs/anmeldung/${target.publicToken}?zahlung=erfolgreich`),
      cancel_url: appUrl(`/tanzkurs/anmeldung/${target.publicToken}?zahlung=abgebrochen`),
    },
    // Je Versuch ein eigener Schlüssel: Sonst gäbe Stripe beim Nachholen die alte,
    // inzwischen abgelaufene Session zurück.
    { idempotencyKey: `dance-checkout:${target.id}:${target.paymentAttempts}` },
  );

  if (!session.url) throw new Error('Stripe hat keine Checkout-URL geliefert');

  await prisma.danceRegistration.update({
    where: { id: target.id },
    data: { stripeCheckoutSessionId: session.id },
  });

  logger.info('Tanzkurs-Checkout erstellt', {
    registrationNumber: target.registrationNumber,
    sessionId: session.id,
    amountCents: target.amountCents,
  });

  return { url: session.url, sessionId: session.id };
}

export async function createDanceCheckoutSession(registrationId: string): Promise<{ url: string }> {
  const [registration, settings] = await Promise.all([
    prisma.danceRegistration.findUniqueOrThrow({ where: { id: registrationId } }),
    getDanceSettings(),
  ]);
  const { url } = await createSession(registration, settings.title);
  return { url };
}

export type DanceResumeResult = { ok: true; url: string } | { ok: false; message: string };

/**
 * Neue Checkout-Session für eine noch nicht bezahlte Anmeldung. Wie beim Shop: Ist die
 * alte Session doch bezahlt, wird gebucht statt ein zweites Mal kassiert, und eine noch
 * offene alte Session wird beendet, damit nicht zwei Zahlungen parallel laufen.
 */
export async function resumeDanceCheckout(registrationId: string): Promise<DanceResumeResult> {
  const [registration, settings] = await Promise.all([
    prisma.danceRegistration.findUnique({ where: { id: registrationId } }),
    getDanceSettings(),
  ]);

  if (!registration) return { ok: false, message: 'Anmeldung nicht gefunden.' };
  if (registration.paymentStatus === 'PAID') return { ok: false, message: 'Diese Anmeldung ist bereits bezahlt.' };
  if (registration.paymentStatus !== 'PENDING' && registration.paymentStatus !== 'FAILED') {
    return { ok: false, message: 'Diese Anmeldung kann nicht mehr bezahlt werden.' };
  }

  // Der Preis-Snapshot der Anmeldung gilt weiter. Die Platzgrenze aber neu prüfen: Wer
  // nach Stunden zurückkommt, hat keinen Platz mehr reserviert.
  if (!(await hasFreeSpot(settings, { excludeId: registration.id }))) {
    return { ok: false, message: 'Der Tanzkurs ist inzwischen ausgebucht.' };
  }

  if (registration.stripeCheckoutSessionId) {
    try {
      const previous = await stripe().checkout.sessions.retrieve(registration.stripeCheckoutSessionId);
      if (previous.payment_status === 'paid') {
        await applyPaidDanceSession(previous);
        return { ok: false, message: 'Die Zahlung ist bereits eingegangen. Bitte die Seite neu laden.' };
      }
      if (previous.status === 'open') {
        await stripe().checkout.sessions.expire(registration.stripeCheckoutSessionId);
      }
    } catch (error) {
      logger.warn('Alte Tanzkurs-Session konnte nicht geprüft werden', {
        registrationNumber: registration.registrationNumber,
        error: error instanceof Error ? error.message : 'unbekannt',
      });
      return { ok: false, message: 'Die bisherige Zahlung konnte nicht geprüft werden. Bitte später erneut versuchen.' };
    }
  }

  const attempts = registration.paymentAttempts + 1;
  await prisma.danceRegistration.update({
    where: { id: registration.id },
    // Zurück auf PENDING, damit die Anmeldung wieder einen Platz hält.
    data: { paymentAttempts: attempts, paymentStatus: 'PENDING' },
  });

  const { url } = await createSession({ ...registration, paymentAttempts: attempts }, settings.title);
  return { ok: true, url };
}

/**
 * Bucht eine von Stripe als bezahlt gemeldete Tanzkurs-Session. Wird vom Webhook und vom
 * Abgleich aufgerufen.
 */
export async function applyPaidDanceSession(session: Stripe.Checkout.Session): Promise<WebhookProcessResult> {
  const registrationId = registrationIdFromSession(session);
  if (!registrationId) return { status: 'ignored', detail: 'Tanzkurs-Session ohne Anmeldung' };

  const registration = await prisma.danceRegistration.findUnique({
    where: { id: registrationId },
    select: {
      id: true,
      registrationNumber: true,
      amountCents: true,
      paymentStatus: true,
      stripeCheckoutSessionId: true,
      requestedPartnerId: true,
    },
  });

  if (!registration) {
    logger.error('Stripe meldet Zahlung für unbekannte Tanzkurs-Anmeldung', { registrationId, sessionId: session.id });
    return { status: 'ignored', detail: 'Anmeldung nicht gefunden' };
  }

  if (registration.stripeCheckoutSessionId && registration.stripeCheckoutSessionId !== session.id) {
    logger.error('Session-ID passt nicht zur Tanzkurs-Anmeldung', {
      registrationNumber: registration.registrationNumber,
      expected: registration.stripeCheckoutSessionId,
      received: session.id,
    });
    return { status: 'mismatch', detail: 'Session-ID passt nicht zur Anmeldung' };
  }

  if (session.amount_total !== registration.amountCents || session.currency?.toLowerCase() !== 'eur') {
    logger.error('Betrag oder Währung weichen von der Tanzkurs-Anmeldung ab – bleibt unbezahlt', {
      registrationNumber: registration.registrationNumber,
      expectedCents: registration.amountCents,
      receivedCents: session.amount_total,
      currency: session.currency,
    });
    return { status: 'mismatch', detail: 'Betrag weicht von der Anmeldung ab, manuelle Prüfung nötig' };
  }

  const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;

  // Wie bei den Bestellungen: Hat Stripe das Geld nachweislich eingezogen, ist die
  // Anmeldung bezahlt – auch nach einem Fehlversuch. Erstattete bleiben erstattet.
  const updated = await prisma.danceRegistration.updateMany({
    where: {
      id: registration.id,
      // Auch eine vom Admin abgebrochene, aber nie bezahlte Anmeldung – wer danach in der
      // noch offenen Session bezahlt, will teilnehmen. Eine nach Zahlung abgemeldete
      // (paidAt gesetzt) bleibt abgemeldet, auch wenn das Event später noch einmal kommt.
      OR: [{ paymentStatus: { in: ['PENDING', 'FAILED'] } }, { paymentStatus: 'CANCELLED', paidAt: null }],
    },
    data: {
      paymentStatus: 'PAID',
      paidAt: new Date(),
      ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
    },
  });

  if (updated.count === 0) {
    return { status: 'ignored', detail: `Anmeldung stand bereits auf ${registration.paymentStatus}` };
  }

  logger.info('Tanzkurs-Anmeldung als bezahlt markiert', { registrationNumber: registration.registrationNumber });

  // Gewünschte Partnerin bzw. gewünschten Partner jetzt zuordnen – nur wenn beide frei
  // sind. Klappt es nicht, bleibt der Wunsch für den Adminbereich stehen.
  let pairedWith: string | null = null;
  if (registration.requestedPartnerId) {
    try {
      const paired = await pairRegistrations({
        firstId: registration.id,
        secondId: registration.requestedPartnerId,
        actor: { id: null, email: 'stripe-webhook' },
        source: 'invite',
        // Die eigene Bestätigung nennt das Paar schon; nur die andere Seite bekommt eine Nachricht.
        notify: false,
      });
      if (paired.ok) pairedWith = registration.requestedPartnerId;
    } catch (error) {
      logger.error('Paarbildung nach Zahlung fehlgeschlagen', { registrationNumber: registration.registrationNumber, error });
    }
  }

  let mail: ConfirmationResult;
  try {
    mail = await sendDanceConfirmation(registration.id);
  } catch (error) {
    mail = 'failed';
    logger.error('Tanzkurs-Bestätigung nach Zahlung fehlgeschlagen', { registrationNumber: registration.registrationNumber, error });
  }

  if (pairedWith) {
    await sendDancePairedNotice(pairedWith).catch((error: unknown) =>
      logger.error('Tanzkurs-Paarmitteilung fehlgeschlagen', { registrationId: pairedWith, error }),
    );
  }

  return { status: 'processed', detail: `${registration.registrationNumber} -> PAID, Mail: ${mail}`, mail };
}

/** Asynchrone Zahlart endgültig gescheitert – nur für die aktuelle Session. */
export async function markDanceSessionFailed(session: Stripe.Checkout.Session): Promise<WebhookProcessResult> {
  const registrationId = registrationIdFromSession(session);
  if (!registrationId) return { status: 'ignored', detail: 'Tanzkurs-Session ohne Anmeldung' };

  const updated = await prisma.danceRegistration.updateMany({
    where: { id: registrationId, paymentStatus: 'PENDING', stripeCheckoutSessionId: session.id },
    data: { paymentStatus: 'FAILED' },
  });

  return updated.count > 0
    ? { status: 'processed', detail: 'Tanzkurs: Zahlung fehlgeschlagen -> FAILED' }
    : { status: 'ignored', detail: 'Tanzkurs-Anmeldung war nicht mehr offen' };
}

/**
 * Vollständige Erstattung: Die Person nimmt nicht mehr teil. Ein bestehendes Paar wird
 * aufgelöst, damit die andere Seite wieder zugeordnet werden kann.
 */
export async function markDanceRefunded(paymentIntentId: string): Promise<WebhookProcessResult | null> {
  const registration = await prisma.danceRegistration.findUnique({
    where: { stripePaymentIntentId: paymentIntentId },
    select: { id: true, registrationNumber: true, partnerId: true },
  });
  if (!registration) return null;

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.danceRegistration.updateMany({
      where: { id: registration.id, paymentStatus: 'PAID' },
      data: { paymentStatus: 'REFUNDED', partnerId: null, pairedAt: null },
    });
    if (result.count > 0 && registration.partnerId) {
      await tx.danceRegistration.updateMany({
        where: { id: registration.partnerId, partnerId: registration.id },
        data: { partnerId: null, pairedAt: null },
      });
    }
    return result.count;
  });

  return updated > 0
    ? { status: 'processed', detail: `Tanzkurs ${registration.registrationNumber}: Erstattung -> REFUNDED` }
    : { status: 'ignored', detail: 'Tanzkurs-Anmeldung war nicht bezahlt' };
}

// ---------------------------------------------------------------------------
// Abgleich mit Stripe, falls ein Webhook ausbleibt
// ---------------------------------------------------------------------------

export type DanceReconcileResult =
  | { status: 'paid_now'; mailSent: boolean }
  | { status: 'already_paid' }
  | { status: 'not_paid'; detail: string }
  | { status: 'no_session' }
  | { status: 'mismatch'; detail: string }
  | { status: 'not_found' }
  | { status: 'stripe_error' };

export async function reconcileDanceRegistration(registrationId: string): Promise<DanceReconcileResult> {
  const registration = await prisma.danceRegistration.findUnique({
    where: { id: registrationId },
    select: { registrationNumber: true, paymentStatus: true, stripeCheckoutSessionId: true },
  });

  if (!registration) return { status: 'not_found' };
  if (registration.paymentStatus === 'PAID') return { status: 'already_paid' };
  if (!registration.stripeCheckoutSessionId) return { status: 'no_session' };

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe().checkout.sessions.retrieve(registration.stripeCheckoutSessionId);
  } catch (error) {
    logger.warn('Tanzkurs-Abgleich mit Stripe fehlgeschlagen', {
      registrationNumber: registration.registrationNumber,
      error: error instanceof Error ? error.message : 'unbekannt',
    });
    return { status: 'stripe_error' };
  }

  if (session.payment_status !== 'paid') {
    return { status: 'not_paid', detail: `Stripe meldet: ${session.status ?? 'unbekannt'} / ${session.payment_status}` };
  }

  const result = await applyPaidDanceSession(session);
  switch (result.status) {
    case 'processed':
      return { status: 'paid_now', mailSent: result.mail === 'sent' };
    case 'mismatch':
      return { status: 'mismatch', detail: result.detail };
    default:
      return { status: 'already_paid' };
  }
}

export async function reconcileOpenDanceRegistrations(): Promise<{ checked: number; paidNow: number; errors: number }> {
  const open = await prisma.danceRegistration.findMany({
    where: { paymentStatus: { in: ['PENDING', 'FAILED'] }, stripeCheckoutSessionId: { not: null } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });

  let paidNow = 0;
  let errors = 0;
  for (const registration of open) {
    try {
      const result = await reconcileDanceRegistration(registration.id);
      if (result.status === 'paid_now') paidNow += 1;
      if (result.status === 'stripe_error' || result.status === 'mismatch') errors += 1;
    } catch (error) {
      errors += 1;
      logger.error('Tanzkurs-Abgleich einer Anmeldung fehlgeschlagen', { registrationId: registration.id, error });
    }
  }

  return { checked: open.length, paidNow, errors };
}

export async function sendMissingDanceConfirmations(): Promise<{ pending: number; sent: number; failed: number }> {
  const missing = await prisma.danceRegistration.findMany({
    where: { paymentStatus: 'PAID', confirmationEmailSentAt: null },
    select: { id: true },
    orderBy: { paidAt: 'asc' },
    take: 500,
  });

  let sent = 0;
  let failed = 0;
  for (const registration of missing) {
    try {
      const result = await sendDanceConfirmation(registration.id);
      if (result === 'sent') sent += 1;
      else if (result !== 'already_sent') failed += 1;
    } catch (error) {
      failed += 1;
      logger.error('Nachsenden der Tanzkurs-Bestätigung fehlgeschlagen', { registrationId: registration.id, error });
    }
  }

  return { pending: missing.length, sent, failed };
}
