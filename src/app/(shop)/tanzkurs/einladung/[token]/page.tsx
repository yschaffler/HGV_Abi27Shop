import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HeartHandshakeIcon, UsersIcon } from 'lucide-react';
import { DancePreviewBanner } from '@/components/dance/dance-preview-banner';
import { DanceRegistrationForm } from '@/components/dance/dance-registration-form';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';
import { formatCents } from '@/lib/money';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { publicTokenSchema } from '@/lib/validation/order';
import { findInviteByToken } from '@/server/dance/registration';
import { evaluateDanceWindow, getDanceVisibility, hasFreeSpot } from '@/server/dance/settings';
import { clientIp } from '@/server/request-context';

export const metadata: Metadata = { title: 'Einladung zum Tanzkurs', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Anmeldung über den Einladungslink einer bereits angemeldeten Person.
 *
 * Bewusst OHNE Zugangscode: Darüber kommen auch Partnerinnen und Partner, die nicht in der
 * Q13 sind. Der Token im Link (256 Bit) ist das Zugangsmerkmal; er führt ausschließlich zu
 * dieser Anmeldung, nicht in den Shop.
 */
export default async function DanceInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const visibility = await getDanceVisibility();
  if (!visibility.visible) notFound();

  const { token } = await params;
  const parsed = publicTokenSchema.safeParse(token);
  if (!parsed.success) notFound();

  const ip = await clientIp();
  if (!checkRateLimit(`order-lookup:${ip}`, RATE_LIMITS.orderLookup).allowed) notFound();

  const inviter = await findInviteByToken(parsed.data);
  if (!inviter || inviter.paymentStatus !== 'PAID') notFound();

  const { settings } = visibility;
  const window = evaluateDanceWindow(settings);
  const spotFree = await hasFreeSpot(settings);
  const inviterName = `${inviter.firstName} ${inviter.lastName}`;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
      {visibility.preview ? <DancePreviewBanner /> : null}

      <p className="eyebrow text-muted-foreground">{settings.title}</p>
      <h1 className="mt-2 text-3xl sm:text-4xl">Einladung von {inviterName}</h1>

      {inviter.partnerId ? (
        <Alert variant="warning" className="mt-6">
          <UsersIcon aria-hidden="true" />
          <AlertTitle>{inviter.firstName} hat schon eine Tanzpartnerin bzw. einen Tanzpartner</AlertTitle>
          <AlertDescription>
            <p>Dieser Einladungslink gilt deshalb nicht mehr. Bei Fragen wende dich an die Q-Sprecher.</p>
          </AlertDescription>
        </Alert>
      ) : !window.isOpen || !spotFree ? (
        <Alert variant="warning" className="mt-6">
          <UsersIcon aria-hidden="true" />
          <AlertTitle>{!spotFree ? 'Ausgebucht' : 'Anmeldung geschlossen'}</AlertTitle>
          <AlertDescription>
            <p>Eine Anmeldung ist gerade nicht möglich. Bei Fragen wende dich an die Q-Sprecher.</p>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <p className="text-muted-foreground mt-3 flex items-start gap-2">
            <HeartHandshakeIcon className="text-foreground mt-0.5 size-5 shrink-0" aria-hidden="true" />
            {inviterName} möchte mit dir zum {settings.title}. Melde dich an und bezahle deinen Beitrag von{' '}
            {formatCents(settings.priceCents)} – danach seid ihr automatisch als Paar eingetragen.
          </p>
          <Card className="mt-6">
            <CardContent>
              <DanceRegistrationForm
                priceLabel={formatCents(settings.priceCents)}
                terms={settings.terms}
                disabled={false}
                inviteToken={parsed.data}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
