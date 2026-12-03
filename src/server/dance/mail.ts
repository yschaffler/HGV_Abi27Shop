import 'server-only';
import { prisma } from '../db';
import { appUrl } from '../env';
import { logger } from '../logger';
import { getSettings } from '../settings';
import { MAIL_COLORS as C } from '../mail/branding';
import { sendMail } from '../mail/mailer';
import type { ConfirmationResult } from '../mail/order-confirmation';
import { getDanceSettings } from './settings';
import { escapeHtml } from '@/lib/escape-html';
import { formatCents } from '@/lib/money';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

/**
 * Mails zum Tanzkurs: die Anmeldebestätigung nach der Zahlung und die Nachricht, dass ein
 * Paar zustande gekommen ist.
 *
 * Wie bei der Bestellbestätigung geht die Bestätigung nur an bezahlte Anmeldungen, und
 * nur ein ausdrückliches `resend` aus dem Adminbereich schickt sie ein zweites Mal.
 */

type MailBlock = { heading: string; html: string; text: string };

function layout(params: { brand: string; title: string; blocks: MailBlock[]; buttonLabel: string; buttonUrl: string }): string {
  const blocks = params.blocks
    .map(
      (block) => `
      ${block.heading ? `<h2 style="font-size:16px;margin:24px 0 8px">${escapeHtml(block.heading)}</h2>` : ''}
      ${block.html}`,
    )
    .join('');

  return `<!doctype html>
<html lang="de">
  <body style="margin:0;padding:24px;background:${C.page};font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:${C.text}">
    <div style="max-width:560px;margin:0 auto;background:${C.card};border-radius:12px;overflow:hidden;border:1px solid ${C.line}">
      <div style="background:${C.navy};padding:20px 28px;border-bottom:1px solid ${C.navyLine}">
        <p style="margin:0;color:${C.creme};font-size:13px;letter-spacing:0.18em;text-transform:uppercase">
          ${escapeHtml(params.brand)}
        </p>
      </div>
      <div style="padding:28px">
        <h1 style="margin:0 0 20px;font-size:20px;color:${C.text}">${escapeHtml(params.title)}</h1>
        ${blocks}
        <p style="margin:24px 0 8px">
          <a href="${escapeHtml(params.buttonUrl)}" style="display:inline-block;background:${C.navy};color:${C.creme};padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">
            ${escapeHtml(params.buttonLabel)}
          </a>
        </p>
        <p style="color:${C.textMuted};font-size:13px">
          Diesen Link bitte nicht weitergeben – wer ihn hat, sieht deine Anmeldung.
        </p>
      </div>
    </div>
  </body>
</html>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 12px">${escapeHtml(text)}</p>`;
}

async function loadForMail(registrationId: string) {
  return prisma.danceRegistration.findUnique({
    where: { id: registrationId },
    include: {
      partner: { select: { firstName: true, lastName: true } },
      requestedPartner: { select: { firstName: true, lastName: true } },
    },
  });
}

/** Partnerteil der Bestätigung: entweder das Paar oder Code und Einladungslink. */
function partnerBlock(registration: NonNullable<Awaited<ReturnType<typeof loadForMail>>>): MailBlock {
  if (registration.partner) {
    const name = `${registration.partner.firstName} ${registration.partner.lastName}`;
    return {
      heading: 'Deine Tanzpartnerin / dein Tanzpartner',
      html: paragraph(`Ihr seid als Paar eingetragen: ${name}.`),
      text: `Ihr seid als Paar eingetragen: ${name}.`,
    };
  }

  const inviteUrl = appUrl(`/tanzkurs/einladung/${registration.inviteToken}`);
  const lines = [
    `Dein Partnercode: ${registration.partnerCode}`,
    'Gib deiner Tanzpartnerin oder deinem Tanzpartner diesen Code oder den folgenden Einladungslink. ' +
      'Sobald sie oder er sich damit anmeldet und bezahlt, seid ihr als Paar eingetragen.',
    inviteUrl,
    'Hat sich deine Tanzpartnerin oder dein Tanzpartner schon angemeldet? Dann kannst du ihren bzw. seinen Code ' +
      'jederzeit auf deiner Anmeldeseite eintragen.',
    'Du hast noch niemanden? Dann schau auf deiner Anmeldeseite, wer auch noch eine Tanzpartnerin oder ' +
      'einen Tanzpartner sucht, und connecte dich mit ihnen.',
  ];
  const requested = registration.requestedPartner
    ? `Hinweis: ${registration.requestedPartner.firstName} ${registration.requestedPartner.lastName} hatte zum Zeitpunkt deiner Zahlung schon eine andere Tanzpartnerin bzw. einen anderen Tanzpartner. Auf deiner Anmeldeseite siehst du, wer noch jemanden sucht.`
    : null;

  return {
    heading: 'Tanzpartnerin / Tanzpartner',
    html:
      (requested ? paragraph(requested) : '') +
      `<p style="margin:0 0 12px">Dein Partnercode: <strong style="font-size:18px;letter-spacing:0.12em">${escapeHtml(registration.partnerCode)}</strong></p>` +
      paragraph(lines[1] as string) +
      `<p style="margin:0 0 12px;word-break:break-all"><a href="${escapeHtml(inviteUrl)}" style="color:${C.navy}">${escapeHtml(inviteUrl)}</a></p>` +
      paragraph(lines[3] as string) +
      paragraph(lines[4] as string),
    text: [...(requested ? [requested, ''] : []), ...lines].join('\n'),
  };
}

export async function sendDanceConfirmation(
  registrationId: string,
  options: { resend?: boolean } = {},
): Promise<ConfirmationResult> {
  const registration = await loadForMail(registrationId);
  if (!registration) return 'not_found';
  if (registration.paymentStatus !== 'PAID') return 'not_paid';
  if (registration.confirmationEmailSentAt && !options.resend) return 'already_sent';

  if (!checkRateLimit(`email:dance:${registration.id}`, RATE_LIMITS.email).allowed) {
    logger.warn('Tanzkurs-Bestätigung wegen Rate Limit nicht versendet', { registrationNumber: registration.registrationNumber });
    return 'rate_limited';
  }

  const [shop, dance] = await Promise.all([getSettings(), getDanceSettings()]);
  const pageUrl = appUrl(`/tanzkurs/anmeldung/${registration.publicToken}`);
  const partner = partnerBlock(registration);

  const intro = `Hallo ${registration.firstName} ${registration.lastName},`;
  const confirmed = `deine Anmeldung zum ${dance.title} ist bestätigt. Wir haben deine Zahlung über ${formatCents(registration.amountCents)} erhalten.`;

  const html = layout({
    brand: shop.shopName,
    title: 'Anmeldung bestätigt',
    buttonLabel: 'Anmeldung ansehen',
    buttonUrl: pageUrl,
    blocks: [
      {
        heading: '',
        html:
          paragraph(intro) +
          paragraph(confirmed) +
          `<p style="margin:0 0 12px;color:${C.textMuted}">Anmeldenummer: <strong style="color:${C.text}">${escapeHtml(registration.registrationNumber)}</strong></p>`,
        text: '',
      },
      partner,
    ],
  });

  const text = [
    intro,
    '',
    confirmed,
    `Anmeldenummer: ${registration.registrationNumber}`,
    '',
    partner.text,
    '',
    'Deine Anmeldung kannst du jederzeit hier ansehen:',
    pageUrl,
    '',
    'Diesen Link bitte nicht weitergeben – wer ihn hat, sieht deine Anmeldung.',
    '',
    shop.shopName,
  ].join('\n');

  const result = await sendMail({
    to: registration.email,
    subject: `Anmeldung ${dance.title} bestätigt – ${registration.registrationNumber}`,
    text,
    html,
  });

  if (!result.ok) {
    logger.error('Tanzkurs-Bestätigung konnte nicht versendet werden', {
      registrationNumber: registration.registrationNumber,
      reason: result.error,
    });
    return 'failed';
  }

  await prisma.danceRegistration.update({
    where: { id: registration.id },
    data: { confirmationEmailSentAt: new Date() },
  });

  logger.info('Tanzkurs-Bestätigung versendet', {
    registrationNumber: registration.registrationNumber,
    resend: Boolean(options.resend),
  });
  return 'sent';
}

/** Kurze Nachricht an eine Person, sobald sie einer Partnerin oder einem Partner zugeordnet ist. */
export async function sendDancePairedNotice(registrationId: string): Promise<void> {
  const registration = await loadForMail(registrationId);
  if (!registration?.partner || registration.paymentStatus !== 'PAID') return;

  if (!checkRateLimit(`email:dance:${registration.id}`, RATE_LIMITS.email).allowed) return;

  const [shop, dance] = await Promise.all([getSettings(), getDanceSettings()]);
  const pageUrl = appUrl(`/tanzkurs/anmeldung/${registration.publicToken}`);
  const name = `${registration.partner.firstName} ${registration.partner.lastName}`;
  const intro = `Hallo ${registration.firstName} ${registration.lastName},`;
  const body = `für den ${dance.title} bist du jetzt als Paar mit ${name} eingetragen.`;

  const result = await sendMail({
    to: registration.email,
    subject: `${dance.title}: Ihr seid als Paar eingetragen`,
    text: [intro, '', body, '', 'Deine Anmeldung:', pageUrl, '', shop.shopName].join('\n'),
    html: layout({
      brand: shop.shopName,
      title: 'Ihr seid ein Paar',
      buttonLabel: 'Anmeldung ansehen',
      buttonUrl: pageUrl,
      blocks: [{ heading: '', html: paragraph(intro) + paragraph(body), text: '' }],
    }),
  });

  if (!result.ok) {
    logger.error('Tanzkurs-Paarmitteilung konnte nicht versendet werden', {
      registrationNumber: registration.registrationNumber,
      reason: result.error,
    });
  }
}

/**
 * Schickt einer Anmeldung ihren persönlichen Link – wenn die Adresse bei einer neuen
 * Anmeldung erneut eingegeben wurde (`duplicate`) oder jemand den Link angefordert hat
 * (`requested`). Die Mail geht nur an die hinterlegte Adresse.
 */
export async function sendDanceLinkReminder(
  registrationId: string,
  reason: 'duplicate' | 'requested' = 'duplicate',
): Promise<void> {
  const registration = await prisma.danceRegistration.findUnique({ where: { id: registrationId } });
  if (!registration) return;
  if (!checkRateLimit(`email:dance:${registration.id}`, RATE_LIMITS.email).allowed) return;

  const [shop, dance] = await Promise.all([getSettings(), getDanceSettings()]);
  const pageUrl = appUrl(`/tanzkurs/anmeldung/${registration.publicToken}`);
  const intro = `Hallo ${registration.firstName} ${registration.lastName},`;
  const body =
    reason === 'duplicate'
      ? `mit dieser E-Mail-Adresse gibt es schon eine Anmeldung zum ${dance.title}. ` +
        'Über den folgenden Link kommst du zu ihr – dort kannst du auch eine offene Zahlung abschließen.'
      : `hier ist der Link zu deiner Anmeldung zum ${dance.title}. Dort kannst du den Partnercode deiner ` +
        'Tanzpartnerin bzw. deines Tanzpartners eintragen, deinen eigenen Code sehen und eine offene Zahlung abschließen.';

  const result = await sendMail({
    to: registration.email,
    subject: `${dance.title}: Link zu deiner Anmeldung`,
    text: [intro, '', body, '', pageUrl, '', shop.shopName].join('\n'),
    html: layout({
      brand: shop.shopName,
      title: 'Deine Anmeldung',
      buttonLabel: 'Zur Anmeldung',
      buttonUrl: pageUrl,
      blocks: [{ heading: '', html: paragraph(intro) + paragraph(body), text: '' }],
    }),
  });

  if (!result.ok) {
    logger.error('Tanzkurs-Link konnte nicht versendet werden', { registrationNumber: registration.registrationNumber });
  }
}
