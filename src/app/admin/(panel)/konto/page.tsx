import type { Metadata } from 'next';
import { RegenerateRecoveryCodes, RevokeOtherSessions, TrustedDevices } from '@/components/admin/account-security';
import { InfoTip } from '@/components/ui/info-tip';
import { countOpenRecoveryCodes } from '@/server/auth/login';
import { requireAdmin } from '@/server/auth/rbac';
import { getSessionContext } from '@/server/auth/session';
import { currentTrustedDeviceId, listTrustedDevices, TRUSTED_DEVICE_DAYS } from '@/server/auth/trusted-device';
import { prisma } from '@/server/db';

export const metadata: Metadata = { title: 'Mein Konto', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const DATE = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeZone: 'Europe/Berlin' });
const DATE_TIME = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Berlin' });

export default async function AccountPage() {
  const user = await requireAdmin();
  const context = await getSessionContext();

  const [account, openCodes, devices, currentDevice, otherSessions] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { totpConfirmedAt: true, lastLoginAt: true } }),
    countOpenRecoveryCodes(user.id),
    listTrustedDevices(user.id),
    currentTrustedDeviceId(),
    prisma.session.count({
      where: { userId: user.id, expiresAt: { gt: new Date() }, ...(context ? { id: { not: context.sessionId } } : {}) },
    }),
  ]);

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl">Mein Konto</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {user.name} · {user.email}
        </p>
      </div>

      <section className="surface-card space-y-4 rounded-xl p-5">
        <div className="flex items-center gap-1">
          <h2 className="text-lg">Zwei-Faktor-Anmeldung</h2>
          <InfoTip label="Was ist das?">
            Beim Login wird nach dem Passwort ein Code aus der Authenticator-App abgefragt. Wer nur dein Passwort
            kennt, kommt so nicht hinein.
          </InfoTip>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Status</dt>
            <dd className="font-medium">{account.totpConfirmedAt ? `Aktiv seit ${DATE.format(account.totpConfirmedAt)}` : 'Nicht eingerichtet'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Notfallcodes übrig</dt>
            <dd className={`font-medium ${openCodes <= 2 ? 'text-destructive' : ''}`}>{openCodes} von 8</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Letzter Login</dt>
            <dd>{account.lastLoginAt ? DATE_TIME.format(account.lastLoginAt) : '—'}</dd>
          </div>
        </dl>
        {account.totpConfirmedAt ? (
          <div className="border-border border-t pt-4">
            <div className="mb-2 flex items-center gap-1">
              <h3 className="text-sm font-semibold">Neue Notfallcodes</h3>
              <InfoTip label="Wann brauche ich das?">
                Wenn Codes verbraucht oder verloren sind. Notfallcodes ersetzen die App, falls das Handy weg ist. Die
                alten Codes werden dabei ungültig.
              </InfoTip>
            </div>
            <RegenerateRecoveryCodes />
          </div>
        ) : null}
      </section>

      <section className="surface-card space-y-3 rounded-xl p-5">
        <div className="flex items-center gap-1">
          <h2 className="text-lg">Vertraute Geräte</h2>
          <InfoTip label="Was heißt vertraut?">
            Auf diesen Geräten reicht beim Login das Passwort, der Code entfällt – jeweils für {TRUSTED_DEVICE_DAYS} Tage.
            Ein Passwortwechsel oder 2FA-Reset entfernt alle.
          </InfoTip>
        </div>
        <TrustedDevices
          devices={devices.map((device) => ({
            id: device.id,
            label: device.label,
            detail: `zuletzt ${DATE_TIME.format(device.lastUsedAt)} · bis ${DATE.format(device.expiresAt)}`,
            current: device.id === currentDevice,
          }))}
        />
      </section>

      <section className="surface-card space-y-3 rounded-xl p-5">
        <h2 className="text-lg">Angemeldete Geräte</h2>
        <p className="text-muted-foreground text-sm">
          {otherSessions === 0 ? 'Nur hier angemeldet.' : `Außer hier noch auf ${otherSessions} Gerät(en) angemeldet.`}
        </p>
        {otherSessions > 0 ? <RevokeOtherSessions /> : null}
      </section>
    </div>
  );
}
