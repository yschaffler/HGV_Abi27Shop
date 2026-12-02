import 'server-only';
import type Stripe from 'stripe';
import { env } from '../env';

/**
 * Zahlungsarten für Stripe Checkout. Ist STRIPE_PAYMENT_METHOD_TYPES leer, entscheidet
 * Stripe anhand der Einstellungen im Dashboard. Gilt für Shop und Tanzkurs gleichermaßen.
 */
export function paymentMethodTypes(): Stripe.Checkout.SessionCreateParams.PaymentMethodType[] | undefined {
  const configured = env().STRIPE_PAYMENT_METHOD_TYPES?.trim();
  if (!configured) return undefined;

  return configured
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean) as Stripe.Checkout.SessionCreateParams.PaymentMethodType[];
}
