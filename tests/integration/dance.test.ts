import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/server/db';
import { createDanceRegistration as createRow, createSettings } from './factories';

/**
 * Tanzkurs: Anmeldung, Paarbildung, Abgleich und Nachzahlen.
 *
 * Stripe wird hier nachgebildet – geprüft wird, was wir mit den Antworten machen.
 */

type SessionStub = Record<string, unknown> & { id: string; status: string; payment_status: string };

const sessions = new Map<string, SessionStub>();
const created: Array<Record<string, unknown>> = [];
const expired: string[] = [];

vi.mock('@/server/stripe/client', () => ({
  isStripeConfigured: () => true,
  stripe: () => ({
    checkout: {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          created.push(params);
          const id = `cs_test_neu_${created.length}`;
          return { id, url: `https://checkout.stripe.test/${id}` };
        },
        retrieve: async (id: string) => {
          const session = sessions.get(id);
          if (!session) throw new Error('Unbekannte Session');
          return session;
        },
        expire: async (id: string) => {
          expired.push(id);
          return { id, status: 'expired' };
        },
      },
    },
  }),
}));

const { createDanceRegistration } = await import('@/server/dance/registration');
const { dissolvePair, pairByPartnerCode, pairRegistrations } = await import('@/server/dance/pairing');
const { reconcileDanceRegistration, resumeDanceCheckout } = await import('@/server/dance/payment');
const { cancelDanceRegistration, buildDancePairList } = await import('@/server/dance/admin');
const { countTakenSpots } = await import('@/server/dance/settings');
const { listOpenPartners, setPartnerListVisibility } = await import('@/server/dance/partner-list');
const { findActiveRegistrationByEmail } = await import('@/server/dance/registration');

const ACTOR = { id: null, email: 'admin@example.de' };

async function openCourse(overrides: { maxParticipants?: number | null; priceCents?: number; endAt?: Date | null } = {}) {
  await createSettings();
  await prisma.danceSettings.upsert({
    where: { id: 1 },
    update: {
      published: true,
      priceCents: overrides.priceCents ?? 2000,
      maxParticipants: overrides.maxParticipants ?? null,
      registrationStartAt: null,
      registrationEndAt: overrides.endAt ?? null,
    },
    create: {
      id: 1,
      published: true,
      priceCents: overrides.priceCents ?? 2000,
      maxParticipants: overrides.maxParticipants ?? null,
      registrationEndAt: overrides.endAt ?? null,
    },
  });
}

function input(overrides: Partial<{ email: string; partnerCode: string; inviteToken: string }> = {}) {
  return {
    firstName: 'Tim',
    lastName: 'Tänzer',
    email: overrides.email ?? `tim-${Math.random().toString(36).slice(2, 8)}@example.de`,
    showInPartnerList: false,
    ...(overrides.partnerCode ? { partnerCode: overrides.partnerCode } : {}),
    ...(overrides.inviteToken ? { inviteToken: overrides.inviteToken } : {}),
  };
}

function paidSession(registration: { id: string; stripeCheckoutSessionId: string | null; amountCents: number }) {
  const id = registration.stripeCheckoutSessionId as string;
  const session: SessionStub = {
    id,
    status: 'complete',
    payment_status: 'paid',
    amount_total: registration.amountCents,
    currency: 'eur',
    payment_intent: `pi_${id}`,
    metadata: { kind: 'dance', danceRegistrationId: registration.id },
  };
  sessions.set(id, session);
  return session;
}

beforeEach(() => {
  sessions.clear();
  created.length = 0;
  expired.length = 0;
});

describe('Anmeldung anlegen', () => {
  it('übernimmt den Preis aus den Einstellungen, nicht aus der Eingabe', async () => {
    await openCourse({ priceCents: 2500 });

    const result = await createDanceRegistration(input());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: result.registrationId } });
    expect(row.amountCents).toBe(2500);
    expect(row.paymentStatus).toBe('PENDING');
    expect(row.partnerCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
  });

  it('lehnt nach dem Anmeldeschluss ab', async () => {
    await openCourse({ endAt: new Date(Date.now() - 60_000) });
    const result = await createDanceRegistration(input());
    expect(result).toMatchObject({ ok: false, code: 'CLOSED' });
  });

  it('lehnt ab, wenn alle Plätze belegt sind', async () => {
    await openCourse({ maxParticipants: 1 });
    await createRow({ paymentStatus: 'PAID' });
    const result = await createDanceRegistration(input());
    expect(result).toMatchObject({ ok: false, code: 'FULL' });
  });

  it('zählt eine alte, nie bezahlte Anmeldung nicht als belegten Platz', async () => {
    await openCourse({ maxParticipants: 1 });
    const stale = await createRow();
    await prisma.$executeRawUnsafe(
      'UPDATE `dance_registrations` SET `updatedAt` = NOW(3) - INTERVAL 2 HOUR WHERE `id` = ?',
      stale.id,
    );

    expect(await countTakenSpots()).toBe(0);
    expect((await createDanceRegistration(input())).ok).toBe(true);
  });

  it('meldet eine zweite Anmeldung mit derselben Adresse als Duplikat', async () => {
    await openCourse();
    const existing = await createRow({ email: 'doppelt@example.de' });
    const result = await createDanceRegistration(input({ email: 'doppelt@example.de' }));
    expect(result).toMatchObject({ ok: false, code: 'DUPLICATE', existingId: existing.id });
  });

  it('merkt sich den Partnerwunsch aus einem Code', async () => {
    await openCourse();
    const inviter = await createRow({ paymentStatus: 'PAID' });

    const result = await createDanceRegistration(input({ partnerCode: inviter.partnerCode }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: result.registrationId } });
    expect(row.requestedPartnerId).toBe(inviter.id);
  });

  it('kennt den Code einer unbezahlten Anmeldung nicht', async () => {
    await openCourse();
    const unpaid = await createRow();
    const result = await createDanceRegistration(input({ partnerCode: unpaid.partnerCode }));
    expect(result).toMatchObject({ ok: false, code: 'PARTNER' });
  });

  it('lehnt einen Code ab, dessen Person schon vergeben ist', async () => {
    await openCourse();
    const a = await createRow({ paymentStatus: 'PAID' });
    const b = await createRow({ paymentStatus: 'PAID' });
    expect((await pairRegistrations({ firstId: a.id, secondId: b.id, actor: ACTOR, source: 'admin', notify: false })).ok).toBe(true);

    const result = await createDanceRegistration(input({ inviteToken: a.inviteToken }));
    expect(result).toMatchObject({ ok: false, code: 'PARTNER' });
  });
});

describe('Paare bilden', () => {
  it('paart über den Code gegenseitig', async () => {
    await openCourse();
    const a = await createRow({ paymentStatus: 'PAID' });
    const b = await createRow({ paymentStatus: 'PAID' });

    const result = await pairByPartnerCode(b.id, a.partnerCode);

    expect(result.ok).toBe(true);
    const [ra, rb] = await Promise.all([
      prisma.danceRegistration.findUniqueOrThrow({ where: { id: a.id } }),
      prisma.danceRegistration.findUniqueOrThrow({ where: { id: b.id } }),
    ]);
    expect(ra.partnerId).toBe(b.id);
    expect(rb.partnerId).toBe(a.id);
  });

  it('verlangt die eigene Zahlung, bevor man sich paaren kann', async () => {
    await openCourse();
    const a = await createRow({ paymentStatus: 'PAID' });
    const unpaid = await createRow();
    expect((await pairByPartnerCode(unpaid.id, a.partnerCode)).ok).toBe(false);
  });

  it('lehnt den eigenen Code und unbekannte Codes ab', async () => {
    await openCourse();
    const a = await createRow({ paymentStatus: 'PAID' });
    expect((await pairByPartnerCode(a.id, a.partnerCode)).ok).toBe(false);
    expect((await pairByPartnerCode(a.id, 'ZZZZZZ')).ok).toBe(false);
  });

  it('lässt von zwei gleichzeitigen Versuchen auf dieselbe Person nur einen durch', async () => {
    await openCourse();
    const target = await createRow({ paymentStatus: 'PAID' });
    const others = await Promise.all(Array.from({ length: 5 }, () => createRow({ paymentStatus: 'PAID' })));

    const results = await Promise.all(
      others.map((other) => pairRegistrations({ firstId: other.id, secondId: target.id, actor: ACTOR, source: 'code', notify: false })),
    );

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const pointingAtTarget = await prisma.danceRegistration.count({ where: { partnerId: target.id } });
    expect(pointingAtTarget).toBe(1);
  });

  it('löst ein Paar auf beiden Seiten auf', async () => {
    await openCourse();
    const a = await createRow({ paymentStatus: 'PAID' });
    const b = await createRow({ paymentStatus: 'PAID' });
    await pairRegistrations({ firstId: a.id, secondId: b.id, actor: ACTOR, source: 'admin', notify: false });

    expect((await dissolvePair(a.id, ACTOR)).ok).toBe(true);
    expect(await prisma.danceRegistration.count({ where: { partnerId: { not: null } } })).toBe(0);
  });

  it('gibt bei einer Abmeldung die Partnerin wieder frei', async () => {
    await openCourse();
    const a = await createRow({ paymentStatus: 'PAID' });
    const b = await createRow({ paymentStatus: 'PAID' });
    await pairRegistrations({ firstId: a.id, secondId: b.id, actor: ACTOR, source: 'admin', notify: false });

    expect((await cancelDanceRegistration(a.id, ACTOR)).ok).toBe(true);

    const rb = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: b.id } });
    expect(rb.partnerId).toBeNull();
    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: a.id } })).paymentStatus).toBe('CANCELLED');
  });
});

describe('Abgleich und Nachzahlen', () => {
  it('bucht eine bei Stripe bezahlte Anmeldung nach', async () => {
    await openCourse();
    const registration = await createRow();
    paidSession(registration);

    const result = await reconcileDanceRegistration(registration.id);

    expect(result).toMatchObject({ status: 'paid_now', mailSent: true });
    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).paymentStatus).toBe('PAID');
  });

  it('lässt eine unbezahlte Session offen', async () => {
    await openCourse();
    const registration = await createRow();
    sessions.set(registration.stripeCheckoutSessionId as string, {
      id: registration.stripeCheckoutSessionId as string,
      status: 'open',
      payment_status: 'unpaid',
    });

    expect((await reconcileDanceRegistration(registration.id)).status).toBe('not_paid');
  });

  it('kassiert beim Nachzahlen nicht doppelt, wenn die alte Session schon bezahlt ist', async () => {
    await openCourse();
    const registration = await createRow();
    paidSession(registration);

    const result = await resumeDanceCheckout(registration.id);

    expect(result.ok).toBe(false);
    expect(created).toHaveLength(0);
    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).paymentStatus).toBe('PAID');
  });

  it('beendet die alte Session und legt mit neuem Schlüssel eine neue an', async () => {
    await openCourse();
    const registration = await createRow();
    sessions.set(registration.stripeCheckoutSessionId as string, {
      id: registration.stripeCheckoutSessionId as string,
      status: 'open',
      payment_status: 'unpaid',
    });

    const result = await resumeDanceCheckout(registration.id);

    expect(result.ok).toBe(true);
    expect(expired).toEqual([registration.stripeCheckoutSessionId]);
    expect(created).toHaveLength(1);
    expect(created[0]?.['metadata']).toMatchObject({ kind: 'dance', danceRegistrationId: registration.id });
    const row = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } });
    expect(row.paymentAttempts).toBe(2);
    expect(row.stripeCheckoutSessionId).toBe('cs_test_neu_1');
  });

  it('nimmt beim Nachzahlen den gespeicherten Betrag, nicht den aktuellen Preis', async () => {
    await openCourse({ priceCents: 3000 });
    const registration = await createRow({ amountCents: 2000, sessionId: null });

    await resumeDanceCheckout(registration.id);

    const lineItems = created[0]?.['line_items'] as Array<{ price_data: { unit_amount: number } }>;
    expect(lineItems[0]?.price_data.unit_amount).toBe(2000);
  });
});

describe('Liste "noch ohne Partner"', () => {
  it('zeigt nur bezahlte, freie Personen, die zugestimmt haben – ohne einen selbst', async () => {
    await openCourse();
    const viewer = await createRow({ paymentStatus: 'PAID', showInPartnerList: true, firstName: 'Ich' });
    const listed = await createRow({ paymentStatus: 'PAID', showInPartnerList: true, firstName: 'Sichtbar' });
    await createRow({ paymentStatus: 'PAID', showInPartnerList: false, firstName: 'Versteckt' });
    await createRow({ paymentStatus: 'PENDING', showInPartnerList: true, firstName: 'Unbezahlt' });
    await createRow({ paymentStatus: 'CANCELLED', showInPartnerList: true, firstName: 'Abgemeldet' });
    const a = await createRow({ paymentStatus: 'PAID', showInPartnerList: true, firstName: 'Vergeben' });
    const b = await createRow({ paymentStatus: 'PAID', showInPartnerList: true, firstName: 'AuchVergeben' });
    await pairRegistrations({ firstId: a.id, secondId: b.id, actor: ACTOR, source: 'admin', notify: false });

    const entries = await listOpenPartners(viewer);

    expect(entries.map((entry) => entry.id)).toEqual([listed.id]);
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual(['firstName', 'id', 'lastName']);
  });

  it('zeigt die Liste niemandem, der unbezahlt oder schon gepaart ist', async () => {
    await openCourse();
    await createRow({ paymentStatus: 'PAID', showInPartnerList: true });
    const unpaid = await createRow({ paymentStatus: 'PENDING' });
    const a = await createRow({ paymentStatus: 'PAID' });
    const b = await createRow({ paymentStatus: 'PAID' });
    await pairRegistrations({ firstId: a.id, secondId: b.id, actor: ACTOR, source: 'admin', notify: false });
    const paired = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: a.id } });

    expect(await listOpenPartners(unpaid)).toEqual([]);
    expect(await listOpenPartners(paired)).toEqual([]);
  });

  it('lässt sich ein- und austragen, aber nicht bei einer abgemeldeten Anmeldung', async () => {
    await openCourse();
    const registration = await createRow({ paymentStatus: 'PAID' });
    const cancelled = await createRow({ paymentStatus: 'CANCELLED' });

    expect(await setPartnerListVisibility(registration.id, true)).toBe(true);
    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).showInPartnerList).toBe(true);
    expect(await setPartnerListVisibility(registration.id, false)).toBe(true);
    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: registration.id } })).showInPartnerList).toBe(false);
    expect(await setPartnerListVisibility(cancelled.id, true)).toBe(false);
  });

  it('übernimmt die Zustimmung aus dem Anmeldeformular', async () => {
    await openCourse();
    const created = await createDanceRegistration({ ...input(), showInPartnerList: true });
    if (!created.ok) throw new Error('Anmeldung fehlgeschlagen');
    const row = await prisma.danceRegistration.findUniqueOrThrow({ where: { id: created.registrationId } });
    expect(row.showInPartnerList).toBe(true);
  });
});

describe('Partnercode nachträglich', () => {
  it('paart zwei, die sich beide ohne Code angemeldet haben', async () => {
    await openCourse();
    const first = await createRow({ paymentStatus: 'PAID', showInPartnerList: true });
    const later = await createRow({ paymentStatus: 'PAID', showInPartnerList: true });

    expect((await pairByPartnerCode(first.id, later.partnerCode)).ok).toBe(true);
    expect((await prisma.danceRegistration.findUniqueOrThrow({ where: { id: later.id } })).partnerId).toBe(first.id);
    expect(await listOpenPartners(await prisma.danceRegistration.findUniqueOrThrow({ where: { id: first.id } }))).toEqual([]);
  });

  it('findet zum Link-Anfordern nur laufende Anmeldungen', async () => {
    await openCourse();
    const active = await createRow({ paymentStatus: 'PAID', email: 'aktiv@example.de' });
    await createRow({ paymentStatus: 'CANCELLED', email: 'weg@example.de' });

    expect((await findActiveRegistrationByEmail('aktiv@example.de'))?.id).toBe(active.id);
    expect(await findActiveRegistrationByEmail('weg@example.de')).toBeNull();
    expect(await findActiveRegistrationByEmail('unbekannt@example.de')).toBeNull();
  });
});

describe('Paarliste', () => {
  it('listet Paare mit gemeinsamer Nummer und danach alle ohne Partner', async () => {
    await openCourse();
    const a = await createRow({ paymentStatus: 'PAID', lastName: 'Adler' });
    const b = await createRow({ paymentStatus: 'PAID', lastName: 'Berg' });
    await createRow({ paymentStatus: 'PAID', lastName: 'Cramer' });
    await createRow({ lastName: 'Unbezahlt' });
    await pairRegistrations({ firstId: a.id, secondId: b.id, actor: ACTOR, source: 'admin', notify: false });

    const result = await buildDancePairList('csv');
    const lines = result.body.toString('utf8').replace(/^﻿/, '').trim().split('\r\n');

    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/^1;Adler;/);
    expect(lines[2]).toMatch(/^1;Berg;/);
    expect(lines[3]).toMatch(/^ohne;Cramer;/);
    expect(result.body.toString('utf8')).not.toContain('@');
  });
});
