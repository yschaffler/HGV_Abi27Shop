'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { CreditCardIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { resumeDancePaymentAction, type DanceFormState } from '@/app/(shop)/tanzkurs/actions';

const INITIAL: DanceFormState = { status: 'idle' };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" disabled={pending}>
      <CreditCardIcon aria-hidden="true" />
      {pending ? 'Weiterleitung zur Zahlung …' : 'Jetzt bezahlen'}
    </Button>
  );
}

export function DanceResumeForm({ token }: { token: string }) {
  const [state, formAction] = useActionState(resumeDancePaymentAction, INITIAL);

  return (
    <form action={formAction}>
      <input type="hidden" name="token" value={token} />
      <SubmitButton />
      {state.status === 'error' && state.message ? (
        <p role="alert" className="text-destructive mt-3 text-sm font-medium">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
