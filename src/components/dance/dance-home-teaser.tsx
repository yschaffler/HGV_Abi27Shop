import Link from 'next/link';
import { ArrowRightIcon, MusicIcon } from 'lucide-react';
import { formatCents } from '@/lib/money';
import { evaluateDanceWindow, getDanceVisibility } from '@/server/dance/settings';
import { formatBerlinDateTime } from '@/server/shop/order-window';

/**
 * Schlichter Hinweis auf den Tanzkurs für die Startseite. Erscheint nur, wenn der Tanzkurs
 * freigeschaltet ist – vorher nur für angemeldete Admins, mit Vorschau-Vermerk.
 */
export async function DanceHomeTeaser() {
  const { visible, preview, settings } = await getDanceVisibility();
  if (!visible) return null;

  const window = evaluateDanceWindow(settings);
  const detail = window.isOpen
    ? settings.registrationEndAt
      ? `Anmeldung bis ${formatBerlinDateTime(settings.registrationEndAt)}`
      : 'Anmeldung offen'
    : window.state === 'NOT_STARTED' && window.startAt
      ? `Anmeldung ab ${formatBerlinDateTime(window.startAt)}`
      : 'Anmeldung geschlossen';

  return (
    <section className="border-border border-b">
      <Link
        href="/tanzkurs"
        className="group hover:bg-muted/40 mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 transition-colors"
      >
        <span className="flex min-w-0 items-center gap-3">
          <MusicIcon className="text-primary size-5 shrink-0" aria-hidden="true" />
          <span className="text-sm">
            <span className="text-foreground font-semibold">{settings.title}</span>
            <span className="text-muted-foreground">
              {' '}
              · {formatCents(settings.priceCents)} pro Person · {detail}
            </span>
            {preview ? <span className="text-muted-foreground"> · Vorschau, nur für Admins sichtbar</span> : null}
          </span>
        </span>
        <span className="text-primary inline-flex items-center gap-1 text-sm font-medium">
          {window.isOpen ? 'Zur Anmeldung' : 'Mehr erfahren'}
          <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </Link>
    </section>
  );
}
