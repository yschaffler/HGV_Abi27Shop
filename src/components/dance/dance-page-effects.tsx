'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Solange die Zahlung noch nicht bestätigt ist, lädt die Seite ein paar Mal neu – wie die
 * Bestellseite im Shop, nur ohne den Warenkorb anzufassen.
 */
export function DancePageEffects({ awaitingPayment }: { awaitingPayment: boolean }) {
  const router = useRouter();
  const attempts = useRef(0);

  useEffect(() => {
    if (!awaitingPayment) return;

    const timer = window.setInterval(() => {
      attempts.current += 1;
      if (attempts.current > 8) {
        window.clearInterval(timer);
        return;
      }
      router.refresh();
    }, 3000);

    return () => window.clearInterval(timer);
  }, [awaitingPayment, router]);

  return null;
}
