import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CircleAlertIcon, CircleCheckIcon, HeartHandshakeIcon, LoaderCircleIcon } from 'lucide-react';
import { CopyField } from '@/components/dance/copy-field';
import { DancePageEffects } from '@/components/dance/dance-page-effects';
import { DancePairForm } from '@/components/dance/dance-pair-form';
import { DancePreviewBanner } from '@/components/dance/dance-preview-banner';
import { DanceResumeForm } from '@/components/dance/dance-resume-form';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCents } from '@/lib/money';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { DANCE_ROLE_LABEL } from '@/lib/validation/dance';
import { publicTokenSchema } from '@/lib/validation/order';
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

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
      <DancePageEffects awaitingPayment={awaitingPayment} />
      {visibility.preview ? <DancePreviewBanner /> : null}

      <p className="eyebrow text-muted-foreground">{settings.title}</p>
      <h1 className="mt-2 text-3xl sm:text-4xl">
        {registration.firstName} {registration.lastName}
      </h1>

      <div className="mt-6 space-y-6">
        {awaitingPayment ? (
          <Alert variant="warning">
            <LoaderCircleIcon aria-hidden="true" />
            <AlertTitle>Zahlung wird bestätigt …</AlertTitle>
            <AlertDescription>
              <p>Das dauert normalerweise nur wenige Sekunden. Die Seite aktualisiert sich automatisch.</p>
            </AlertDescription>
          </Alert>
        ) : unpaid ? (
          <Alert variant="warning">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>Noch nicht bezahlt</AlertTitle>
            <AlertDescription>
              <p>
                Deine Anmeldung ist gespeichert, die Zahlung aber noch nicht abgeschlossen. Erst mit
                der Zahlung ist dein Platz sicher.
              </p>
              {canResume ? (
                <div className="mt-3">
                  <DanceResumeForm token={registration.publicToken} />
                </div>
              ) : (
                <p className="mt-2 font-medium">Die Anmeldung ist geschlossen. Bitte wende dich an die Q-Sprecher.</p>
              )}
            </AlertDescription>
          </Alert>
        ) : status === 'PAID' ? (
          <Alert variant="info">
            <CircleCheckIcon aria-hidden="true" />
            <AlertTitle>Du bist angemeldet</AlertTitle>
            <AlertDescription>
              <p>Deine Zahlung ist eingegangen. Die Bestätigung kam per E-Mail.</p>
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="warning">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{status === 'REFUNDED' ? 'Erstattet' : 'Abgemeldet'}</AlertTitle>
            <AlertDescription>
              <p>Diese Anmeldung ist nicht mehr aktiv. Bei Fragen wende dich an die Q-Sprecher.</p>
            </AlertDescription>
          </Alert>
        )}

        {status === 'PAID' ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <HeartHandshakeIcon className="size-5" aria-hidden="true" />
                Tanzpartnerin / Tanzpartner
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {registration.partner ? (
                <p className="text-lg">
                  Ihr seid als Paar eingetragen:{' '}
                  <strong>
                    {registration.partner.firstName} {registration.partner.lastName}
                  </strong>
                </p>
              ) : (
                <>
                  {registration.requestedPartner ? (
                    <p className="text-muted-foreground text-sm">
                      {registration.requestedPartner.firstName} {registration.requestedPartner.lastName} hatte schon eine
                      andere Tanzpartnerin bzw. einen anderen Tanzpartner, als deine Zahlung einging.
                    </p>
                  ) : null}

                  <div>
                    <p className="text-muted-foreground text-sm">Dein Partnercode</p>
                    <p className="font-display mt-1 text-4xl tracking-[0.15em]">{registration.partnerCode}</p>
                  </div>

                  <div>
                    <p className="text-muted-foreground mb-2 text-sm">
                      Oder schick diesen Einladungslink. Damit kann sich deine Tanzpartnerin bzw. dein
                      Tanzpartner auch ohne Zugangscode anmelden – zum Beispiel von einer anderen Schule.
                    </p>
                    <CopyField value={inviteUrl} label="Einladungslink" />
                  </div>

                  <div className="border-border border-t pt-5">
                    <p className="text-muted-foreground mb-3 text-sm">
                      Ist deine Tanzpartnerin oder dein Tanzpartner schon angemeldet? Dann gib hier ihren
                      bzw. seinen Code ein.
                    </p>
                    <DancePairForm token={registration.publicToken} />
                  </div>

                  <p className="text-muted-foreground text-sm">
                    Du hast noch niemanden? Dann musst du nichts tun – wir ordnen alle ohne Partner zu.
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Deine Anmeldung</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Anmeldenummer</dt>
                <dd className="font-mono">{registration.registrationNumber}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Beitrag</dt>
                <dd>{formatCents(registration.amountCents)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Ich tanze am liebsten</dt>
                <dd>{DANCE_ROLE_LABEL[registration.role]}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">E-Mail</dt>
                <dd className="break-all">{registration.email}</dd>
              </div>
            </dl>
            <p className="text-muted-foreground mt-4 text-xs">
              Diesen Link bitte nicht weitergeben – wer ihn hat, sieht deine Anmeldung. Zum Einladen
              ist der Einladungslink da.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
