'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/button';
import { setPartnerListAction, type DanceFormState } from '@/app/(shop)/tanzkurs/actions';

const INITIAL: DanceFormState = { status: 'idle' };

function ToggleButton({ listed }: { listed: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={listed ? 'outline' : 'default'} disabled={pending}>
      {pending ? 'Wird gespeichert …' : listed ? 'Mich aus der Liste nehmen' : 'Mich in die Liste eintragen'}
    </Button>
  );
}

/**
 * Freiwillige Liste "noch ohne Partner" auf der persönlichen Anmeldeseite. Die Namen kommen
 * vom Server – nur wer selbst bezahlt hat und noch frei ist, bekommt sie überhaupt zu sehen.
 */
export function DancePartnerList({
  token,
  listed,
  entries,
}: {
  token: string;
  listed: boolean;
  entries: Array<{ id: string; name: string }>;
}) {
  const [state, formAction] = useActionState(setPartnerListAction, INITIAL);

  return (
    <div className="space-y-4">
      {entries.length > 0 ? (
        <ul className="border-border divide-border divide-y rounded-lg border">
          {entries.map((entry) => (
            <li key={entry.id} className="px-3 py-2 text-sm">
              {entry.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">Gerade steht hier noch niemand.</p>
      )}

      <form action={formAction} className="space-y-2">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="visible" value={listed ? '0' : '1'} />
        <p className="text-muted-foreground text-sm">
          {listed
            ? 'Dein Name steht in dieser Liste – sichtbar nur für andere Angemeldete, die auch noch keinen Partner haben. Sobald ihr ein Paar seid, verschwindet er automatisch.'
            : 'Dein Name steht nicht in der Liste. Trag dich ein, wenn andere ohne Partner dich sehen und ansprechen dürfen. Sichtbar ist nur dein Vor- und Nachname.'}
        </p>
        <ToggleButton listed={listed} />
        {state.message ? (
          <p
            role={state.status === 'error' ? 'alert' : 'status'}
            className={`text-sm font-medium ${state.status === 'error' ? 'text-destructive' : 'text-foreground'}`}
          >
            {state.message}
          </p>
        ) : null}
      </form>
    </div>
  );
}
