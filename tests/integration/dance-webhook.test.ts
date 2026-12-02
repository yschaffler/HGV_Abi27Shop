import { describe, expect, it } from 'vitest';
import Stripe from 'stripe';
import { POST } from '@/app/api/stripe/webhook/route';
import { prisma } from '@/server/db';
import { createDanceRegistration, createPaidOrder, createProductWithVariant, createSettings } from './factories';

/**
 * Tanzkurs-Zahlungen über den echten Webhook – mit Signaturprüfung, wie im Betrieb.
 *
 * Wichtig ist zweierlei: Tanzkurs-Sessions landen bei den Anmeldungen (nicht bei den
 * Bestellungen), und es gelten dieselben Prüfungen wie im Shop.
 */

const WEBHOOK_SECRET = process.env['STRIPE_WEBHOOK_SECRET'] as string;
const stripe = new Stripe('sk_test_dummy');

function event(type: string, object: Record<string, unknown>, id = `evt_dance_${Math.random().toString(36).slice(2, 10)}`) {
  return {
    id,
    object: 'event',
    api_version: '2026-08-26.dahlia',
    created: Math.floor(Date.now() / 1000),
    type,
    livemode: false,
    pending_webhooks: 0,
    request: { id: null, idempotency_key: null },
    data: { object },
  };
}

function danceSession(params: { registrationId: string; sessionId: string; amount?: number; paymentIntent?: string }) {
  return {
    id: params.sessionId,
    object: 'checkout.session',
    amount_total: params.amount ?? 2000,
    currency: 'eur',
    payment_status: 'paid',
    status: 'complete',
    payment_intent: params.paymentIntent ?? `pi_${params.sessionId}`,
    client_reference_id: `dance_${params.registrationId}`,
    metadata: { kind: 'dance', danceRegistrationId: params.registrationId, registrationNumber: 'TK-TEST01' },
  };
}

function signedRequest(payload: unknown): Request {
  const body = JSON.stringify(payload);
  const signature = stripe.webhooks.generateTestHeaderString({ payload: body, secret: WEBHOOK_SECRET });
  return new Request('http://localhost:3000/api/stripe/webhook', {
    method: 'POST',
    headers: { 'stripe-signature': signature, 'content-type': 'application/json' },
    body,
  });
}

async function setup() {
  await createSettings();
}

describe('Tanzkurs-Zahlung über den Webhook', () => {
  it('bucht die Anmeldung und verschickt die Bestätigung', async () => {
    await setup();
    const registration = await createDanceRegistration();

    const response = await POST(
      signedRequest(event('checkout.session.completed', danceSession({ registrationId: registration.id, sessionId: registration.stripeCheckoutSessionId! }))),
    );

    expect(response.status).toBe(200);
    const updated = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } });
    expect(updated.paymentStatus).toBe('PAID');
    expect(updated.paidAt).not.toBeNull();
    expect(updated.confirmationEmailSentAt).not.toBeNull();
  });

  it('fasst keine Bestellung an', async () => {
    await setup();
    const { variant } = await createProductWithVariant();
    const order = await createPaidOrder({ variantId: variant.id });
    const registration = await createDanceRegistration();

    await POST(
      signedRequest(event('checkout.session.completed', danceSession({ registrationId: registration.id, sessionId: registration.stripeCheckoutSessionId! }))),
    );

    const unchanged = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(unchanged.paymentStatus).toBe('PAID');
    expect(unchanged.confirmationEmailSentAt).toBeNull();
  });

  it('paart nach der Zahlung mit der gewünschten Person', async () => {
    await setup();
    const inviter = await createDanceRegistration({ paymentStatus: 'PAID' });
    const invitee = await createDanceRegistration({ requestedPartnerId: inviter.id });

    await POST(
      signedRequest(event('checkout.session.completed', danceSession({ registrationId: invitee.id, sessionId: invitee.stripeCheckoutSessionId! }))),
    );

    const [a, b] = await Promise.all([
      prisma.danceRegistration.findUniqueOrThrow({ where: { id: inviter.id } }),
      prisma.danceRegistration.findUniqueOrThrow({ where: { id: invitee.id } }),
    ]);
    expect(a.partnerId).toBe(invitee.id);
    expect(b.partnerId).toBe(inviter.id);
  });

  it('bucht, paart aber nicht, wenn die gewünschte Person inzwischen vergeben ist', async () => {
    await setup();
    const inviter = await createDanceRegistration({ paymentStatus: 'PAID' });
    const other = await createDanceRegistration({ paymentStatus: 'PAID' });
    await prisma.danceRegistration.update({ where: { id: inviter.id }, data: { partnerId: other.id } });
    await prisma.danceRegistration.update({ where: { id: other.id }, data: { partnerId: inviter.id } });
    const invitee = await createDanceRegistration({ requestedPartnerId: inviter.id });

    await POST(
      signedRequest(event('checkout.session.completed', danceSession({ registrationId: invitee.id, sessionId: invitee.stripeCheckoutSessionId! }))),
    );

    const updated = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: invitee.id } });
    expect(updated.paymentStatus).toBe('PAID');
    expect(updated.partnerId).toBeNull();
    expect(updated.requestedPartnerId).toBe(inviter.id);
  });

  it('bucht nicht bei abweichendem Betrag', async () => {
    await setup();
    const registration = await createDanceRegistration();

    await POST(
      signedRequest(
        event('checkout.session.completed', danceSession({ registrationId: registration.id, sessionId: registration.stripeCheckoutSessionId!, amount: 100 })),
      ),
    );

    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).paymentStatus).toBe('PENDING');
  });

  it('bucht nicht, wenn die Session nicht die aktuelle der Anmeldung ist', async () => {
    await setup();
    const registration = await createDanceRegistration();

    await POST(signedRequest(event('checkout.session.completed', danceSession({ registrationId: registration.id, sessionId: 'cs_test_fremd' }))));

    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).paymentStatus).toBe('PENDING');
  });

  it('lässt eine abgelaufene Session die Anmeldung offen, damit nachbezahlt werden kann', async () => {
    await setup();
    const registration = await createDanceRegistration();

    await POST(
      signedRequest(
        event('checkout.session.expired', {
          ...danceSession({ registrationId: registration.id, sessionId: registration.stripeCheckoutSessionId! }),
          payment_status: 'unpaid',
          status: 'expired',
        }),
      ),
    );

    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).paymentStatus).toBe('PENDING');
  });

  it('setzt bei einer vollen Erstattung auf erstattet und gibt die Partnerin frei', async () => {
    await setup();
    const first = await createDanceRegistration({ paymentStatus: 'PAID' });
    const second = await createDanceRegistration({ paymentStatus: 'PAID' });
    await prisma.danceRegistration.update({ where: { id: first.id }, data: { partnerId: second.id, stripePaymentIntentId: 'pi_dance_refund' } });
    await prisma.danceRegistration.update({ where: { id: second.id }, data: { partnerId: first.id } });

    await POST(
      signedRequest(
        event('charge.refunded', { id: 'ch_test', object: 'charge', amount: 2000, amount_refunded: 2000, payment_intent: 'pi_dance_refund' }),
      ),
    );

    const [refunded, partner] = await Promise.all([
      prisma.danceRegistration.findUniqueOrThrow({ where: { id: first.id } }),
      prisma.danceRegistration.findUniqueOrThrow({ where: { id: second.id } }),
    ]);
    expect(refunded.paymentStatus).toBe('REFUNDED');
    expect(refunded.partnerId).toBeNull();
    expect(partner.partnerId).toBeNull();
    expect(partner.paymentStatus).toBe('PAID');
  });

  it('bucht ein nach Zahlung abgemeldetes Event nicht wieder auf bezahlt', async () => {
    await setup();
    const registration = await createDanceRegistration({ paymentStatus: 'PAID' });
    await prisma.danceRegistration.update({ where: { id: registration.id }, data: { paymentStatus: 'CANCELLED' } });

    await POST(
      signedRequest(event('checkout.session.completed', danceSession({ registrationId: registration.id, sessionId: registration.stripeCheckoutSessionId! }))),
    );

    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).paymentStatus).toBe('CANCELLED');
  });
});
