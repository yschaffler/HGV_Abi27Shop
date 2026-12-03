import 'server-only';
import { prisma } from './db';
import { logger } from './logger';

/**
 * Protokoll für Aktionen, die Geld, Berechtigungen oder Warenausgabe betreffen.
 *
 * Datensparsam: Akteur, Aktion, betroffene Entität und eine kurze Zusammenfassung.
 * Keine Request-Bodies, keine IP-Adressen, keine Kontaktdaten von Bestellern.
 */

export const AUDIT_ACTIONS = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGOUT',
  'USER_CREATED',
  'USER_UPDATED',
  'USER_DEACTIVATED',
  'USER_TOTP_RESET',
  'TRUSTED_DEVICE_ADDED',
  'TRUSTED_DEVICE_REMOVED',
  'RECOVERY_CODES_REGENERATED',
  'SESSIONS_REVOKED',
  'PRODUCT_CREATED',
  'PRODUCT_UPDATED',
  'PRODUCT_IMAGE_ADDED',
  'PRODUCT_IMAGE_REMOVED',
  'VARIANT_CREATED',
  'VARIANT_UPDATED',
  'SETTINGS_UPDATED',
  'ACCESS_CODE_SET',
  'ACCESS_CODE_CLEARED',
  'HERO_IMAGE_SET',
  'HERO_IMAGE_REMOVED',
  'ORDER_PAYMENT_STATUS_CHANGED',
  'ORDER_FULFILLMENT_STATUS_CHANGED',
  'ORDER_NOTE_UPDATED',
  'ORDER_ITEM_CHANGED',
  'ORDER_CONFIRMATION_SENT',
  'ORDER_PAYMENT_RECONCILED',
  'ITEM_DISTRIBUTED',
  'ITEM_DISTRIBUTION_REVOKED',
  'ORDER_DISTRIBUTED_ALL',
  'ORDER_DISTRIBUTION_REVOKED',
  'BROADCAST_SENT',
  'EXPORT_DOWNLOADED',
  'DANCE_SETTINGS_UPDATED',
  'DANCE_PAIRED',
  'DANCE_UNPAIRED',
  'DANCE_REGISTRATION_CANCELLED',
  'DANCE_PAYMENT_RECONCILED',
  'DANCE_CONFIRMATION_SENT',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditActor = {
  id: string | null;
  email: string;
};

export async function recordAudit(params: {
  actor: AuditActor;
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  summary: string;
}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorUserId: params.actor.id,
        actorEmail: params.actor.email,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        summary: params.summary.slice(0, 1000),
      },
    });
  } catch (error) {
    // Ein fehlgeschlagenes Protokoll darf die eigentliche Aktion nicht zurücknehmen –
    // es wird aber laut geloggt, weil eine Lücke im Audit-Log relevant ist.
    logger.error('Audit-Eintrag konnte nicht geschrieben werden', {
      action: params.action,
      entityType: params.entityType,
      error,
    });
  }
}
