'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { FormFeedback } from '@/components/admin/form-feedback';
import type { ActionState } from '@/app/admin/(panel)/actions';
import {
  cancelDanceAction,
  catchUpDanceAction,
  pairDanceAction,
  reconcileDanceAction,
  resendDanceConfirmationAction,
  unpairDanceAction,
  updateDanceSettingsAction,
} from '@/app/admin/(panel)/tanzkurs/actions';

const INITIAL: ActionState = { status: 'idle' };

function SubmitButton({ idle, pending, variant = 'primary' }: { idle: string; pending: string; variant?: 'primary' | 'secondary' }) {
  const { pending: isPending } = useFormStatus();
  return (
    <button type="submit" disabled={isPending} className={variant === 'primary' ? 'btn-primary' : 'btn-secondary'}>
      {isPending ? pending : idle}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------

export type DanceSettingsValues = {
  published: boolean;
  title: string;
  description: string;
  price: string;
  registrationStartAt: string;
  registrationEndAt: string;
  maxParticipants: string;
  terms: string;
};

export function DanceSettingsForm({ values }: { values: DanceSettingsValues }) {
  const [state, formAction] = useActionState(updateDanceSettingsAction, INITIAL);

  return (
    <form action={formAction} className="space-y-4">
      <FormFeedback state={state} />

      <label className="border-border flex items-start gap-3 rounded-lg border border-l-4 p-3 text-sm">
        <input type="checkbox" name="published" defaultChecked={values.published} className="mt-0.5 size-4" />
        <span>
          <span className="text-foreground font-semibold">Freigeschaltet</span>
          <span className="text-muted-foreground block">
            Aus: nur angemeldete Admins sehen /tanzkurs, alle anderen bekommen „Seite nicht gefunden“.
            An: alle mit Zugangscode (und alle mit Einladungslink) können sich anmelden.
          </span>
        </span>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="dance-title" className="field-label">Titel</label>
          <input id="dance-title" name="title" required maxLength={120} defaultValue={values.title} className="field-input" />
        </div>
        <div>
          <label htmlFor="dance-price" className="field-label">Beitrag pro Person (€)</label>
          <input id="dance-price" name="price" required inputMode="decimal" defaultValue={values.price} className="field-input sm:max-w-40" />
          <p className="text-muted-foreground mt-1 text-xs">Gilt für neue Anmeldungen. Bestehende behalten ihren Betrag.</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="dance-start" className="field-label">Anmeldung ab</label>
          <input id="dance-start" name="registrationStartAt" type="datetime-local" defaultValue={values.registrationStartAt} className="field-input" />
        </div>
        <div>
          <label htmlFor="dance-end" className="field-label">Anmeldeschluss</label>
          <input id="dance-end" name="registrationEndAt" type="datetime-local" defaultValue={values.registrationEndAt} className="field-input" />
        </div>
        <div>
          <label htmlFor="dance-max" className="field-label">Max. Teilnehmende</label>
          <input id="dance-max" name="maxParticipants" type="number" min={1} max={10000} defaultValue={values.maxParticipants} placeholder="unbegrenzt" className="field-input" />
        </div>
      </div>

      <div>
        <label htmlFor="dance-description" className="field-label">Infotext (Markdown)</label>
        <textarea id="dance-description" name="description" rows={6} maxLength={10000} defaultValue={values.description} className="field-input" />
        <p className="text-muted-foreground mt-1 text-xs">Termine, Ort, Tanzschule – steht links neben dem Anmeldeformular.</p>
      </div>

      <div>
        <label htmlFor="dance-terms" className="field-label">Teilnahmebedingungen</label>
        <textarea id="dance-terms" name="terms" rows={4} maxLength={10000} defaultValue={values.terms} className="field-input" />
        <p className="text-muted-foreground mt-1 text-xs">
          Z. B. was bei einer Absage mit dem Beitrag passiert. Wird bei der Anmeldung angezeigt und muss bestätigt werden.
        </p>
      </div>

      <SubmitButton idle="Einstellungen speichern" pending="Wird gespeichert …" />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Paare von Hand bilden
// ---------------------------------------------------------------------------

export type PairCandidate = { id: string; label: string };

export function DancePairingForm({ candidates }: { candidates: PairCandidate[] }) {
  const [state, formAction] = useActionState(pairDanceAction, INITIAL);

  // Die Rückmeldung steht auch dann noch da, wenn nach dem letzten Paar niemand mehr übrig
  // ist und die Auswahl verschwindet.
  if (candidates.length < 2) {
    return (
      <div className="space-y-3">
        <FormFeedback state={state} />
        <p className="text-muted-foreground text-sm">Gerade gibt es keine zwei bezahlten Anmeldungen ohne Partner.</p>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-3">
      <FormFeedback state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        {(['firstId', 'secondId'] as const).map((name, index) => (
          <div key={name}>
            <label htmlFor={`pair-${name}`} className="field-label">{index === 0 ? 'Person 1' : 'Person 2'}</label>
            <select id={`pair-${name}`} name={name} required defaultValue="" className="field-input">
              <option value="" disabled>
                Bitte wählen …
              </option>
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.label}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="notify" defaultChecked className="size-4" />
        Beide per Mail informieren
      </label>
      <SubmitButton idle="Als Paar eintragen" pending="Wird eingetragen …" />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Eine Anmeldung: Zahlung, Bestätigung, Paar, Abmeldung
// ---------------------------------------------------------------------------

/**
 * Alle Knöpfe einer Anmeldung an fester Stelle – so bleibt die Rückmeldung nach dem Klick
 * stehen, auch wenn sich der Status ändert und die Seite neu rendert.
 */
export function DanceRegistrationTools({
  registrationId,
  paymentStatus,
  hasStripeSession,
  hasPartner,
  confirmationSent,
}: {
  registrationId: string;
  paymentStatus: string;
  hasStripeSession: boolean;
  hasPartner: boolean;
  confirmationSent: boolean;
}) {
  const [reconcileState, reconcileAction] = useActionState(reconcileDanceAction, INITIAL);
  const [mailState, mailAction] = useActionState(resendDanceConfirmationAction, INITIAL);
  const [unpairState, unpairAction] = useActionState(unpairDanceAction, INITIAL);
  const [cancelState, cancelAction] = useActionState(cancelDanceAction, INITIAL);

  const paid = paymentStatus === 'PAID';
  const open = paymentStatus === 'PENDING' || paymentStatus === 'FAILED';
  const active = paid || open;

  return (
    <div className="space-y-5">
      <form action={reconcileAction} className="space-y-2">
        <input type="hidden" name="registrationId" value={registrationId} />
        <FormFeedback state={reconcileState} />
        {open && hasStripeSession ? (
          <>
            <p className="text-muted-foreground text-sm">
              Bezahlt, aber hier noch offen? Der Abgleich fragt Stripe direkt und bucht nur bestätigte Zahlungen.
            </p>
            <SubmitButton idle="Zahlung bei Stripe prüfen" pending="Frage Stripe …" />
          </>
        ) : null}
      </form>

      {paid ? (
        <form action={mailAction} className="space-y-2">
          <input type="hidden" name="registrationId" value={registrationId} />
          <FormFeedback state={mailState} />
          <SubmitButton
            idle={confirmationSent ? 'Bestätigung erneut senden' : 'Bestätigung jetzt senden'}
            pending="Wird gesendet …"
            variant={confirmationSent ? 'secondary' : 'primary'}
          />
        </form>
      ) : null}

      <form action={unpairAction} className="space-y-2">
        <input type="hidden" name="registrationId" value={registrationId} />
        <FormFeedback state={unpairState} />
        {hasPartner ? <SubmitButton idle="Paar auflösen" pending="Wird aufgelöst …" variant="secondary" /> : null}
      </form>

      <form action={cancelAction} className="border-border space-y-2 border-t pt-4">
        <input type="hidden" name="registrationId" value={registrationId} />
        <FormFeedback state={cancelState} />
        {active ? (
          <>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="confirm" required className="mt-0.5 size-4" />
              <span>
                Abmelden{hasPartner ? ' und Paar auflösen' : ''}. Der Beitrag wird dabei nicht automatisch
                erstattet – das geht im Stripe-Dashboard.
              </span>
            </label>
            <SubmitButton idle="Anmeldung abmelden" pending="Wird abgemeldet …" variant="secondary" />
          </>
        ) : null}
      </form>
    </div>
  );
}

export function DanceCatchUpButton() {
  const [state, formAction] = useActionState(catchUpDanceAction, INITIAL);
  return (
    <form action={formAction} className="space-y-3">
      <FormFeedback state={state} />
      <SubmitButton idle="Jetzt nachholen" pending="Gleiche mit Stripe ab …" />
    </form>
  );
}
