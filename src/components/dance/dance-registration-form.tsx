'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { useFormStatus } from 'react-dom';
import { CircleAlertIcon, InfoIcon } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { registerDanceAction, type DanceFormState } from '@/app/(shop)/tanzkurs/actions';

const INITIAL: DanceFormState = { status: 'idle' };

function SubmitButton({ disabled, priceLabel }: { disabled: boolean; priceLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="xl" disabled={disabled || pending} className="w-full">
      {pending ? 'Weiterleitung zur Zahlung …' : `Anmelden und ${priceLabel} bezahlen`}
    </Button>
  );
}

function FieldError({ message }: { message?: string | undefined }) {
  return message ? <p className="text-destructive mt-1 text-sm font-medium">{message}</p> : null;
}

/**
 * Anmeldeformular. Mit `inviteToken` kommt die Person über einen Einladungslink – dann
 * entfällt das Feld für den Partnercode, die Zuordnung steht schon fest.
 */
export function DanceRegistrationForm({
  priceLabel,
  terms,
  disabled,
  inviteToken,
}: {
  priceLabel: string;
  terms: string | null;
  disabled: boolean;
  inviteToken?: string;
}) {
  const [state, formAction] = useActionState(registerDanceAction, INITIAL);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-5">
      {inviteToken ? <input type="hidden" name="inviteToken" value={inviteToken} /> : null}

      {state.status === 'error' && state.message ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>
            <p>{state.message}</p>
          </AlertDescription>
        </Alert>
      ) : null}

      {state.status === 'info' && state.message ? (
        <Alert variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>
            <p>{state.message}</p>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="firstName" className="mb-1.5">Vorname</Label>
          <Input id="firstName" name="firstName" required maxLength={80} autoComplete="given-name" aria-invalid={Boolean(errors.firstName)} />
          <FieldError message={errors.firstName} />
        </div>
        <div>
          <Label htmlFor="lastName" className="mb-1.5">Nachname</Label>
          <Input id="lastName" name="lastName" required maxLength={80} autoComplete="family-name" aria-invalid={Boolean(errors.lastName)} />
          <FieldError message={errors.lastName} />
        </div>
      </div>

      <div>
        <Label htmlFor="email" className="mb-1.5">E-Mail-Adresse</Label>
        <Input id="email" name="email" type="email" required maxLength={180} autoComplete="email" aria-invalid={Boolean(errors.email)} />
        <p className="text-muted-foreground mt-1 text-xs">Hierhin geht die Bestätigung mit deinem persönlichen Link.</p>
        <FieldError message={errors.email} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="role" className="mb-1.5">Ich tanze am liebsten</Label>
          <NativeSelect id="role" name="role" defaultValue="ANY" aria-invalid={Boolean(errors.role)}>
            <option value="ANY">Egal</option>
            <option value="LEAD">Führen</option>
            <option value="FOLLOW">Folgen</option>
          </NativeSelect>
          <p className="text-muted-foreground mt-1 text-xs">Hilft bei der Zuordnung, falls du noch niemanden hast.</p>
          <FieldError message={errors.role} />
        </div>

        {inviteToken ? null : (
          <div>
            <Label htmlFor="partnerCode" className="mb-1.5">Partnercode (optional)</Label>
            <Input
              id="partnerCode"
              name="partnerCode"
              maxLength={12}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="z. B. 7F4K92"
              aria-invalid={Boolean(errors.partnerCode)}
              className="uppercase placeholder:normal-case"
            />
            <p className="text-muted-foreground mt-1 text-xs">
              Ist deine Tanzpartnerin oder dein Tanzpartner schon angemeldet? Dann den Code von ihr
              oder ihm eintragen. Sonst einfach leer lassen.
            </p>
            <FieldError message={errors.partnerCode} />
          </div>
        )}
      </div>

      <div className="border-border rounded-lg border p-4">
        <div className="flex items-start gap-3">
          <Checkbox id="acceptedTerms" name="acceptedTerms" required aria-invalid={Boolean(errors.acceptedTerms)} className="mt-0.5" />
          <Label htmlFor="acceptedTerms" className="text-muted-foreground block text-sm leading-relaxed font-normal">
            Ich habe die{' '}
            <Link href="/rechtliches/datenschutz" className="text-primary underline" target="_blank">
              Datenschutzhinweise
            </Link>
            {terms ? ' und die unten stehenden Teilnahmebedingungen' : ''} gelesen und melde mich
            kostenpflichtig an.
          </Label>
        </div>
        <FieldError message={errors.acceptedTerms} />
        {terms ? (
          <p className="text-muted-foreground border-border mt-3 border-t pt-3 text-xs whitespace-pre-line">{terms}</p>
        ) : null}
      </div>

      <SubmitButton disabled={disabled} priceLabel={priceLabel} />

      <p className="text-muted-foreground text-xs">
        Die Zahlung läuft über Stripe. Zahlungsdaten werden ausschließlich dort verarbeitet und
        niemals hier gespeichert.
      </p>
    </form>
  );
}
