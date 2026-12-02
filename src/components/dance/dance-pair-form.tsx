'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { pairWithCodeAction, type DanceFormState } from '@/app/(shop)/tanzkurs/actions';

const INITIAL: DanceFormState = { status: 'idle' };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Wird geprüft …' : 'Als Paar eintragen'}
    </Button>
  );
}

/** Partnercode einer bereits angemeldeten Person eingeben und sich mit ihr paaren. */
export function DancePairForm({ token }: { token: string }) {
  const [state, formAction] = useActionState(pairWithCodeAction, INITIAL);

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <div>
        <Label htmlFor="partnerCode" className="mb-1.5">Code deiner Tanzpartnerin / deines Tanzpartners</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="partnerCode"
            name="partnerCode"
            required
            maxLength={12}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="z. B. 7F4K92"
            aria-invalid={state.status === 'error'}
            className="max-w-48 uppercase placeholder:normal-case"
          />
          <SubmitButton />
        </div>
      </div>
      {state.message ? (
        <p role={state.status === 'error' ? 'alert' : 'status'} className={`text-sm font-medium ${state.status === 'error' ? 'text-destructive' : 'text-foreground'}`}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
