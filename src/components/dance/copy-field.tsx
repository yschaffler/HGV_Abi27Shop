'use client';

import { useState } from 'react';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Ein Wert zum Weitergeben (Einladungslink) mit Kopierknopf. Der Wert steht immer auch
 * sichtbar und markierbar da – die Zwischenablage ist nur Komfort und klappt nicht überall.
 */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="bg-muted border-border min-w-0 flex-1 rounded-md border px-3 py-2 text-xs break-all select-all">{value}</code>
      <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={`${label} kopieren`}>
        {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        {copied ? 'Kopiert' : 'Kopieren'}
      </Button>
    </div>
  );
}
