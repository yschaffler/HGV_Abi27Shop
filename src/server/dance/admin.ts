import 'server-only';
import { prisma } from '../db';
import { recordAudit, type AuditActor } from '../audit';
import { buildCsv, type CsvColumn } from '../export/csv';
import { buildXlsx, type XlsxColumn } from '../export/xlsx';
import type { DanceGender, PaymentStatus } from '@/generated/prisma/enums';
import { DANCE_GENDER_LABEL } from '@/lib/validation/dance';

/**
 * Auswertungen und Eingriffe für den Adminbereich des Tanzkurses.
 */

export const DANCE_FILTERS = ['bezahlt', 'ohne-partner', 'offen', 'alle'] as const;
export type DanceFilter = (typeof DANCE_FILTERS)[number];

export async function listDanceRegistrations(filter: DanceFilter, search?: string) {
  const term = search?.trim();
  return prisma.danceRegistration.findMany({
    where: {
      ...(filter === 'bezahlt' ? { paymentStatus: 'PAID' as const } : {}),
      ...(filter === 'ohne-partner' ? { paymentStatus: 'PAID' as const, partnerId: null } : {}),
      ...(filter === 'offen' ? { paymentStatus: { in: ['PENDING', 'FAILED'] as PaymentStatus[] } } : {}),
      ...(term
        ? {
            OR: [
              { firstName: { contains: term } },
              { lastName: { contains: term } },
              { email: { contains: term } },
              { registrationNumber: { contains: term.toUpperCase() } },
            ],
          }
        : {}),
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    take: 500,
    include: {
      partner: { select: { id: true, firstName: true, lastName: true } },
      requestedPartner: { select: { id: true, firstName: true, lastName: true } },
    },
  });
}

export type GenderCounts = { GIRL: number; BOY: number; OTHER: number; UNKNOWN: number };

function genderCounts(rows: Array<{ gender: DanceGender | null; _count: { _all: number } }>): GenderCounts {
  const counts: GenderCounts = { GIRL: 0, BOY: 0, OTHER: 0, UNKNOWN: 0 };
  for (const row of rows) counts[row.gender ?? 'UNKNOWN'] += row._count._all;
  return counts;
}

export async function getDanceStats() {
  const [paid, open, paired, withoutPartner, paidByGender, unpairedByGender, missingMails] = await Promise.all([
    prisma.danceRegistration.count({ where: { paymentStatus: 'PAID' } }),
    prisma.danceRegistration.count({
      where: { paymentStatus: { in: ['PENDING', 'FAILED'] }, stripeCheckoutSessionId: { not: null } },
    }),
    prisma.danceRegistration.count({ where: { paymentStatus: 'PAID', partnerId: { not: null } } }),
    prisma.danceRegistration.count({ where: { paymentStatus: 'PAID', partnerId: null } }),
    prisma.danceRegistration.groupBy({ by: ['gender'], where: { paymentStatus: 'PAID' }, _count: { _all: true } }),
    prisma.danceRegistration.groupBy({
      by: ['gender'],
      where: { paymentStatus: 'PAID', partnerId: null },
      _count: { _all: true },
    }),
    prisma.danceRegistration.count({ where: { paymentStatus: 'PAID', confirmationEmailSentAt: null } }),
  ]);

  return {
    paid,
    open,
    pairs: Math.floor(paired / 2),
    withoutPartner,
    paidByGender: genderCounts(paidByGender),
    unpairedByGender: genderCounts(unpairedByGender),
    missingMails,
  };
}

/** Bezahlte Anmeldungen ohne Partner – die Auswahl für die manuelle Paarbildung. */
export async function listUnpairedPaid() {
  return prisma.danceRegistration.findMany({
    where: { paymentStatus: 'PAID', partnerId: null },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    select: { id: true, firstName: true, lastName: true, registrationNumber: true, gender: true, paidAt: true },
  });
}

export type CancelOutcome = { ok: true } | { ok: false; message: string };

/**
 * Abmeldung durch einen Admin. Eine bezahlte Anmeldung wird dabei NICHT erstattet – das
 * geschieht, wenn gewollt, im Stripe-Dashboard (der Webhook setzt dann "erstattet").
 * Ein bestehendes Paar wird aufgelöst, damit die andere Seite neu zugeordnet werden kann.
 */
export async function cancelDanceRegistration(registrationId: string, actor: AuditActor): Promise<CancelOutcome> {
  const registration = await prisma.danceRegistration.findUnique({
    where: { id: registrationId },
    select: { id: true, registrationNumber: true, firstName: true, lastName: true, paymentStatus: true, partnerId: true },
  });
  if (!registration) return { ok: false, message: 'Anmeldung nicht gefunden.' };
  if (registration.paymentStatus === 'CANCELLED' || registration.paymentStatus === 'REFUNDED') {
    return { ok: false, message: 'Diese Anmeldung ist bereits abgemeldet bzw. erstattet.' };
  }

  await prisma.$transaction(async (tx) => {
    await tx.danceRegistration.update({
      where: { id: registration.id },
      data: { paymentStatus: 'CANCELLED', partnerId: null, pairedAt: null },
    });
    if (registration.partnerId) {
      await tx.danceRegistration.updateMany({
        where: { id: registration.partnerId, partnerId: registration.id },
        data: { partnerId: null, pairedAt: null },
      });
    }
  });

  await recordAudit({
    actor,
    action: 'DANCE_REGISTRATION_CANCELLED',
    entityType: 'DanceRegistration',
    entityId: registration.id,
    summary: `${registration.registrationNumber} ${registration.firstName} ${registration.lastName} abgemeldet (vorher ${registration.paymentStatus})`,
  });

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Export: Paarliste für die Tanzschule
// ---------------------------------------------------------------------------

type PairRow = {
  pair: string;
  lastName: string;
  firstName: string;
  gender: string;
  partner: string;
  registrationNumber: string;
};

/**
 * Eine Zeile pro Person, Paare stehen untereinander und teilen sich eine Paarnummer.
 * Ohne E-Mail-Adressen: Die Liste geht an die Tanzschule, die braucht sie nicht.
 */
export async function buildDancePairList(format: 'csv' | 'xlsx') {
  const paid = await prisma.danceRegistration.findMany({
    where: { paymentStatus: 'PAID' },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    select: { id: true, firstName: true, lastName: true, gender: true, registrationNumber: true, partnerId: true },
  });

  const byId = new Map(paid.map((registration) => [registration.id, registration]));
  const seen = new Set<string>();
  const rows: PairRow[] = [];
  let pairNumber = 0;

  for (const registration of paid) {
    if (seen.has(registration.id)) continue;
    const partner = registration.partnerId ? byId.get(registration.partnerId) : undefined;
    if (!partner) continue;

    pairNumber += 1;
    for (const [self, other] of [
      [registration, partner],
      [partner, registration],
    ] as const) {
      seen.add(self.id);
      rows.push({
        pair: String(pairNumber),
        lastName: self.lastName,
        firstName: self.firstName,
        gender: self.gender ? DANCE_GENDER_LABEL[self.gender] : '',
        partner: `${other.firstName} ${other.lastName}`,
        registrationNumber: self.registrationNumber,
      });
    }
  }

  for (const registration of paid) {
    if (seen.has(registration.id)) continue;
    rows.push({
      pair: 'ohne',
      lastName: registration.lastName,
      firstName: registration.firstName,
      gender: registration.gender ? DANCE_GENDER_LABEL[registration.gender] : '',
      partner: '',
      registrationNumber: registration.registrationNumber,
    });
  }

  const columns: Array<CsvColumn<PairRow> & XlsxColumn<PairRow>> = [
    { header: 'Paar', width: 8, value: (row) => row.pair },
    { header: 'Nachname', width: 22, value: (row) => row.lastName },
    { header: 'Vorname', width: 18, value: (row) => row.firstName },
    { header: 'Geschlecht', width: 12, value: (row) => row.gender },
    { header: 'Partner/in', width: 28, value: (row) => row.partner },
    { header: 'Anmeldung', width: 14, value: (row) => row.registrationNumber },
  ];

  const date = new Date().toISOString().slice(0, 10);
  if (format === 'csv') {
    return {
      body: Buffer.from(buildCsv(rows, columns), 'utf8'),
      contentType: 'text/csv; charset=utf-8',
      filename: `tanzkurs-paare-${date}.csv`,
      rowCount: rows.length,
    };
  }

  return {
    body: await buildXlsx({ sheetName: 'Tanzkurs', rows, columns }),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `tanzkurs-paare-${date}.xlsx`,
    rowCount: rows.length,
  };
}
