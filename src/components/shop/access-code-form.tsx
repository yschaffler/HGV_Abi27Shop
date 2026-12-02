'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { LockKeyholeIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { submitAccessCodeAction, type AccessFormState } from '@/app/zugang/actions';

const INITIAL_STATE: AccessFormState = { status: 'idle' };

function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="ink" size="lg" className="w-full" disabled={pending}>
      {pending ? 'Wird geprüft …' : 'Zum Shop'}
    </Button>
  );
}

export function AccessCodeForm({ hint, returnTo = '/' }: { hint: string | null; returnTo?: string }) {
  const [state, formAction] = useActionState(submitAccessCodeAction, INITIAL_STATE);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="weiter" value={returnTo} />
      <div>
        <Label htmlFor="code" className="text-creme-300/80 mb-2">
          <LockKeyholeIcon className="size-3.5" aria-hidden="true" />
          Zugangscode
        </Label>
        <Input
          id="code"
          name="code"
          required
          maxLength={64}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={state.status === 'error'}
          aria-describedby={state.status === 'error' ? 'code-fehler' : hint ? 'code-hinweis' : undefined}
          className="border-creme-300/20 text-creme-100 placeholder:text-creme-300/25 focus-visible:border-creme-300/40 focus-visible:ring-creme-300/20 h-12 bg-white/5 text-center text-lg tracking-[0.3em] uppercase placeholder:tracking-normal"
        />
      </div>

      {state.status === 'error' && state.message ? (
        <p id="code-fehler" role="alert" className="text-center text-sm font-medium text-red-300">
          {state.message}
        </p>
      ) : null}

      <SubmitButton />

      {hint ? (
        <p id="code-hinweis" className="text-creme-300/55 text-center text-xs">
          {hint}
        </p>
      ) : null}
    </form>
  );
}
