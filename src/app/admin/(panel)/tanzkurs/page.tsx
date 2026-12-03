import Link from 'next/link';
import type { Metadata } from 'next';
import { z } from 'zod';
import { DanceCatchUpButton, DancePairingForm, DanceSettingsForm } from '@/components/admin/dance-admin';
import { Disclosure } from '@/components/admin/disclosure';
import { StatCard } from '@/components/admin/stat-card';
import { PaymentStatusBadge } from '@/components/shop/order-status-badge';
import { toBerlinDateTimeLocal } from '@/lib/berlin-time';
import { centsToEuroInput, formatCents } from '@/lib/money';
import { DANCE_FILTERS, getDanceStats, listDanceRegistrations, listUnpairedPaid, type GenderCounts } from '@/server/dance/admin';
import { DANCE_GENDER_LABEL, type DanceGenderValue } from '@/lib/validation/dance';
import { countTakenSpots, getDanceSettings } from '@/server/dance/settings';

const DATE_FORMAT = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeZone: 'Europe/Berlin' });

export const metadata: Metadata = { title: 'Tanzkurs', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const FILTER_LABEL: Record<(typeof DANCE_FILTERS)[number], string> = {
  bezahlt: 'Bezahlt',
  'ohne-partner': 'Bezahlt, ohne Partner',
  offen: 'Zahlung offen',
  alle: 'Alle',
};

const GENDER_ROWS: Array<{ key: keyof GenderCounts; label: string; always: boolean }> = [
  { key: 'GIRL', label: 'Mädchen', always: true },
  { key: 'BOY', label: 'Jungen', always: true },
  { key: 'OTHER', label: 'Divers / keine Angabe', always: false },
  { key: 'UNKNOWN', label: 'Ohne Angabe (alte Anmeldungen)', always: false },
];

function genderShort(gender: DanceGenderValue | null): string {
  return gender === 'GIRL' ? 'M' : gender === 'BOY' ? 'J' : gender === 'OTHER' ? 'D' : '–';
}

const querySchema = z.object({
  filter: z.enum(DANCE_FILTERS).default('bezahlt'),
  suche: z.string().trim().max(80).optional(),
});

export default async function DanceAdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parsed = querySchema.safeParse(await searchParams);
  const query = parsed.success ? parsed.data : querySchema.parse({});

  const [settings, stats, registrations, candidates, taken] = await Promise.all([
    getDanceSettings(),
    getDanceStats(),
    listDanceRegistrations(query.filter, query.suche),
    listUnpairedPaid(),
    countTakenSpots(),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl">{settings.title}</h1>
          <span className="border-border rounded-full border px-2.5 py-0.5 text-xs font-semibold">
            {settings.published ? 'Freigeschaltet' : 'Nur für Admins sichtbar'}
          </span>
        </div>
        <Link href="/tanzkurs" className="text-sm underline underline-offset-2">
          Anmeldeseite ansehen
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Bezahlt angemeldet"
          value={String(stats.paid)}
          {...(settings.maxParticipants !== null ? { hint: `${taken} von ${settings.maxParticipants} Plätzen belegt` } : {})}
        />
        <StatCard label="Paare" value={String(stats.pairs)} />
        <StatCard
          label="Ohne Partner"
          value={String(stats.withoutPartner)}
          hint={`Mädchen ${stats.unpairedByGender.GIRL} · Jungen ${stats.unpairedByGender.BOY}`}
        />
        <StatCard label="Zahlung offen" value={String(stats.open)} hint={`Beitrag ${formatCents(settings.priceCents)}`} />
      </div>

      <section className="surface-card overflow-x-auto rounded-xl p-5">
        <h2 className="text-lg">Mädchen und Jungen</h2>
        <table className="mt-3 w-full max-w-xl text-sm tabular-nums">
          <thead className="text-muted-foreground border-border border-b text-left">
            <tr>
              <th className="py-2 pr-4 font-medium" />
              <th className="py-2 pr-4 text-right font-medium">Bezahlt</th>
              <th className="py-2 pr-4 text-right font-medium">Im Paar</th>
              <th className="py-2 text-right font-medium">Ohne Partner</th>
            </tr>
          </thead>
          <tbody>
            {GENDER_ROWS.filter((row) => row.always || stats.paidByGender[row.key] > 0).map((row) => (
              <tr key={row.key} className="border-border border-b last:border-0">
                <td className="py-2 pr-4">{row.label}</td>
                <td className="py-2 pr-4 text-right font-semibold">{stats.paidByGender[row.key]}</td>
                <td className="py-2 pr-4 text-right">{stats.paidByGender[row.key] - stats.unpairedByGender[row.key]}</td>
                <td className="py-2 text-right">{stats.unpairedByGender[row.key]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="surface-card rounded-xl p-5">
        <Disclosure summary="Einstellungen" defaultOpen={!settings.published}>
          <DanceSettingsForm
            values={{
              published: settings.published,
              title: settings.title,
              description: settings.description ?? '',
              price: centsToEuroInput(settings.priceCents),
              registrationStartAt: toBerlinDateTimeLocal(settings.registrationStartAt),
              registrationEndAt: toBerlinDateTimeLocal(settings.registrationEndAt),
              maxParticipants: settings.maxParticipants === null ? '' : String(settings.maxParticipants),
              terms: settings.terms ?? '',
            }}
          />
        </Disclosure>
      </section>

      <section className={`surface-card rounded-xl p-4 ${stats.missingMails > 0 ? 'border-l-4' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl text-sm">
            <h2 className="text-base">Zahlungen und Bestätigungen nachholen</h2>
            <p className="text-muted-foreground mt-1">
              {stats.open} offene Anmeldung(en) mit Stripe-Zahlung · {stats.missingMails} bezahlte ohne
              Bestätigung. Fragt Stripe direkt und bucht nur bestätigte Zahlungen mit passendem Betrag.
            </p>
          </div>
          <DanceCatchUpButton />
        </div>
      </section>

      <section className="surface-card space-y-4 rounded-xl p-5">
        <div>
          <h2 className="text-lg">Noch ohne Partner ({candidates.length})</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Bezahlt, aber noch ohne Partner. Diese Liste sehen auch die Betroffenen selbst auf ihrer Anmeldeseite.
          </p>
        </div>

        {candidates.length > 0 ? (
          <div className="border-border overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="text-muted-foreground border-border border-b text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Anmeldung</th>
                  <th className="px-3 py-2 font-medium">Bezahlt am</th>
                  <th className="px-3 py-2 font-medium">Geschlecht</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((candidate) => (
                  <tr key={candidate.id} className="border-border border-b last:border-0">
                    <td className="px-3 py-2">
                      <Link href={`/admin/tanzkurs/${candidate.id}`} className="hover:underline">
                        {candidate.lastName}, {candidate.firstName}
                      </Link>
                    </td>
                    <td className="px-3 py-2 font-mono">{candidate.registrationNumber}</td>
                    <td className="px-3 py-2">{candidate.paidAt ? DATE_FORMAT.format(candidate.paidAt) : '—'}</td>
                    <td className="px-3 py-2">{candidate.gender ? DANCE_GENDER_LABEL[candidate.gender] : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="border-border border-t pt-4">
          <h3 className="text-base">Paar von Hand bilden</h3>
          <p className="text-muted-foreground mt-1 mb-3 text-sm">Zur Auswahl stehen nur bezahlte Anmeldungen ohne Partner.</p>
          <DancePairingForm
            candidates={candidates.map((candidate) => ({
              id: candidate.id,
              label: `${candidate.lastName}, ${candidate.firstName} (${genderShort(candidate.gender)}) · ${candidate.registrationNumber}`,
            }))}
          />
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="filter" className="field-label">Anzeigen</label>
              <select id="filter" name="filter" defaultValue={query.filter} className="field-input">
                {DANCE_FILTERS.map((filter) => (
                  <option key={filter} value={filter}>
                    {FILTER_LABEL[filter]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="suche" className="field-label">Name, E-Mail oder Nummer</label>
              <input id="suche" name="suche" defaultValue={query.suche ?? ''} maxLength={80} className="field-input" />
            </div>
            <button type="submit" className="btn-primary">Filtern</button>
          </form>

          <div className="flex gap-2 text-sm">
            <a href="/api/admin/tanzkurs/export?format=xlsx" className="btn-secondary">Paarliste (Excel)</a>
            <a href="/api/admin/tanzkurs/export?format=csv" className="btn-secondary">CSV</a>
          </div>
        </div>

        <div className="surface-card overflow-x-auto rounded-xl">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground border-border border-b text-left">
              <tr>
                <th className="px-4 py-3 font-medium">Anmeldung</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">M/J</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Partner/in</th>
              </tr>
            </thead>
            <tbody>
              {registrations.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground px-4 py-8 text-center">
                    Keine Anmeldungen.
                  </td>
                </tr>
              ) : (
                registrations.map((registration) => (
                  <tr key={registration.id} className="border-border border-b last:border-0">
                    <td className="px-4 py-3 font-mono">
                      <Link href={`/admin/tanzkurs/${registration.id}`} className="hover:underline">
                        {registration.registrationNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/admin/tanzkurs/${registration.id}`} className="hover:underline">
                        {registration.lastName}, {registration.firstName}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{genderShort(registration.gender)}</td>
                    <td className="px-4 py-3">
                      <PaymentStatusBadge status={registration.paymentStatus} />
                    </td>
                    <td className="px-4 py-3">
                      {registration.partner ? (
                        `${registration.partner.firstName} ${registration.partner.lastName}`
                      ) : registration.requestedPartner ? (
                        <span className="text-muted-foreground">
                          Wunsch: {registration.requestedPartner.firstName} {registration.requestedPartner.lastName}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
