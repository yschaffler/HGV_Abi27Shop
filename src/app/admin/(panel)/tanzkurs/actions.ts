'use server';

import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/app/admin/(panel)/actions';
import { parseBerlinDateTime } from '@/lib/berlin-time';
import { parseEuroInput } from '@/lib/money';
import { idSchema } from '@/lib/validation/admin';
import { danceSettingsSchema } from '@/lib/validation/dance';
import { checkRateLimit } from '@/lib/rate-limit';
import { recordAudit } from '@/server/audit';
import { authorize } from '@/server/auth/rbac';
import { prisma } from '@/server/db';
import { logUnexpected } from '@/server/logger';
import { assertSameOrigin } from '@/server/request-context';
import { cancelDanceRegistration } from '@/server/dance/admin';
import { sendDanceConfirmation } from '@/server/dance/mail';
import { dissolvePair, pairRegistrations } from '@/server/dance/pairing';
import {
  reconcileDanceRegistration,
  reconcileOpenDanceRegistrations,
  sendMissingDanceConfirmations,
} from '@/server/dance/payment';
import { DANCE_SETTINGS_ID } from '@/server/dance/settings';

/**
 * Admin-Aktionen des Tanzkurses. Jede beginnt mit authorize(['ADMIN']); was Geld,
 * Paare oder Abmeldungen betrifft, landet im Protokoll.
 */

function fail(message: string): ActionState {
  return { status: 'error', message };
}

async function guard(): Promise<{ ok: true; user: { id: string; email: string } } | { ok: false; state: ActionState }> {
  const origin = await assertSameOrigin();
  if (!origin.ok) return { ok: false, state: fail(origin.message) };
  const auth = await authorize(['ADMIN']);
  if (!auth.ok) return { ok: false, state: fail(auth.error) };
  return { ok: true, user: auth.user };
}

function revalidateDance(id?: string): void {
  revalidatePath('/admin/tanzkurs');
  if (id) revalidatePath(`/admin/tanzkurs/${id}`);
  revalidatePath('/tanzkurs');
}

/** Begrenzt Stripe-Abfragen und Mails aus dem Adminbereich. */
const TOOLS_LIMIT = { limit: 30, windowMs: 10 * 60 * 1000 };

export async function updateDanceSettingsAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const check = await guard();
  if (!check.ok) return check.state;

  const parsed = danceSettingsSchema.safeParse({
    published: formData.get('published') === 'on',
    title: formData.get('title'),
    description: formData.get('description') ?? '',
    price: formData.get('price'),
    registrationStartAt: formData.get('registrationStartAt') ?? '',
    registrationEndAt: formData.get('registrationEndAt') ?? '',
    maxParticipants: formData.get('maxParticipants') ?? '',
    terms: formData.get('terms') ?? '',
  });
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Eingabe ungültig.');

  let priceCents: number;
  try {
    priceCents = parseEuroInput(parsed.data.price);
  } catch {
    return fail('Ungültiger Preis. Beispiel: 20,00');
  }
  // Stripe nimmt keine Zahlungen unter 0,50 € an.
  if (priceCents < 50) return fail('Der Preis muss mindestens 0,50 € betragen.');

  const startAt = parseBerlinDateTime(parsed.data.registrationStartAt || undefined);
  const endAt = parseBerlinDateTime(parsed.data.registrationEndAt || undefined);
  if (startAt && endAt && endAt <= startAt) return fail('Der Anmeldeschluss muss nach dem Start liegen.');

  const data = {
    published: parsed.data.published,
    title: parsed.data.title,
    description: parsed.data.description || null,
    priceCents,
    registrationStartAt: startAt,
    registrationEndAt: endAt,
    maxParticipants: parsed.data.maxParticipants === '' ? null : parsed.data.maxParticipants,
    terms: parsed.data.terms || null,
  };

  try {
    await prisma.danceSettings.upsert({
      where: { id: DANCE_SETTINGS_ID },
      update: data,
      create: { id: DANCE_SETTINGS_ID, ...data },
    });
    await recordAudit({
      actor: check.user,
      action: 'DANCE_SETTINGS_UPDATED',
      entityType: 'DanceSettings',
      entityId: String(DANCE_SETTINGS_ID),
      summary: `Tanzkurs-Einstellungen gespeichert (freigeschaltet: ${data.published ? 'ja' : 'nein'}, Preis ${priceCents} ct)`,
    });
  } catch (error) {
    const errorId = logUnexpected('updateDanceSettingsAction', error);
    return fail(`Speichern fehlgeschlagen. (Kennung ${errorId})`);
  }

  revalidateDance();
  return { status: 'ok', message: data.published ? 'Gespeichert. Der Tanzkurs ist freigeschaltet.' : 'Gespeichert. Der Tanzkurs ist nur für Admins sichtbar.' };
}

export async function pairDanceAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const check = await guard();
  if (!check.ok) return check.state;

  const first = idSchema.safeParse(formData.get('firstId'));
  const second = idSchema.safeParse(formData.get('secondId'));
  if (!first.success || !second.success) return fail('Bitte zwei Personen auswählen.');

  try {
    const result = await pairRegistrations({
      firstId: first.data,
      secondId: second.data,
      actor: check.user,
      source: 'admin',
      notify: formData.get('notify') === 'on',
    });
    if (!result.ok) return fail(result.message);
  } catch (error) {
    const errorId = logUnexpected('pairDanceAction', error);
    return fail(`Das hat nicht geklappt. (Kennung ${errorId})`);
  }

  revalidateDance(first.data);
  revalidatePath(`/admin/tanzkurs/${second.data}`);
  return { status: 'ok', message: 'Paar eingetragen.' };
}

export async function unpairDanceAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const check = await guard();
  if (!check.ok) return check.state;

  const id = idSchema.safeParse(formData.get('registrationId'));
  if (!id.success) return fail('Anmeldung nicht gefunden.');

  try {
    const result = await dissolvePair(id.data, check.user);
    if (!result.ok) return fail(result.message);
  } catch (error) {
    const errorId = logUnexpected('unpairDanceAction', error);
    return fail(`Das hat nicht geklappt. (Kennung ${errorId})`);
  }

  revalidateDance(id.data);
  return { status: 'ok', message: 'Paar aufgelöst. Beide stehen wieder in der Liste ohne Partner.' };
}

export async function cancelDanceAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const check = await guard();
  if (!check.ok) return check.state;

  const id = idSchema.safeParse(formData.get('registrationId'));
  if (!id.success) return fail('Anmeldung nicht gefunden.');
  if (formData.get('confirm') !== 'on') return fail('Bitte die Abmeldung bestätigen.');

  try {
    const result = await cancelDanceRegistration(id.data, check.user);
    if (!result.ok) return fail(result.message);
  } catch (error) {
    const errorId = logUnexpected('cancelDanceAction', error);
    return fail(`Das hat nicht geklappt. (Kennung ${errorId})`);
  }

  revalidateDance(id.data);
  return { status: 'ok', message: 'Abgemeldet. Eine Erstattung, falls gewollt, bitte im Stripe-Dashboard auslösen.' };
}

export async function reconcileDanceAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const check = await guard();
  if (!check.ok) return check.state;

  const id = idSchema.safeParse(formData.get('registrationId'));
  if (!id.success) return fail('Anmeldung nicht gefunden.');
  if (!checkRateLimit(`admin-dance-tools:${check.user.id}`, TOOLS_LIMIT).allowed) {
    return fail('Zu viele Versuche. Bitte ein paar Minuten warten.');
  }

  try {
    const result = await reconcileDanceRegistration(id.data);
    revalidateDance(id.data);
    switch (result.status) {
      case 'paid_now':
        await recordAudit({
          actor: check.user,
          action: 'DANCE_PAYMENT_RECONCILED',
          entityType: 'DanceRegistration',
          entityId: id.data,
          summary: 'Zahlung bei Stripe bestätigt, nachgebucht',
        });
        return {
          status: 'ok',
          message: result.mailSent
            ? 'Stripe bestätigt die Zahlung. Die Anmeldung ist jetzt bezahlt und die Bestätigung ist raus.'
            : 'Stripe bestätigt die Zahlung, die Anmeldung ist jetzt bezahlt. Die Bestätigung ging aber nicht raus – bitte erneut senden.',
        };
      case 'already_paid':
        return { status: 'ok', message: 'Die Anmeldung ist bereits als bezahlt verbucht.' };
      case 'not_paid':
        return fail(`Laut Stripe ist noch nicht bezahlt. ${result.detail}`);
      case 'no_session':
        return fail('Zu dieser Anmeldung gibt es keine Stripe-Zahlung.');
      case 'mismatch':
        return fail(`Stripe meldet eine Zahlung, die nicht passt – bitte im Stripe-Dashboard prüfen. (${result.detail})`);
      case 'stripe_error':
        return fail('Stripe ist gerade nicht erreichbar oder nicht konfiguriert.');
      case 'not_found':
        return fail('Anmeldung nicht gefunden.');
    }
  } catch (error) {
    const errorId = logUnexpected('reconcileDanceAction', error);
    return fail(`Abgleich fehlgeschlagen. (Kennung ${errorId})`);
  }
}

export async function resendDanceConfirmationAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const check = await guard();
  if (!check.ok) return check.state;

  const id = idSchema.safeParse(formData.get('registrationId'));
  if (!id.success) return fail('Anmeldung nicht gefunden.');
  if (!checkRateLimit(`admin-dance-tools:${check.user.id}`, TOOLS_LIMIT).allowed) {
    return fail('Zu viele Versuche. Bitte ein paar Minuten warten.');
  }

  try {
    const result = await sendDanceConfirmation(id.data, { resend: true });
    if (result !== 'sent') {
      return fail(
        result === 'not_paid'
          ? 'Die Anmeldung ist nicht bezahlt – eine Bestätigung würde etwas Falsches behaupten.'
          : result === 'rate_limited'
            ? 'Gerade wurden schon mehrere Mails verschickt. Bitte später erneut versuchen.'
            : 'Der Mailversand ist fehlgeschlagen. Details stehen im Server-Log.',
      );
    }
    await recordAudit({
      actor: check.user,
      action: 'DANCE_CONFIRMATION_SENT',
      entityType: 'DanceRegistration',
      entityId: id.data,
      summary: 'Tanzkurs-Bestätigung manuell versendet',
    });
  } catch (error) {
    const errorId = logUnexpected('resendDanceConfirmationAction', error);
    return fail(`Versand fehlgeschlagen. (Kennung ${errorId})`);
  }

  revalidateDance(id.data);
  return { status: 'ok', message: 'Bestätigung versendet.' };
}

export async function catchUpDanceAction(_previous: ActionState): Promise<ActionState> {
  const check = await guard();
  if (!check.ok) return check.state;

  if (!checkRateLimit(`admin-dance-catchup:${check.user.id}`, { limit: 5, windowMs: 10 * 60 * 1000 }).allowed) {
    return fail('Gerade erst ausgeführt. Bitte ein paar Minuten warten.');
  }

  try {
    const payments = await reconcileOpenDanceRegistrations();
    const mails = await sendMissingDanceConfirmations();
    const summary =
      `${payments.checked} offene Anmeldung(en) mit Stripe abgeglichen, ${payments.paidNow} davon jetzt bezahlt` +
      (payments.errors > 0 ? `, ${payments.errors} nicht abgleichbar` : '') +
      `. ${mails.sent} Bestätigung(en) nachgesendet` +
      (mails.failed > 0 ? `, ${mails.failed} fehlgeschlagen` : '') +
      '.';

    await recordAudit({
      actor: check.user,
      action: 'DANCE_PAYMENT_RECONCILED',
      entityType: 'DanceRegistration',
      entityId: null,
      summary,
    });

    revalidateDance();
    return { status: 'ok', message: summary };
  } catch (error) {
    const errorId = logUnexpected('catchUpDanceAction', error);
    return fail(`Nachholen fehlgeschlagen. (Kennung ${errorId})`);
  }
}
