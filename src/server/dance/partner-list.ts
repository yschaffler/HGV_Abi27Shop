import 'server-only';
import { prisma } from '../db';

/**
 * Freiwillige Liste "noch ohne Partner".
 *
 * Damit sich Angemeldete ohne Partner selbst finden können, sehen sie auf ihrer
 * persönlichen Anmeldeseite die Namen der anderen, die ebenfalls noch frei sind. Regeln:
 *
 *  - Nur wer selbst zugestimmt hat (showInPartnerList), steht in der Liste. Standard: aus.
 *  - Sehen kann die Liste nur, wer selbst bezahlt hat und noch frei ist – nachgewiesen über
 *    den geheimen Link der eigenen Anmeldung. Für alle anderen gibt es sie nicht.
 *  - Gezeigt werden nur Vor- und Nachname. Keine E-Mail, kein Partnercode: Gepaart wird
 *    weiterhin nur, wenn eine Seite der anderen ihren Code gibt.
 *  - Wer gepaart, abgemeldet oder erstattet ist, verschwindet automatisch aus der Liste.
 */

export type PartnerListEntry = { id: string; firstName: string; lastName: string };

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
    where: { paymentStatus: 'PAID', partnerId: null, showInPartnerList: true, id: { not: viewer.id } },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    select: { id: true, firstName: true, lastName: true },
    take: 500,
  });
}

export async function setPartnerListVisibility(registrationId: string, visible: boolean): Promise<boolean> {
  const updated = await prisma.danceRegistration.updateMany({
    where: { id: registrationId, paymentStatus: { in: ['PENDING', 'FAILED', 'PAID'] } },
    data: { showInPartnerList: visible },
  });
  return updated.count === 1;
}
