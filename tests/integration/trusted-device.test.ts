import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * "Diesem Gerät 30 Tage vertrauen": Auf einem vertrauten Browser entfällt der zweite Faktor,
 * das Passwort bleibt Pflicht. `next/headers` ist ein kleiner Cookie-Speicher.
 */

type CookieEntry = { name: string; value: string };
const cookieJar = new Map<string, CookieEntry>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => cookieJar.get(name),
    set: (name: string, value: string) => {
      cookieJar.set(name, { name, value });
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  }),
  headers: async () => new Headers({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1' }),
}));

const { prisma } = await import('@/server/db');
const { attemptLogin, changePassword } = await import('@/server/auth/login');
const { getSessionContext, SESSION_COOKIE } = await import('@/server/auth/session');
const { describeUserAgent, listTrustedDevices, removeAllTrustedDevices, trustCurrentDevice, TRUSTED_DEVICE_COOKIE } =
  await import('@/server/auth/trusted-device');
const { createUser } = await import('./factories');

const PASSWORD = 'EinSicheresPasswort123';

beforeEach(() => cookieJar.clear());

/** Neuer Login im selben Browser: Session-Cookie weg, Geräte-Cookie bleibt. */
function logoutKeepDevice() {
  cookieJar.delete(SESSION_COOKIE);
}

describe('Vertrautes Gerät', () => {
  it('ohne Vertrauen verlangt der Login den zweiten Faktor', async () => {
    const user = await createUser('ADMIN');
    const outcome = await attemptLogin(user.email, PASSWORD);
    expect(outcome).toEqual({ ok: true, next: 'TOTP_VERIFY' });
    expect((await getSessionContext())?.totpVerified).toBe(false);
  });

  it('auf einem vertrauten Gerät reicht das Passwort', async () => {
    const user = await createUser('ADMIN');
    await trustCurrentDevice(user.id);
    logoutKeepDevice();

    const outcome = await attemptLogin(user.email, PASSWORD);

    expect(outcome).toEqual({ ok: true, next: 'DONE' });
    expect((await getSessionContext())?.totpVerified).toBe(true);
    const devices = await listTrustedDevices(user.id);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.label).toBe('Safari auf iPhone');
  });

  it('das Passwort bleibt Pflicht', async () => {
    const user = await createUser('ADMIN');
    await trustCurrentDevice(user.id);
    logoutKeepDevice();
    expect((await attemptLogin(user.email, 'falsch-falsch-falsch')).ok).toBe(false);
  });

  it('gilt nur für das Konto, für das es angelegt wurde', async () => {
    const admin = await createUser('ADMIN');
    const other = await createUser('ADMIN', 'zweiter@example.de');
    await trustCurrentDevice(admin.id);
    logoutKeepDevice();
    expect(await attemptLogin(other.email, PASSWORD)).toEqual({ ok: true, next: 'TOTP_VERIFY' });
  });

  it('läuft ab', async () => {
    const user = await createUser('ADMIN');
    await trustCurrentDevice(user.id);
    await prisma.trustedDevice.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    logoutKeepDevice();
    expect(await attemptLogin(user.email, PASSWORD)).toEqual({ ok: true, next: 'TOTP_VERIFY' });
    expect(await prisma.trustedDevice.count()).toBe(0);
  });

  it('ein Passwortwechsel vergisst alle vertrauten Geräte', async () => {
    const user = await createUser('ADMIN');
    await trustCurrentDevice(user.id);
    await changePassword(user.id, 'EinNeuesSicheresPasswort456');
    logoutKeepDevice();
    expect(await attemptLogin(user.email, 'EinNeuesSicheresPasswort456')).toEqual({ ok: true, next: 'TOTP_VERIFY' });
  });

  it('entfernte Geräte gelten nicht mehr', async () => {
    const user = await createUser('ADMIN');
    await trustCurrentDevice(user.id);
    expect(await removeAllTrustedDevices(user.id)).toBe(1);
    logoutKeepDevice();
    expect(await attemptLogin(user.email, PASSWORD)).toEqual({ ok: true, next: 'TOTP_VERIFY' });
  });

  it('speichert nur den Hash des Tokens', async () => {
    const user = await createUser('ADMIN');
    await trustCurrentDevice(user.id);
    const token = cookieJar.get(TRUSTED_DEVICE_COOKIE)?.value as string;
    const row = await prisma.trustedDevice.findFirstOrThrow();
    expect(row.id).not.toBe(token);
    expect(row.id).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('Gerätebeschreibung', () => {
  it('erkennt gängige Browser grob', () => {
    expect(describeUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36 Edg/130.0')).toBe('Edge auf Windows');
    expect(describeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Firefox/131.0')).toBe('Firefox auf Mac');
    expect(describeUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36')).toBe('Chrome auf Android');
    expect(describeUserAgent('')).toBe('Browser auf unbekanntem Gerät');
  });
});
