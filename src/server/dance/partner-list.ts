import 'server-only';
import { prisma } from '../db';
import type { DanceGender } from '@/generated/prisma/enums';

/**
 * Liste "noch ohne Partner".
 *
 * Stufenintern: Wer bezahlt hat und noch keine Tanzpartnerin bzw. keinen Tanzpartner hat,
 * steht automatisch darin. Regeln:
 *
 *  - Sehen kann die Liste nur, wer selbst bezahlt hat und noch frei ist – nachgewiesen über
 *    den geheimen Link der eigenen Anmeldung. Für alle anderen gibt es sie nicht.
 *  - Gezeigt werden nur Name und Junge/Mädchen. Keine E-Mail, kein Partnercode: Gepaart
 *    wird weiterhin nur, wenn eine Seite der anderen ihren Code gibt.
 *  - Wer gepaart, abgemeldet oder erstattet ist, verschwindet automatisch aus der Liste.
 */

export type PartnerListEntry = { id: string; firstName: string; lastName: string; gender: DanceGender | null };

/** Wer die Liste sehen darf: bezahlt und noch ohne Partner. */
export function canSeePartnerList(registration: { paymentStatus: string; partnerId: string | null }): boolean {
  return registration.paymentStatus === 'PAID' && registration.partnerId === null;
}

export async function listOpenPartners(viewer: {
  id: string;
  paymentStatus: string;
  partnerId: string | null;
}): Promise<PartnerListEntry[]> {
  if (!canSeePartnerList(viewer)) return [];

  return prisma.danceRegistration.findMany({
    where: { paymentStatus: 'PAID', partnerId: null, id: { not: viewer.id } },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    select: { id: true, firstName: true, lastName: true, gender: true },
    take: 500,
  });
}
