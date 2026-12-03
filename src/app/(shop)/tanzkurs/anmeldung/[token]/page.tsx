import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CircleAlertIcon, HeartHandshakeIcon, LoaderCircleIcon, UsersIcon } from 'lucide-react';
import { CopyField } from '@/components/dance/copy-field';
import { DancePageEffects } from '@/components/dance/dance-page-effects';
import { DancePairForm } from '@/components/dance/dance-pair-form';
import { DancePartnerList } from '@/components/dance/dance-partner-list';
import { DancePreviewBanner } from '@/components/dance/dance-preview-banner';
import { DanceResumeForm } from '@/components/dance/dance-resume-form';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InfoTip } from '@/components/ui/info-tip';
import { formatCents } from '@/lib/money';
import { DANCE_GENDER_LABEL } from '@/lib/validation/dance';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { publicTokenSchema } from '@/lib/validation/order';
import { canSeePartnerList, listOpenPartners } from '@/server/dance/partner-list';
import { reconcileDanceRegistration } from '@/server/dance/payment';
import { findRegistrationByPublicToken } from '@/server/dance/registration';
import { evaluateDanceWindow, getDanceVisibility } from '@/server/dance/settings';
import { appUrl } from '@/server/env';
import { logUnexpected } from '@/server/logger';
import { clientIp } from '@/server/request-context';
import { isStripeConfigured } from '@/server/stripe/client';

export const metadata: Metadata = { title: 'Deine Anmeldung', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Persönliche Seite einer Anmeldung. Der Token in der URL ist das einzige Zugangsmerkmal,
 * wie bei /bestellung/<token>. Die Seite setzt nie selbst einen Zahlungsstatus; steht die
 * Anmeldung noch offen, fragt aber der Server bei Stripe nach (gedrosselt je Anmeldung).
 */
export default async function DanceRegistrationPage({ params, searchParams }: PageProps) {
  const visibility = await getDanceVisibility();
  if (!visibility.visible) notFound();

  const [{ token }, query] = await Promise.all([params, searchParams]);
  const parsed = publicTokenSchema.safeParse(token);
  if (!parsed.success) notFound();

  const ip = await clientIp();
  if (!checkRateLimit(`order-lookup:${ip}`, RATE_LIMITS.orderLookup).allowed) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="text-2xl">Zu viele Anfragen</h1>
        <p className="text-muted-foreground mt-2">Bitte versuche es in ein paar Minuten noch einmal.</p>
      </div>
    );
  }

  let registration = await findRegistrationByPublicToken(parsed.data);
  if (!registration) notFound();

  if (
    registration.paymentStatus === 'PENDING' &&
    registration.stripeCheckoutSessionId &&
    isStripeConfigured() &&
    checkRateLimit(`dance-reconcile:${registration.id}`, RATE_LIMITS.orderReconcile).allowed
  ) {
    try {
      const reconciled = await reconcileDanceRegistration(registration.id);
      if (reconciled.status === 'paid_now') {
        registration = (await findRegistrationByPublicToken(parsed.data)) ?? registration;
      }
    } catch (error) {
      logUnexpected('dance-page-reconcile', error);
    }
  }

  const { settings } = visibility;
  const status = registration.paymentStatus;
  const awaitingPayment = status === 'PENDING' && query['zahlung'] === 'erfolgreich';
  const unpaid = status === 'PENDING' || status === 'FAILED';
  const canResume = unpaid && evaluateDanceWindow(settings).isOpen;
  const inviteUrl = appUrl(`/tanzkurs/einladung/${registration.inviteToken}`);
  const showPartnerList = canSeePartnerList(registration);
  const openPartners = showPartnerList ? await listOpenPartners(registration) : [];

  const statusBadge =
    status === 'PAID' ? (
      <Badge variant="success">Angemeldet</Badge>
    ) : unpaid ? (
      <Badge variant="warning">Noch nicht bezahlt</Badge>
    ) : (
      <Badge variant="neutral">{status === 'REFUNDED' ? 'Erstattet' : 'Abgemeldet'}</Badge>
    );

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
      <DancePageEffects awaitingPayment={awaitingPayment} />
      {visibility.preview ? <DancePreviewBanner /> : null}

      <p className="eyebrow text-muted-foreground">{settings.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl sm:text-4xl">
          {registration.firstName} {registration.lastName}
        </h1>
        {awaitingPayment ? null : statusBadge}
      </div>

      <div className="mt-6 space-y-5">
        {awaitingPayment ? (
          <Alert variant="warning">
            <LoaderCircleIcon aria-hidden="true" />
            <AlertTitle>Zahlung wird bestätigt …</AlertTitle>
            <AlertDescription>
              <p>Dauert meist nur Sekunden – die Seite aktualisiert sich selbst.</p>
            </AlertDescription>
          </Alert>
        ) : unpaid ? (
          <Alert variant="warning">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>Zahlung offen</AlertTitle>
            <AlertDescription>
              <p>Erst mit der Zahlung ist dein Platz sicher.</p>
              {canResume ? (
                <div className="mt-3">
                  <DanceResumeForm token={registration.publicToken} />
                </div>
              ) : (
                <p className="mt-2 font-medium">Die Anmeldung ist geschlossen. Bitte wende dich an die Q-Sprecher.</p>
              )}
            </AlertDescription>
          </Alert>
        ) : status !== 'PAID' ? (
          <Alert variant="warning">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>
              <p>Diese Anmeldung ist nicht mehr aktiv. Bei Fragen wende dich an die Q-Sprecher.</p>
            </AlertDescription>
          </Alert>
        ) : null}

        {status === 'PAID' ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <HeartHandshakeIcon className="size-5" aria-hidden="true" />
                Tanzpartner/in
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {registration.partner ? (
                <p className="text-lg">
                  <strong>
                    {registration.partner.firstName} {registration.partner.lastName}
                  </strong>
                </p>
              ) : (
                <>
                  {registration.requestedPartner ? (
                    <p className="text-muted-foreground text-sm">
                      {registration.requestedPartner.firstName} {registration.requestedPartner.lastName} war bei deiner
                      Zahlung schon vergeben.
                    </p>
                  ) : null}

                  <DancePairForm token={registration.publicToken} />

                  <div className="border-border border-t pt-5">
                    <div className="flex items-center gap-1">
                      <p className="text-muted-foreground text-sm">Dein Code</p>
                      <InfoTip label="Wofür ist mein Code?">
                        Gib ihn deiner Tanzpartnerin bzw. deinem Tanzpartner. Wer ihn eingibt, ist mit dir als Paar
                        eingetragen.
                      </InfoTip>
                    </div>
                    <p className="font-display text-4xl tracking-[0.15em]">{registration.partnerCode}</p>
                  </div>

                  <details>
                    <summary className="text-primary cursor-pointer text-sm font-medium">
                      Partner/in noch nicht angemeldet? Einladungslink
                    </summary>
                    <div className="mt-3 space-y-2">
                      <p className="text-muted-foreground text-xs">
                        Damit geht die Anmeldung auch ohne Zugangscode, z. B. für jemanden von einer anderen Schule.
                      </p>
                      <CopyField value={inviteUrl} label="Einladungslink" />
                    </div>
                  </details>
                </>
              )}
            </CardContent>
          </Card>
        ) : null}

        {showPartnerList ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UsersIcon className="size-5" aria-hidden="true" />
                Noch ohne Partner
                <InfoTip label="Was ist diese Liste?">
                  Alle aus der Stufe, die bezahlt und noch keine Tanzpartnerin bzw. keinen Tanzpartner haben.
                  Einigt euch und tauscht den Code. Wer am Ende übrig bleibt, wird von uns zugeordnet.
                </InfoTip>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <DancePartnerList
                entries={openPartners.map((entry) => ({
                  id: entry.id,
                  name: `${entry.firstName} ${entry.lastName}`,
                  gender: entry.gender,
                }))}
              />
            </CardContent>
          </Card>
        ) : null}

        <details className="surface-card rounded-xl px-5 py-4">
          <summary className="cursor-pointer text-sm font-semibold">Details zur Anmeldung</summary>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Anmeldenummer</dt>
              <dd className="font-mono">{registration.registrationNumber}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Beitrag</dt>
              <dd>{formatCents(registration.amountCents)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">E-Mail</dt>
              <dd className="break-all">{registration.email}</dd>
            </div>
            {registration.gender ? (
              <div>
                <dt className="text-muted-foreground">Ich bin</dt>
                <dd>{DANCE_GENDER_LABEL[registration.gender]}</dd>
              </div>
            ) : null}
          </dl>
          <p className="text-muted-foreground mt-4 text-xs">
            Diesen Link nicht weitergeben – wer ihn hat, sieht deine Anmeldung.
          </p>
        </details>
      </div>
    </div>
  );
}
