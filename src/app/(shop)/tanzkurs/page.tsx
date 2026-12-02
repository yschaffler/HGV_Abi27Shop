import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { CalendarClockIcon, HeartHandshakeIcon, LinkIcon, UserRoundCheckIcon, UsersIcon } from 'lucide-react';
import { DanceLinkRequestForm } from '@/components/dance/dance-link-request-form';
import { DancePreviewBanner } from '@/components/dance/dance-preview-banner';
import { DanceRegistrationForm } from '@/components/dance/dance-registration-form';
import { Markdown } from '@/components/markdown';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatCents } from '@/lib/money';
import { countTakenSpots, evaluateDanceWindow, getDanceVisibility } from '@/server/dance/settings';
import { readAccessState } from '@/server/shop/access';
import { formatBerlinDateTime } from '@/server/shop/order-window';

export const metadata: Metadata = { title: 'Tanzkurs', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const STEPS = [
  {
    icon: UserRoundCheckIcon,
    title: 'Anmelden und bezahlen',
    text: 'Jede Person meldet sich selbst an und bezahlt ihren eigenen Beitrag online.',
  },
  {
    icon: LinkIcon,
    title: 'Partnercode weitergeben',
    text: 'Nach der Zahlung bekommst du einen Code und einen Einladungslink für deine Tanzpartnerin oder deinen Tanzpartner.',
  },
  {
    icon: HeartHandshakeIcon,
    title: 'Paar steht',
    text: 'Meldet sich die andere Person damit an, seid ihr automatisch als Paar eingetragen. Ist sie schon angemeldet, tragt ihr den Code einfach später auf eurer Anmeldeseite ein.',
  },
  {
    icon: UsersIcon,
    title: 'Noch niemanden?',
    text: 'Melde dich trotzdem an. Auf deiner Anmeldeseite siehst du, wer auch noch frei ist – und wer am Ende übrig bleibt, wird von uns zugeordnet.',
  },
];

/**
 * Anmeldeseite des Tanzkurses.
 *
 * Wie der Shop hinter dem Zugangscode. Die Ausnahme ist der Einladungslink
 * (/tanzkurs/einladung/<token>): Darüber kommen auch Partnerinnen und Partner von
 * außerhalb der Q13 zur Anmeldung.
 */
export default async function DanceCoursePage() {
  const visibility = await getDanceVisibility();
  if (!visibility.visible) notFound();

  const access = await readAccessState();
  if (access.required && !access.unlocked) redirect('/zugang?weiter=/tanzkurs');

  const { settings } = visibility;
  const window = evaluateDanceWindow(settings);
  const taken = settings.maxParticipants !== null ? await countTakenSpots() : 0;
  const spotsLeft = settings.maxParticipants !== null ? Math.max(0, settings.maxParticipants - taken) : null;
  const full = spotsLeft === 0;
  const priceLabel = formatCents(settings.priceCents);

  return (
    <div>
      {/* Auf hellem Grund statt im dunklen Kopfbereich – dort wäre der Hinweis unlesbar. */}
      {visibility.preview ? (
        <div className="mx-auto max-w-5xl px-4 pt-6">
          <DancePreviewBanner />
        </div>
      ) : null}
      <section className="bg-night">
        <div className="mx-auto max-w-5xl px-4 py-14 sm:py-20">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="ink-dark">Anmeldung</Badge>
            <span className="eyebrow text-creme-300/50">Q13 · HGV</span>
          </div>
          <h1 className="font-display text-creme-200 mt-5 text-5xl leading-[0.95] tracking-[0.03em] sm:text-7xl">
            {settings.title}
          </h1>
          <p className="mt-6 flex flex-wrap items-baseline gap-2">
            <span className="font-display text-creme-200 text-4xl leading-none">{priceLabel}</span>
            <span className="text-creme-300/60 text-sm">pro Person</span>
          </p>
          <div className="text-creme-300/70 mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            {settings.registrationEndAt ? (
              <span className="inline-flex items-center gap-1.5">
                <CalendarClockIcon className="size-4" aria-hidden="true" />
                Anmeldeschluss {formatBerlinDateTime(settings.registrationEndAt)}
              </span>
            ) : null}
            {spotsLeft !== null ? (
              <span className="inline-flex items-center gap-1.5">
                <UsersIcon className="size-4" aria-hidden="true" />
                {full ? 'Ausgebucht' : `Noch ${spotsLeft} ${spotsLeft === 1 ? 'Platz' : 'Plätze'} frei`}
              </span>
            ) : null}
          </div>
          {/* Auf dem Handy steht das Formular weit unten – der Knopf springt direkt hin. */}
          {window.isOpen && !full ? (
            <div className="mt-8">
              <Button asChild variant="ink" size="xl">
                <a href="#anmelden">Jetzt anmelden</a>
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      <div className="mx-auto grid max-w-5xl gap-10 px-4 py-12 sm:py-16 lg:grid-cols-[1fr_24rem]">
        <div className="min-w-0">
          {settings.description ? <Markdown>{settings.description}</Markdown> : null}

          <h2 className="mt-10 text-2xl">So läuft es ab</h2>
          <ol className="mt-5 grid gap-5 sm:grid-cols-2">
            {STEPS.map((step, index) => (
              <li key={step.title} className="border-border border-t pt-4">
                <p className="text-muted-foreground flex items-center gap-2 text-xs font-semibold tracking-[0.18em] uppercase">
                  <step.icon className="text-foreground size-4" aria-hidden="true" />
                  Schritt {index + 1}
                </p>
                <h3 className="mt-2 text-base">{step.title}</h3>
                <p className="text-muted-foreground mt-1 text-sm">{step.text}</p>
              </li>
            ))}
          </ol>
        </div>

        <aside id="anmelden" className="h-fit scroll-mt-20 space-y-5 lg:sticky lg:top-20">
          <Card>
            <CardContent>
              <h2 className="text-xl">Jetzt anmelden</h2>
              <div className="mt-4">
                {!window.isOpen ? (
                  <Alert variant="warning">
                    <CalendarClockIcon aria-hidden="true" />
                    <AlertTitle>{window.state === 'NOT_STARTED' ? 'Noch nicht geöffnet' : 'Anmeldung geschlossen'}</AlertTitle>
                    <AlertDescription>
                      <p>
                        {window.state === 'NOT_STARTED' && window.startAt
                          ? `Die Anmeldung startet am ${formatBerlinDateTime(window.startAt)}.`
                          : 'Die Anmeldung ist beendet. Bei Fragen wende dich an die Q-Sprecher.'}
                      </p>
                    </AlertDescription>
                  </Alert>
                ) : full ? (
                  <Alert variant="warning">
                    <UsersIcon aria-hidden="true" />
                    <AlertTitle>Ausgebucht</AlertTitle>
                    <AlertDescription>
                      <p>Alle Plätze sind vergeben. Bei Fragen wende dich an die Q-Sprecher.</p>
                    </AlertDescription>
                  </Alert>
                ) : (
                  <DanceRegistrationForm priceLabel={priceLabel} terms={settings.terms} disabled={false} />
                )}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <h2 className="text-lg">Schon angemeldet?</h2>
              <p className="text-muted-foreground mt-1 mb-4 text-sm">
                Partnercode nachtragen, sehen, wer noch frei ist, oder eine offene Zahlung abschließen:
                Wir schicken dir den Link zu deiner Anmeldung.
              </p>
              <DanceLinkRequestForm />
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
