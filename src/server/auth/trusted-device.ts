import 'server-only';
import { cookies, headers } from 'next/headers';
import { prisma } from '../db';
import { isProduction } from '../env';
import { createSessionToken, hashSessionToken } from '../crypto/tokens';

/**
 * "Diesem Gerät 30 Tage vertrauen".
 *
 * Nach einer erfolgreichen Prüfung des zweiten Faktors kann der Browser als vertraut markiert
 * werden. Bei späteren Anmeldungen auf diesem Gerät entfällt dann der Code aus der
 * Authenticator-App – das Passwort samt Kontosperre und Rate Limit bleibt Pflicht.
 *
 * Umsetzung wie bei den Sessions: ein zufälliges 256-Bit-Token im httpOnly-Cookie, in der
 * Datenbank nur dessen SHA-256-Hash. Ein Eintrag gilt nur für genau den Benutzer, für den er
 * angelegt wurde, und läuft nach 30 Tagen ab, egal wie oft er benutzt wird. Passwortwechsel,
 * 2FA-Reset und Deaktivierung löschen alle Einträge eines Benutzers.
 */

export const TRUSTED_DEVICE_COOKIE = 'abishop_trusted_device';
export const TRUSTED_DEVICE_DAYS = 30;

function cookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: isProduction(),
    // Strikt: Das Cookie wird nur bei Anfragen von der eigenen Seite mitgeschickt.
    sameSite: 'strict' as const,
    path: '/',
    expires,
  };
}

/** Grobe, datensparsame Beschreibung des Geräts für die Übersicht. */
export function describeUserAgent(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('firefox/') || ua.includes('fxios/')
      ? 'Firefox'
      : ua.includes('chrome/') || ua.includes('crios/')
        ? 'Chrome'
        : ua.includes('safari/')
          ? 'Safari'
          : 'Browser';
  const system = ua.includes('iphone')
    ? 'iPhone'
    : ua.includes('ipad')
      ? 'iPad'
      : ua.includes('android')
        ? 'Android'
        : ua.includes('windows')
          ? 'Windows'
          : ua.includes('mac os')
            ? 'Mac'
            : ua.includes('linux')
              ? 'Linux'
              : 'unbekanntem Gerät';
  return `${browser} auf ${system}`;
}

async function readToken(): Promise<string | null> {
  const value = (await cookies()).get(TRUSTED_DEVICE_COOKIE)?.value;
  return value && value.length >= 32 && value.length <= 128 ? value : null;
}

/** Markiert den aktuellen Browser für diesen Benutzer als vertraut und setzt das Cookie. */
export async function trustCurrentDevice(userId: string): Promise<void> {
  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + TRUSTED_DEVICE_DAYS * 24 * 60 * 60 * 1000);
  const label = describeUserAgent((await headers()).get('user-agent') ?? '');

  await prisma.trustedDevice.create({ data: { id: hashSessionToken(token), userId, label, expiresAt } });
  (await cookies()).set(TRUSTED_DEVICE_COOKIE, token, cookieOptions(expiresAt));
}

/**
 * Ist der aktuelle Browser für genau diesen Benutzer vertraut? Abgelaufene Einträge werden
 * dabei gelöscht.
 */
export async function isCurrentDeviceTrusted(userId: string): Promise<boolean> {
  const token = await readToken();
  if (!token) return false;

  const id = hashSessionToken(token);
  const device = await prisma.trustedDevice.findUnique({ where: { id } });
  if (!device || device.userId !== userId) return false;

  if (device.expiresAt.getTime() <= Date.now()) {
    await prisma.trustedDevice.deleteMany({ where: { id } });
    return false;
  }

  await prisma.trustedDevice.update({ where: { id }, data: { lastUsedAt: new Date() } });
  return true;
}

/** Hash des Tokens im aktuellen Browser – um "dieses Gerät" in der Übersicht zu markieren. */
export async function currentTrustedDeviceId(): Promise<string | null> {
  const token = await readToken();
  return token ? hashSessionToken(token) : null;
}

export async function listTrustedDevices(userId: string) {
  return prisma.trustedDevice.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { lastUsedAt: 'desc' },
    select: { id: true, label: true, createdAt: true, lastUsedAt: true, expiresAt: true },
  });
}

/** Entfernt ein Gerät – nur eines des angegebenen Benutzers. */
export async function removeTrustedDevice(userId: string, deviceId: string): Promise<boolean> {
  const removed = await prisma.trustedDevice.deleteMany({ where: { id: deviceId, userId } });
  return removed.count === 1;
}

/** Nach Passwortwechsel, 2FA-Reset oder Deaktivierung: kein Gerät ist mehr vertraut. */
export async function removeAllTrustedDevices(userId: string): Promise<number> {
  const removed = await prisma.trustedDevice.deleteMany({ where: { userId } });
  return removed.count;
}

export async function purgeExpiredTrustedDevices(): Promise<void> {
  await prisma.trustedDevice.deleteMany({ where: { expiresAt: { lte: new Date() } } });
}
