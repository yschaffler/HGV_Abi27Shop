'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { FormFeedback } from '@/components/admin/form-feedback';
import type { ActionState } from '@/app/admin/(panel)/actions';
import {
  regenerateRecoveryCodesAction,
  removeAllTrustedDevicesAction,
  removeTrustedDeviceAction,
  revokeOtherSessionsAction,
  type RecoveryCodesState,
} from '@/app/admin/(panel)/konto/actions';

const INITIAL: ActionState = { status: 'idle' };

function Submit({ idle, pending, variant = 'secondary' }: { idle: string; pending: string; variant?: 'primary' | 'secondary' }) {
  const { pending: isPending } = useFormStatus();
  return (
    <button type="submit" disabled={isPending} className={variant === 'primary' ? 'btn-primary' : 'btn-secondary'}>
      {isPending ? pending : idle}
    </button>
  );
}

export type DeviceRow = { id: string; label: string; detail: string; current: boolean };

/** Vertraute Geräte. Die Rückmeldung steht über der Liste und bleibt nach dem Entfernen sichtbar. */
export function TrustedDevices({ devices }: { devices: DeviceRow[] }) {
  const [removeState, removeAction] = useActionState(removeTrustedDeviceAction, INITIAL);
  const [allState, allAction] = useActionState(removeAllTrustedDevicesAction, INITIAL);

  return (
    <div className="space-y-3">
      <FormFeedback state={removeState} />
      <FormFeedback state={allState} />
      {devices.length === 0 ? (
        <p className="text-muted-foreground text-sm">Keine. Beim Login „Diesem Gerät 30 Tage vertrauen“ anhaken.</p>
      ) : (
        <>
          <ul className="border-border divide-border divide-y rounded-lg border">
            {devices.map((device) => (
              <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <div className="text-sm">
                  <p className="font-medium">
                    {device.label}
                    {device.current ? <span className="text-muted-foreground font-normal"> · dieses Gerät</span> : null}
                  </p>
                  <p className="text-muted-foreground text-xs">{device.detail}</p>
                </div>
                <form action={removeAction}>
                  <input type="hidden" name="deviceId" value={device.id} />
                  <Submit idle="Entfernen" pending="…" />
                </form>
              </li>
            ))}
          </ul>
          {devices.length > 1 ? (
            <form action={allAction}>
              <Submit idle="Alle entfernen" pending="Wird entfernt …" />
            </form>
          ) : null}
        </>
      )}
    </div>
  );
}

export function RevokeOtherSessions() {
  const [state, action] = useActionState(revokeOtherSessionsAction, INITIAL);
  return (
    <form action={action} className="space-y-3">
      <FormFeedback state={state} />
      <Submit idle="Auf allen anderen Geräten abmelden" pending="Wird abgemeldet …" />
    </form>
  );
}

const CODES_INITIAL: RecoveryCodesState = { status: 'idle' };

export function RegenerateRecoveryCodes() {
  const [state, action] = useActionState(regenerateRecoveryCodesAction, CODES_INITIAL);

  if (state.status === 'ok' && state.codes) {
    return (
      <div className="space-y-3">
        <p role="status" className="bg-success-bg text-success-fg rounded-lg px-3 py-2 text-sm font-medium">
          Neue Notfallcodes – jetzt sichern, sie werden nur dieses eine Mal angezeigt. Die alten gelten nicht mehr.
        </p>
        <ul className="bg-muted grid grid-cols-2 gap-2 rounded-lg p-3 font-mono text-sm sm:grid-cols-4">
          {state.codes.map((code) => (
            <li key={code} className="select-all">{code}</li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-3">
      <FormFeedback state={state} />
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="regen-code" className="field-label">Code aus der App</label>
          <input
            id="regen-code"
            name="code"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            maxLength={7}
            className="field-input w-32 text-center font-mono tracking-widest"
          />
        </div>
        <Submit idle="Neue Notfallcodes erzeugen" pending="Wird erzeugt …" variant="primary" />
      </div>
    </form>
  );
}
