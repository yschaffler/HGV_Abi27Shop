'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { recordAudit } from '@/server/audit';
import { replaceRecoveryCodes } from '@/server/auth/login';
import { authorize } from '@/server/auth/rbac';
import { getSessionContext } from '@/server/auth/session';
import { verifyTotpCode } from '@/server/auth/totp';
import {
  currentTrustedDeviceId,
  removeAllTrustedDevices,
  removeTrustedDevice,
  TRUSTED_DEVICE_COOKIE,
} from '@/server/auth/trusted-device';
import { createRecoveryCode } from '@/server/crypto/tokens';
import { prisma } from '@/server/db';
import { logUnexpected } from '@/server/logger';
import { assertSameOrigin } from '@/server/request-context';
import type { ActionState } from '../actions';

/**
 * "Mein Konto": Jede Aktion wirkt ausschließlich auf das eigene Konto – die Benutzer-ID kommt
 * aus der Session, nie aus dem Formular.
 */

export type RecoveryCodesState = ActionState & { codes?: string[] };

const RECOVERY_CODE_COUNT = 8;
const PATH = '/admin/konto';

async function guard(): Promise<{ ok: true; userId: string; email: string } | { ok: false; state: ActionState }> {
  const origin = await assertSameOrigin();
  if (!origin.ok) return { ok: false, state: { status: 'error', message: origin.message } };
  const auth = await authorize(['ADMIN']);
  if (!auth.ok) return { ok: false, state: { status: 'error', message: auth.error } };
  return { ok: true, userId: auth.user.id, email: auth.user.email };
}

export async function removeTrustedDeviceAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard();
  if (!g.ok) return g.state;

  const deviceId = z.string().regex(/^[a-f0-9]{64}$/).safeParse(formData.get('deviceId'));
  if (!deviceId.success) return { status: 'error', message: 'Ungültiges Gerät.' };

  if (!(await removeTrustedDevice(g.userId, deviceId.data))) {
    return { status: 'error', message: 'Dieses Gerät ist schon entfernt.' };
  }
  if ((await currentTrustedDeviceId()) === deviceId.data) (await cookies()).delete(TRUSTED_DEVICE_COOKIE);

  await recordAudit({
    actor: { id: g.userId, email: g.email },
    action: 'TRUSTED_DEVICE_REMOVED',
    entityType: 'User',
    entityId: g.userId,
    summary: 'Vertrautes Gerät entfernt',
  });
  revalidatePath(PATH);
  return { status: 'ok', message: 'Gerät entfernt. Dort ist beim nächsten Login wieder der Code nötig.' };
}

export async function removeAllTrustedDevicesAction(_previous: ActionState): Promise<ActionState> {
  const g = await guard();
  if (!g.ok) return g.state;

  const count = await removeAllTrustedDevices(g.userId);
  (await cookies()).delete(TRUSTED_DEVICE_COOKIE);

  await recordAudit({
    actor: { id: g.userId, email: g.email },
    action: 'TRUSTED_DEVICE_REMOVED',
    entityType: 'User',
    entityId: g.userId,
    summary: `Alle vertrauten Geräte entfernt (${count})`,
  });
  revalidatePath(PATH);
  return { status: 'ok', message: 'Kein Gerät ist mehr vertraut.' };
}

export async function revokeOtherSessionsAction(_previous: ActionState): Promise<ActionState> {
  const g = await guard();
  if (!g.ok) return g.state;

  const context = await getSessionContext();
  if (!context) return { status: 'error', message: 'Nicht angemeldet.' };

  const removed = await prisma.session.deleteMany({ where: { userId: g.userId, id: { not: context.sessionId } } });

  await recordAudit({
    actor: { id: g.userId, email: g.email },
    action: 'SESSIONS_REVOKED',
    entityType: 'User',
    entityId: g.userId,
    summary: `Auf ${removed.count} anderen Gerät(en) abgemeldet`,
  });
  revalidatePath(PATH);
  return { status: 'ok', message: removed.count > 0 ? `Auf ${removed.count} Gerät(en) abgemeldet.` : 'Es war sonst nirgends angemeldet.' };
}

/**
 * Neue Notfallcodes. Verlangt einen aktuellen Code aus der Authenticator-App – wer nur eine
 * offene Session erwischt, soll sich damit keinen dauerhaften Zugang verschaffen können.
 * Die alten Codes sind danach ungültig; die neuen werden genau einmal angezeigt.
 */
export async function regenerateRecoveryCodesAction(
  _previous: RecoveryCodesState,
  formData: FormData,
): Promise<RecoveryCodesState> {
  const g = await guard();
  if (!g.ok) return g.state;

  if (!checkRateLimit(`recovery-regen:${g.userId}`, RATE_LIMITS.loginPerAccount).allowed) {
    return { status: 'error', message: 'Zu viele Versuche. Bitte kurz warten.' };
  }

  const code = z.string().trim().regex(/^\d{6}$/).safeParse(String(formData.get('code') ?? '').replace(/\s/g, ''));
  if (!code.success) return { status: 'error', message: 'Bitte den sechsstelligen Code aus der App eingeben.' };

  try {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: g.userId }, select: { totpSecret: true, totpConfirmedAt: true } });
    if (!user.totpSecret || !user.totpConfirmedAt) return { status: 'error', message: 'Der zweite Faktor ist nicht eingerichtet.' };
    if (!(await verifyTotpCode(user.totpSecret, code.data))) return { status: 'error', message: 'Der Code stimmt nicht.' };

    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => createRecoveryCode());
    await replaceRecoveryCodes(g.userId, codes);

    await recordAudit({
      actor: { id: g.userId, email: g.email },
      action: 'RECOVERY_CODES_REGENERATED',
      entityType: 'User',
      entityId: g.userId,
      summary: 'Neue Notfallcodes erzeugt, alte ungültig',
    });
    revalidatePath(PATH);
    return { status: 'ok', codes };
  } catch (error) {
    const errorId = logUnexpected('regenerateRecoveryCodesAction', error);
    return { status: 'error', message: `Das hat nicht geklappt. (Kennung ${errorId})` };
  }
}
