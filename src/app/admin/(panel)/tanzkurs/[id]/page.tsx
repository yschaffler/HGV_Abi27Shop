import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { DanceRegistrationTools } from '@/components/admin/dance-admin';
import { PaymentStatusBadge } from '@/components/shop/order-status-badge';
import { formatCents } from '@/lib/money';
import { idSchema } from '@/lib/validation/admin';
import { DANCE_ROLE_LABEL } from '@/lib/validation/dance';
import { prisma } from '@/server/db';
import { appUrl } from '@/server/env';

export const metadata: Metadata = { title: 'Tanzkurs-Anmeldung', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const DATE_FORMAT = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' });

export default async function DanceRegistrationAdminPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) notFound();

  const registration = await prisma.danceRegistration.findUnique({
    where: { id: parsed.data },
    include: {
      partner: { select: { id: true, firstName: true, lastName: true, registrationNumber: true, role: true } },
      requestedPartner: { select: { id: true, firstName: true, lastName: true, registrationNumber: true } },
      requestedBy: { select: { id: true, firstName: true, lastName: true, registrationNumber: true, paymentStatus: true } },
    },
  });
  if (!registration) notFound();

  return (
    <div className="space-y-5">
      <Link href="/admin/tanzkurs" className="text-muted-foreground text-sm hover:underline">
        ← Alle Anmeldungen
      </Link>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl">
          {registration.firstName} {registration.lastName}
        </h1>
        <span className="font-mono text-sm">{registration.registrationNumber}</span>
        <PaymentStatusBadge status={registration.paymentStatus} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-5">
          <section className="surface-card rounded-xl p-5">
            <h2 className="text-lg">Tanzpartnerin / Tanzpartner</h2>
            <div className="mt-3 space-y-2 text-sm">
              {registration.partner ? (
                <p>
                  Gepaart mit{' '}
                  <Link href={`/admin/tanzkurs/${registration.partner.id}`} className="font-semibold underline underline-offset-2">
                    {registration.partner.firstName} {registration.partner.lastName}
                  </Link>{' '}
                  ({DANCE_ROLE_LABEL[registration.partner.role]})
                  {registration.pairedAt ? ` seit ${DATE_FORMAT.format(registration.pairedAt)}` : ''}
                </p>
              ) : (
                <p className="text-muted-foreground">Noch ohne Partner.</p>
              )}
              {registration.requestedPartner && registration.requestedPartner.id !== registration.partner?.id ? (
                <p className="text-muted-foreground">
                  Wunsch bei der Anmeldung:{' '}
                  <Link href={`/admin/tanzkurs/${registration.requestedPartner.id}`} className="underline underline-offset-2">
                    {registration.requestedPartner.firstName} {registration.requestedPartner.lastName}
                  </Link>
                </p>
              ) : null}
              {registration.requestedBy.length > 0 ? (
                <p className="text-muted-foreground">
                  Als Wunsch angegeben von:{' '}
                  {registration.requestedBy.map((other, index) => (
                    <span key={other.id}>
                      {index > 0 ? ', ' : ''}
                      <Link href={`/admin/tanzkurs/${other.id}`} className="underline underline-offset-2">
                        {other.firstName} {other.lastName}
                      </Link>
                    </span>
                  ))}
                </p>
              ) : null}
            </div>
          </section>

          <section className="surface-card rounded-xl p-5">
            <h2 className="text-lg">Aktionen</h2>
            <div className="mt-4">
              <DanceRegistrationTools
                registrationId={registration.id}
                paymentStatus={registration.paymentStatus}
                hasStripeSession={Boolean(registration.stripeCheckoutSessionId)}
                hasPartner={Boolean(registration.partnerId)}
                confirmationSent={Boolean(registration.confirmationEmailSentAt)}
              />
            </div>
          </section>
        </div>

        <aside className="space-y-5">
          <section className="surface-card rounded-xl p-5">
            <h2 className="text-lg">Angaben</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div>
                <dt className="text-muted-foreground">E-Mail</dt>
                <dd className="break-all">{registration.email}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Rolle</dt>
                <dd>{DANCE_ROLE_LABEL[registration.role]}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Beitrag</dt>
                <dd>{formatCents(registration.amountCents)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Angemeldet am</dt>
                <dd>{DATE_FORMAT.format(registration.createdAt)}</dd>
              </div>
              {registration.paidAt ? (
                <div>
                  <dt className="text-muted-foreground">Bezahlt am</dt>
                  <dd>{DATE_FORMAT.format(registration.paidAt)}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-muted-foreground">Bestätigung</dt>
                <dd>{registration.confirmationEmailSentAt ? DATE_FORMAT.format(registration.confirmationEmailSentAt) : 'nicht versendet'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Partnercode</dt>
                <dd className="font-mono">{registration.partnerCode}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Stripe Checkout Session</dt>
                <dd className="font-mono text-xs break-all">{registration.stripeCheckoutSessionId ?? '—'}</dd>
              </div>
            </dl>
          </section>

          <section className="surface-card rounded-xl p-5">
            <h2 className="text-lg">Link für die Person</h2>
            <p className="text-muted-foreground mt-2 text-xs break-all">{appUrl(`/tanzkurs/anmeldung/${registration.publicToken}`)}</p>
            <p className="text-muted-foreground mt-2 text-xs">Nur an die Person selbst weitergeben.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
