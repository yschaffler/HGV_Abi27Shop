import 'server-only';
import { prisma } from '../db';
import { logger } from '../logger';
import { recordAudit, type AuditActor } from '../audit';
import { sendDancePairedNotice } from './mail';

/**
 * Paarbildung beim Tanzkurs.
 *
 * Ein Paar sind zwei Anmeldungen, die gegenseitig aufeinander zeigen (partnerId). Regeln:
 *
 *  - Nur bezahlte Anmeldungen werden gepaart. Sonst bliebe jemand an einer Anmeldung
 *    hängen, die nie bezahlt wird.
 *  - Niemand wird gegen seinen Willen zugeordnet: Der Partnercode und der Einladungslink
 *    werden nur angezeigt, wer sie weitergibt, willigt ein. Alles andere macht ein Admin.
 *  - Ein bestehendes Paar löst nur ein Admin auf – nicht eine Seite allein.
 *
 * Nebenläufigkeit: Beide Seiten werden bedingt geschrieben (`partnerId: null` im WHERE).
 * Zusätzlich ist partnerId eindeutig – zwei gleichzeitige Versuche, dieselbe Person zu
 * paaren, scheitern spätestens am Unique-Index oder als Deadlock. In jedem Fall rollt die
 * Transaktion komplett zurück, und der Aufrufer bekommt eine verständliche Meldung.
 */

export type PairOutcome = { ok: true } | { ok: false; message: string };

class PairConflict extends Error {}

function prismaErrorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined;
}

/**
 * Zwei gleichzeitige Paarungen derselben Person enden in MySQL je nach Timing an der
 * Unique-Bedingung (P2002) oder als Deadlock bzw. Schreibkonflikt (P2034). In beiden
 * Fällen ist die Transaktion vollständig zurückgerollt – es ist ein Konflikt, kein Fehler.
 */
function isConflictError(error: unknown): boolean {
  const code = prismaErrorCode(error);
  return code === 'P2002' || code === 'P2034';
}

export async function pairRegistrations(params: {
  firstId: string;
  secondId: string;
  /** Wer gepaart hat – für das Protokoll. Bei Code oder Einladung ist es die Person selbst. */
  actor: AuditActor;
  source: 'code' | 'invite' | 'admin';
  notify?: boolean;
}): Promise<PairOutcome> {
  if (params.firstId === params.secondId) return { ok: false, message: 'Man kann nicht mit sich selbst tanzen.' };

  const both = await prisma.danceRegistration.findMany({
    where: { id: { in: [params.firstId, params.secondId] } },
    select: { id: true, registrationNumber: true, firstName: true, lastName: true, paymentStatus: true, partnerId: true },
  });
  if (both.length !== 2) return { ok: false, message: 'Anmeldung nicht gefunden.' };

  for (const registration of both) {
    if (registration.paymentStatus !== 'PAID') {
      return { ok: false, message: `${registration.firstName} ${registration.lastName} hat noch nicht bezahlt.` };
    }
    if (registration.partnerId) {
      return {
        ok: false,
        message: `${registration.firstName} ${registration.lastName} hat schon eine Tanzpartnerin bzw. einen Tanzpartner.`,
      };
    }
  }

  const pairedAt = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      for (const [self, other] of [
        [params.firstId, params.secondId],
        [params.secondId, params.firstId],
      ] as const) {
        const updated = await tx.danceRegistration.updateMany({
          where: { id: self, partnerId: null, paymentStatus: 'PAID' },
          data: { partnerId: other, pairedAt },
        });
        if (updated.count !== 1) throw new PairConflict();
      }
    });
  } catch (error) {
    if (error instanceof PairConflict || isConflictError(error)) {
      return { ok: false, message: 'Das hat sich gerade überschnitten – eine der beiden Personen ist inzwischen vergeben.' };
    }
    throw error;
  }

  const [first, second] = both as [(typeof both)[number], (typeof both)[number]];
  await recordAudit({
    actor: params.actor,
    action: 'DANCE_PAIRED',
    entityType: 'DanceRegistration',
    entityId: first.id,
    summary: `${first.registrationNumber} ${first.firstName} ${first.lastName} + ${second.registrationNumber} ${second.firstName} ${second.lastName} (${params.source})`,
  });

  if (params.notify !== false) {
    for (const id of [first.id, second.id]) {
      await sendDancePairedNotice(id).catch((error: unknown) =>
        logger.error('Tanzkurs-Paarmitteilung fehlgeschlagen', { registrationId: id, error }),
      );
    }
  }

  return { ok: true };
}

/** Löst ein Paar auf. Beide Seiten werden wieder frei. */
export async function dissolvePair(registrationId: string, actor: AuditActor): Promise<PairOutcome> {
  const registration = await prisma.danceRegistration.findUnique({
    where: { id: registrationId },
    select: {
      id: true,
      registrationNumber: true,
      partnerId: true,
      partner: { select: { registrationNumber: true } },
    },
  });
  if (!registration) return { ok: false, message: 'Anmeldung nicht gefunden.' };
  if (!registration.partnerId) return { ok: false, message: 'Diese Anmeldung hat keine Tanzpartnerin und keinen Tanzpartner.' };

  // Eine Anweisung für beide Zeilen – damit gibt es keinen Zwischenzustand, in dem nur
  // eine Seite noch auf die andere zeigt.
  const partnerId = registration.partnerId;
  await prisma.danceRegistration.updateMany({
    where: { id: { in: [registration.id, partnerId] } },
    data: { partnerId: null, pairedAt: null },
  });

  await recordAudit({
    actor,
    action: 'DANCE_UNPAIRED',
    entityType: 'DanceRegistration',
    entityId: registration.id,
    summary: `Paar ${registration.registrationNumber} + ${registration.partner?.registrationNumber ?? partnerId} aufgelöst`,
  });

  return { ok: true };
}

/**
 * Paart eine bezahlte Anmeldung mit der Person, deren Partnercode eingegeben wurde. Der
 * Aufrufer hat das Recht dazu über den persönlichen Link der eigenen Anmeldung bewiesen.
 */
export async function pairByPartnerCode(registrationId: string, partnerCode: string): Promise<PairOutcome> {
  const [self, target] = await Promise.all([
    prisma.danceRegistration.findUnique({
      where: { id: registrationId },
      select: { id: true, email: true, paymentStatus: true, partnerId: true },
    }),
    prisma.danceRegistration.findUnique({
      where: { partnerCode },
      select: { id: true, paymentStatus: true, partnerId: true },
    }),
  ]);

  if (!self) return { ok: false, message: 'Anmeldung nicht gefunden.' };
  if (self.paymentStatus !== 'PAID') return { ok: false, message: 'Bitte zuerst die Zahlung abschließen.' };
  if (self.partnerId) return { ok: false, message: 'Du bist schon als Paar eingetragen.' };

  // Unbekannt und unbezahlt sehen von außen gleich aus: Der Code ist nur nach der Zahlung
  // sichtbar, eine unbezahlte Anmeldung "gibt es" für andere also noch nicht.
  if (!target || target.paymentStatus !== 'PAID') return { ok: false, message: 'Diesen Code gibt es nicht.' };
  if (target.id === self.id) return { ok: false, message: 'Das ist dein eigener Code.' };

  return pairRegistrations({
    firstId: self.id,
    secondId: target.id,
    actor: { id: null, email: self.email },
    source: 'code',
  });
}
