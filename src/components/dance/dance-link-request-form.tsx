'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { requestDanceLinkAction, type DanceFormState } from '@/app/(shop)/tanzkurs/actions';

const INITIAL: DanceFormState = { status: 'idle' };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="outline" disabled={pending}>
      {pending ? 'Wird gesendet …' : 'Link schicken'}
    </Button>
  );
}

/** "Schon angemeldet?" – der persönliche Link kommt per Mail an die hinterlegte Adresse. */
export function DanceLinkRequestForm() {
  const [state, formAction] = useActionState(requestDanceLinkAction, INITIAL);

  return (
    <form action={formAction} className="space-y-3">
      <div>
        <Label htmlFor="link-email" className="mb-1.5">E-Mail-Adresse deiner Anmeldung</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="link-email"
            name="email"
            type="email"
            required
            maxLength={180}
            autoComplete="email"
            aria-invalid={state.status === 'error'}
            className="min-w-0 flex-1"
          />
          <SubmitButton />
        </div>
      </div>
      {state.message ? (
        <p
          role={state.status === 'error' ? 'alert' : 'status'}
          className={`text-sm font-medium ${state.status === 'error' ? 'text-destructive' : 'text-foreground'}`}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
