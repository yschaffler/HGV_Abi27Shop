import Link from 'next/link';
import type { Metadata } from 'next';
import { DistributionStatusBadge, PaymentStatusBadge } from '@/components/shop/order-status-badge';
import { formatCents } from '@/lib/money';
import {
  FULFILLMENT_STATUSES,
  ORDER_DISTRIBUTION_STATUSES,
  PAYMENT_STATUSES,
  orderFilterSchema,
} from '@/lib/validation/admin';
import { CatchUpPaymentsButton } from '@/components/admin/payment-tools';
import { listOrderedSizes, listOrders } from '@/server/admin/orders';
import { prisma } from '@/server/db';

export const metadata: Metadata = { title: 'Bestellungen', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const PAYMENT_LABEL: Record<string, string> = {
  PENDING: 'Zahlung ausstehend',
  PAID: 'Bezahlt',
  FAILED: 'Fehlgeschlagen',
  REFUNDED: 'Erstattet',
  CANCELLED: 'Storniert',
};

const FULFILLMENT_LABEL: Record<string, string> = {
  NEW: 'Neu',
  ORDERED: 'Beim Hersteller bestellt',
  ARRIVED: 'Ware eingetroffen',
};

const DISTRIBUTION_LABEL: Record<string, string> = {
  NOT_DISTRIBUTED: 'Nicht ausgegeben',
  PARTIALLY_DISTRIBUTED: 'Teilweise ausgegeben',
  FULLY_DISTRIBUTED: 'Vollständig ausgegeben',
};

const DATE_FORMAT = new Intl.DateTimeFormat('de-DE', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Europe/Berlin',
});

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;

  // Unbekannte oder manipulierte Filterwerte fallen auf die Standardwerte zurück,
  // statt eine Fehlerseite zu erzeugen.
  const filter = orderFilterSchema.parse(query);

  const [{ orders, total, page, pageCount }, openPayments, missingMails, products, sizes] = await Promise.all([
    listOrders(filter),
    prisma.order.count({
      where: { paymentStatus: { in: ['PENDING', 'FAILED'] }, stripeCheckoutSessionId: { not: null } },
    }),
    prisma.order.count({ where: { paymentStatus: 'PAID', confirmationEmailSentAt: null } }),
    prisma.product.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true } }),
    listOrderedSizes(),
  ]);

  function pageHref(targetPage: number): string {
    const params = new URLSearchParams();
    if (filter.suche) params.set('suche', filter.suche);
    if (filter.zahlung) params.set('zahlung', filter.zahlung);
    if (filter.sammelbestellung) params.set('sammelbestellung', filter.sammelbestellung);
    if (filter.ausgabe) params.set('ausgabe', filter.ausgabe);
    if (filter.produkt) params.set('produkt', filter.produkt);
    if (filter.groesse) params.set('groesse', filter.groesse);
    params.set('seite', String(targetPage));
    return `/admin/orders?${params.toString()}`;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Bestellungen</h1>
        <p className="text-muted-foreground text-sm">{total} Treffer</p>
      </div>

      {/*
        Notfallknopf für ausgebliebene Stripe-Meldungen. Steht immer da, damit man ihn im
        Ernstfall nicht suchen muss; hervorgehoben wird er nur, wenn es etwas nachzuholen gibt.
      */}
      <section className={`surface-card rounded-xl p-4 ${missingMails > 0 ? 'border-l-4' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl text-sm">
            <h2 className="text-base">Zahlungen und Bestätigungsmails nachholen</h2>
            <p className="text-muted-foreground mt-1">
              {openPayments} offene Bestellung(en) mit Stripe-Zahlung · {missingMails} bezahlte
              Bestellung(en) ohne Bestätigungsmail. Der Abgleich fragt Stripe direkt, bucht nur
              bestätigte Zahlungen mit passendem Betrag und schickt fehlende Mails nach.
            </p>
          </div>
          <CatchUpPaymentsButton />
        </div>
      </section>

      {/* Filter als GET-Formular: funktioniert ohne JavaScript und ist teil- und lesbar in der URL. */}
      <form method="get" className="surface-card grid gap-3 rounded-xl p-4 sm:grid-cols-2 lg:grid-cols-7">
        <div className="sm:col-span-2">
          <label htmlFor="suche" className="field-label">Name, Bestellnummer oder E-Mail</label>
          <input id="suche" name="suche" defaultValue={filter.suche ?? ''} maxLength={80} className="field-input" />
        </div>

        <div>
          <label htmlFor="produkt" className="field-label">Produkt</label>
          <select id="produkt" name="produkt" defaultValue={filter.produkt ?? ''} className="field-input">
            <option value="">Alle</option>
            {products.map((product) => (
              <option key={product.id} value={product.id}>{product.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="groesse" className="field-label">Größe</label>
          <select id="groesse" name="groesse" defaultValue={filter.groesse ?? ''} className="field-input">
            <option value="">Alle</option>
            {sizes.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="zahlung" className="field-label">Zahlung</label>
          <select id="zahlung" name="zahlung" defaultValue={filter.zahlung ?? ''} className="field-input">
            <option value="">Alle</option>
            {PAYMENT_STATUSES.map((status) => (
              <option key={status} value={status}>{PAYMENT_LABEL[status]}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="sammelbestellung" className="field-label">Sammelbestellung</label>
          <select id="sammelbestellung" name="sammelbestellung" defaultValue={filter.sammelbestellung ?? ''} className="field-input">
            <option value="">Alle</option>
            {FULFILLMENT_STATUSES.map((status) => (
              <option key={status} value={status}>{FULFILLMENT_LABEL[status]}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="ausgabe" className="field-label">Ausgabe</label>
          <select id="ausgabe" name="ausgabe" defaultValue={filter.ausgabe ?? ''} className="field-input">
            <option value="">Alle</option>
            {ORDER_DISTRIBUTION_STATUSES.map((status) => (
              <option key={status} value={status}>{DISTRIBUTION_LABEL[status]}</option>
            ))}
          </select>
        </div>

        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-7">
          <button type="submit" className="btn-primary">Filtern</button>
          <Link href="/admin/orders" className="btn-secondary">Zurücksetzen</Link>
        </div>
      </form>

      {orders.length === 0 ? (
        <p className="text-muted-foreground surface-card rounded-xl px-4 py-10 text-center">Keine Bestellungen gefunden.</p>
      ) : (
        <div className="surface-card overflow-x-auto rounded-xl">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="border-border text-muted-foreground border-b text-left">
              <tr>
                <th className="px-4 py-3 font-medium">Bestellung</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Artikel</th>
                <th className="px-4 py-3 text-right font-medium">Betrag</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Bestellt</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id} className="border-border border-b last:border-0">
                  <td className="px-4 py-3">
                    <Link href={`/admin/orders/${order.id}`} className="font-mono font-medium text-primary underline-offset-2 hover:underline">
                      {order.orderNumber}
                    </Link>
                  </td>
                  <td className="text-foreground px-4 py-3">{order.lastName}, {order.firstName}</td>
                  <td className="px-4 py-3 tabular-nums">{order._count.items}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatCents(order.totalCents)}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      <PaymentStatusBadge status={order.paymentStatus} />
                      {order.paymentStatus === 'PAID' ? <DistributionStatusBadge status={order.distributionStatus} /> : null}
                    </div>
                  </td>
                  <td className="text-muted-foreground px-4 py-3 whitespace-nowrap">{DATE_FORMAT.format(order.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 ? (
        <div className="flex items-center justify-between gap-3">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="btn-secondary">Zurück</Link>
          ) : (
            <span />
          )}
          <p className="text-muted-foreground text-sm">Seite {page} von {pageCount}</p>
          {page < pageCount ? (
            <Link href={pageHref(page + 1)} className="btn-secondary">Weiter</Link>
          ) : (
            <span />
          )}
        </div>
      ) : null}
    </div>
  );
}
