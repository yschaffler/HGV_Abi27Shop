import 'server-only';
import { prisma } from '../db';
import { getAuthenticatedUser, hasRole } from '../auth/rbac';
import { evaluateOrderWindow, type OrderWindowStatus } from '../shop/order-window';
import type { DanceSettingsModel } from '@/generated/prisma/models';

/**
 * Einstellungen und Sichtbarkeit des Tanzkurses.
 *
 * Solange der Tanzkurs nicht freigeschaltet ist (`published`), existiert er für alle außer
 * angemeldeten Admins nicht: Seiten antworten mit 404, Server Actions lehnen ab. Das wird
 * auf dem Server entschieden – ein fehlender Link im Menü wäre kein Schutz.
 */

export const DANCE_SETTINGS_ID = 1;

const DEFAULT_DESCRIPTION =
  'Gemeinsam für den Abiball tanzen lernen. Melde dich an, bezahle direkt online und gib ' +
  'deiner Tanzpartnerin oder deinem Tanzpartner danach deinen persönlichen Einladungslink. ' +
  'Du hast noch niemanden? Meld dich trotzdem an – auf deiner Anmeldeseite siehst du, wer auch noch ' +
  'eine Tanzpartnerin oder einen Tanzpartner sucht, und kannst dich mit ihnen connecten.';

export async function getDanceSettings(): Promise<DanceSettingsModel> {
  const existing = await prisma.danceSettings.findUnique({ where: { id: DANCE_SETTINGS_ID } });
  if (existing) return existing;

  return prisma.danceSettings.upsert({
    where: { id: DANCE_SETTINGS_ID },
    update: {},
    create: { id: DANCE_SETTINGS_ID, description: DEFAULT_DESCRIPTION },
  });
}

export type DanceVisibility = {
  /** Darf die Seite überhaupt gesehen werden? */
  visible: boolean;
  /** Sichtbar nur, weil ein Admin angemeldet ist – die Seite zeigt dann einen Vorschau-Hinweis. */
  preview: boolean;
  settings: DanceSettingsModel;
};

export async function getDanceVisibility(): Promise<DanceVisibility> {
  const settings = await getDanceSettings();
  if (settings.published) return { visible: true, preview: false, settings };

  const user = await getAuthenticatedUser();
  const isAdmin = hasRole(user, ['ADMIN']);
  return { visible: isAdmin, preview: isAdmin, settings };
}

export function evaluateDanceWindow(settings: DanceSettingsModel, now: Date = new Date()): OrderWindowStatus {
  return evaluateOrderWindow({ startAt: settings.registrationStartAt, endAt: settings.registrationEndAt }, now);
}

/**
 * Eine noch nicht bezahlte Anmeldung hält ihren Platz, solange ihre Stripe-Session laufen
 * kann (30 Minuten) – plus etwas Puffer. Danach zählt sie nicht mehr, auch wenn kein
 * Webhook "abgelaufen" gemeldet hat.
 */
const PENDING_HOLD_MS = 35 * 60 * 1000;

/** Belegte Plätze: bezahlt, plus frisch angelegte, noch laufende Zahlungen. */
export async function countTakenSpots(options: { excludeId?: string; now?: Date } = {}): Promise<number> {
  const now = options.now ?? new Date();
  return prisma.danceRegistration.count({
    where: {
      ...(options.excludeId ? { id: { not: options.excludeId } } : {}),
      OR: [
        { paymentStatus: 'PAID' },
        { paymentStatus: 'PENDING', updatedAt: { gt: new Date(now.getTime() - PENDING_HOLD_MS) } },
      ],
    },
  });
}

export async function hasFreeSpot(settings: DanceSettingsModel, options: { excludeId?: string } = {}): Promise<boolean> {
  if (settings.maxParticipants === null) return true;
  return (await countTakenSpots(options)) < settings.maxParticipants;
}
