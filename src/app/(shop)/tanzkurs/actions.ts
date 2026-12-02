'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { danceRegistrationSchema, partnerCodeSchema } from '@/lib/validation/dance';
import { emailSchema, publicTokenSchema } from '@/lib/validation/order';
import { logUnexpected } from '@/server/logger';
import { assertSameOrigin, clientIp } from '@/server/request-context';
import { readAccessState } from '@/server/shop/access';
import { isStripeConfigured } from '@/server/stripe/client';
import { sendDanceLinkReminder } from '@/server/dance/mail';
import { pairByPartnerCode } from '@/server/dance/pairing';
import { setPartnerListVisibility } from '@/server/dance/partner-list';
import { createDanceCheckoutSession, resumeDanceCheckout } from '@/server/dance/payment';
import {
  createDanceRegistration,
  findActiveRegistrationByEmail,
  findInviteByToken,
  findRegistrationByPublicToken,
} from '@/server/dance/registration';
import { evaluateDanceWindow, getDanceVisibility } from '@/server/dance/settings';

/**
 * Server Actions des Tanzkurses.
 *
 * Jede Action prüft zuerst, ob der Tanzkurs überhaupt sichtbar ist – solange er nicht
 * freigeschaltet ist, nur für angemeldete Admins. Danach dieselbe Reihenfolge wie im Shop:
 * Origin -> Rate Limit -> Zod -> Fachlogik.
 */

export type DanceFormState = {
  status: 'idle' | 'error' | 'info';
  message?: string;
  fieldErrors?: Partial<Record<'firstName' | 'lastName' | 'email' | 'partnerCode' | 'acceptedTerms', string>>;
};

const NOT_AVAILABLE = 'Die Anmeldung ist derzeit nicht verfügbar.';

export async function registerDanceAction(_previous: DanceFormState, formData: FormData): Promise<DanceFormState> {
  const origin = await assertSameOrigin();
  if (!origin.ok) return { status: 'error', message: origin.message };

  const visibility = await getDanceVisibility();
  if (!visibility.visible) return { status: 'error', message: NOT_AVAILABLE };

  const ip = await clientIp();
  const limit = checkRateLimit(`dance-register:${ip}`, RATE_LIMITS.danceRegistration);
  if (!limit.allowed) {
    return {
      status: 'error',
      message: `Zu viele Versuche. Bitte in ${Math.ceil(limit.retryAfterSeconds / 60)} Minuten erneut versuchen.`,
    };
  }

  // Wer über einen Einladungslink kommt, braucht keinen Zugangscode – das ist der Weg für
  // Partnerinnen und Partner von außerhalb. Alle anderen müssen freigeschaltet sein, genau
  // wie im Shop.
  const inviteTokenRaw = String(formData.get('inviteToken') ?? '');
  const inviteToken = inviteTokenRaw ? publicTokenSchema.safeParse(inviteTokenRaw) : null;
  if (inviteToken && !inviteToken.success) return { status: 'error', message: 'Der Einladungslink ist ungültig.' };

  if (!inviteToken) {
    const access = await readAccessState();
    if (access.required && !access.unlocked) {
      return { status: 'error', message: 'Bitte zuerst mit dem Zugangscode freischalten.' };
    }
  } else if (!(await findInviteByToken(inviteToken.data))) {
    return { status: 'error', message: 'Der Einladungslink ist ungültig.' };
  }

  const parsed = danceRegistrationSchema.safeParse({
    firstName: formData.get('firstName'),
    lastName: formData.get('lastName'),
    email: formData.get('email'),
    partnerCode: inviteToken ? '' : String(formData.get('partnerCode') ?? ''),
    // Über eine Einladung steht der Partner schon fest – die Liste ist dann überflüssig.
    showInPartnerList: !inviteToken && formData.get('showInPartnerList') === 'on',
    acceptedTerms: formData.get('acceptedTerms') === 'on',
  });

  if (!parsed.success) {
    const fieldErrors: DanceFormState['fieldErrors'] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === 'string' && !(field in fieldErrors)) Object.assign(fieldErrors, { [field]: issue.message });
    }
    return { status: 'error', message: 'Bitte die markierten Felder prüfen.', fieldErrors };
  }

  if (!isStripeConfigured()) {
    return { status: 'error', message: 'Die Bezahlung ist derzeit nicht verfügbar. Bitte später erneut versuchen.' };
  }

  let checkoutUrl: string;
  try {
    const created = await createDanceRegistration({
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      email: parsed.data.email,
      showInPartnerList: parsed.data.showInPartnerList,
      ...(parsed.data.partnerCode ? { partnerCode: parsed.data.partnerCode } : {}),
      ...(inviteToken ? { inviteToken: inviteToken.data } : {}),
    });

    if (!created.ok) {
      if (created.code === 'DUPLICATE') {
        // Nicht verraten, ob und in welchem Zustand es die Anmeldung gibt – nur der Inhaber
        // der Adresse bekommt den Link.
        await sendDanceLinkReminder(created.existingId);
        return {
          status: 'info',
          message:
            'Mit dieser E-Mail-Adresse gibt es schon eine Anmeldung. Wir haben dir den Link dazu per Mail geschickt – dort kannst du auch eine offene Zahlung abschließen.',
        };
      }
      if (created.code === 'PARTNER') {
        return { status: 'error', message: created.message, fieldErrors: { partnerCode: created.message } };
      }
      return { status: 'error', message: created.message };
    }

    const session = await createDanceCheckoutSession(created.registrationId);
    checkoutUrl = session.url;
  } catch (error) {
    const errorId = logUnexpected('registerDanceAction', error);
    return {
      status: 'error',
      message: `Die Anmeldung konnte nicht abgeschlossen werden. Bitte erneut versuchen. (Kennung ${errorId})`,
    };
  }

  redirect(checkoutUrl);
}

export async function resumeDancePaymentAction(_previous: DanceFormState, formData: FormData): Promise<DanceFormState> {
  const origin = await assertSameOrigin();
  if (!origin.ok) return { status: 'error', message: origin.message };

  const visibility = await getDanceVisibility();
  if (!visibility.visible) return { status: 'error', message: NOT_AVAILABLE };

  const ip = await clientIp();
  if (!checkRateLimit(`dance-resume:${ip}`, RATE_LIMITS.resumePayment).allowed) {
    return { status: 'error', message: 'Zu viele Versuche. Bitte in ein paar Minuten erneut versuchen.' };
  }

  const token = publicTokenSchema.safeParse(formData.get('token'));
  if (!token.success) return { status: 'error', message: 'Ungültige Anmeldung.' };

  if (!isStripeConfigured()) {
    return { status: 'error', message: 'Die Bezahlung ist derzeit nicht verfügbar. Bitte später erneut versuchen.' };
  }

  let checkoutUrl: string;
  try {
    const registration = await findRegistrationByPublicToken(token.data);
    if (!registration) return { status: 'error', message: 'Anmeldung nicht gefunden.' };

    if (!evaluateDanceWindow(visibility.settings).isOpen) {
      return { status: 'error', message: 'Die Anmeldung ist geschlossen. Bitte wende dich an die Q-Sprecher.' };
    }

    const resumed = await resumeDanceCheckout(registration.id);
    if (!resumed.ok) return { status: 'error', message: resumed.message };
    checkoutUrl = resumed.url;
  } catch (error) {
    const errorId = logUnexpected('resumeDancePaymentAction', error);
    return { status: 'error', message: `Die Zahlung konnte nicht gestartet werden. (Kennung ${errorId})` };
  }

  redirect(checkoutUrl);
}

/**
 * Paar bilden über den Partnercode der anderen Person. Das Recht dazu beweist der
 * persönliche Link der eigenen Anmeldung (Token im Formular).
 */
export async function pairWithCodeAction(_previous: DanceFormState, formData: FormData): Promise<DanceFormState> {
  const origin = await assertSameOrigin();
  if (!origin.ok) return { status: 'error', message: origin.message };

  const visibility = await getDanceVisibility();
  if (!visibility.visible) return { status: 'error', message: NOT_AVAILABLE };

  const ip = await clientIp();
  const limit = checkRateLimit(`dance-code:${ip}`, RATE_LIMITS.dancePartnerCode);
  if (!limit.allowed) {
    return {
      status: 'error',
      message: `Zu viele Versuche. Bitte in ${Math.ceil(limit.retryAfterSeconds / 60)} Minuten erneut versuchen.`,
    };
  }

  const token = publicTokenSchema.safeParse(formData.get('token'));
  if (!token.success) return { status: 'error', message: 'Ungültige Anmeldung.' };

  const code = partnerCodeSchema.safeParse(String(formData.get('partnerCode') ?? ''));
  if (!code.success) {
    const message = code.error.issues[0]?.message ?? 'Ungültiger Code.';
    return { status: 'error', message, fieldErrors: { partnerCode: message } };
  }

  try {
    const registration = await findRegistrationByPublicToken(token.data);
    if (!registration) return { status: 'error', message: 'Anmeldung nicht gefunden.' };

    const result = await pairByPartnerCode(registration.id, code.data);
    if (!result.ok) return { status: 'error', message: result.message, fieldErrors: { partnerCode: result.message } };
  } catch (error) {
    const errorId = logUnexpected('pairWithCodeAction', error);
    return { status: 'error', message: `Das hat nicht geklappt. (Kennung ${errorId})` };
  }

  revalidatePath(`/tanzkurs/anmeldung/${token.data}`);
  return { status: 'info', message: 'Ihr seid jetzt als Paar eingetragen.' };
}

/**
 * Ein- oder Austragen in der freiwilligen Liste "noch ohne Partner". Das Recht dazu beweist
 * der persönliche Link der eigenen Anmeldung.
 */
export async function setPartnerListAction(_previous: DanceFormState, formData: FormData): Promise<DanceFormState> {
  const origin = await assertSameOrigin();
  if (!origin.ok) return { status: 'error', message: origin.message };

  const visibility = await getDanceVisibility();
  if (!visibility.visible) return { status: 'error', message: NOT_AVAILABLE };

  const ip = await clientIp();
  if (!checkRateLimit(`dance-list:${ip}`, RATE_LIMITS.dancePartnerList).allowed) {
    return { status: 'error', message: 'Zu viele Versuche. Bitte in ein paar Minuten erneut versuchen.' };
  }

  const token = publicTokenSchema.safeParse(formData.get('token'));
  if (!token.success) return { status: 'error', message: 'Ungültige Anmeldung.' };
  const visible = formData.get('visible') === '1';

  try {
    const registration = await findRegistrationByPublicToken(token.data);
    if (!registration) return { status: 'error', message: 'Anmeldung nicht gefunden.' };
    if (!(await setPartnerListVisibility(registration.id, visible))) {
      return { status: 'error', message: 'Diese Anmeldung ist nicht mehr aktiv.' };
    }
  } catch (error) {
    const errorId = logUnexpected('setPartnerListAction', error);
    return { status: 'error', message: `Das hat nicht geklappt. (Kennung ${errorId})` };
  }

  revalidatePath(`/tanzkurs/anmeldung/${token.data}`);
  return {
    status: 'info',
    message: visible ? 'Dein Name steht jetzt in der Liste.' : 'Dein Name steht nicht mehr in der Liste.',
  };
}

/**
 * "Schon angemeldet?" – schickt den persönlichen Link an die hinterlegte Adresse. Die
 * Antwort ist immer dieselbe, damit niemand herausfinden kann, wer angemeldet ist.
 */
export async function requestDanceLinkAction(_previous: DanceFormState, formData: FormData): Promise<DanceFormState> {
  const origin = await assertSameOrigin();
  if (!origin.ok) return { status: 'error', message: origin.message };

  const visibility = await getDanceVisibility();
  if (!visibility.visible) return { status: 'error', message: NOT_AVAILABLE };

  const access = await readAccessState();
  if (access.required && !access.unlocked) {
    return { status: 'error', message: 'Bitte zuerst mit dem Zugangscode freischalten.' };
  }

  const ip = await clientIp();
  const limit = checkRateLimit(`dance-link:${ip}`, RATE_LIMITS.danceLinkRequest);
  if (!limit.allowed) {
    return {
      status: 'error',
      message: `Zu viele Versuche. Bitte in ${Math.ceil(limit.retryAfterSeconds / 60)} Minuten erneut versuchen.`,
    };
  }

  const email = emailSchema.safeParse(formData.get('email'));
  if (!email.success) {
    const message = email.error.issues[0]?.message ?? 'Bitte eine gültige E-Mail-Adresse angeben';
    return { status: 'error', message, fieldErrors: { email: message } };
  }

  try {
    const registration = await findActiveRegistrationByEmail(email.data);
    if (registration) await sendDanceLinkReminder(registration.id, 'requested');
  } catch (error) {
    logUnexpected('requestDanceLinkAction', error);
  }

  return {
    status: 'info',
    message:
      'Wenn es mit dieser Adresse eine Anmeldung gibt, ist der Link dorthin unterwegs. Schau auch im Spam-Ordner nach.',
  };
}
