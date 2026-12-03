'use client';

import { useEffect, useRef } from 'react';
import { InfoIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Kleines ⓘ, hinter dem eine Erklärung steckt. Ein echtes <details>: funktioniert auch auf
 * dem Handy (Antippen statt Hovern) und ohne JavaScript. Mit JavaScript schließt es sich
 * zusätzlich bei einem Klick daneben oder mit Escape.
 */
export function InfoTip({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Mittig unter dem ⓘ – aber nie über den Bildschirmrand hinaus.
  function keepInViewport() {
    const panel = panelRef.current;
    if (!panel || !ref.current?.open) return;
    panel.style.transform = 'translateX(-50%)';
    const rect = panel.getBoundingClientRect();
    const margin = 12;
    const shift =
      rect.left < margin ? margin - rect.left : rect.right > window.innerWidth - margin ? window.innerWidth - margin - rect.right : 0;
    panel.style.transform = `translateX(calc(-50% + ${shift}px))`;
  }

  useEffect(() => {
    function close(event: Event) {
      const details = ref.current;
      if (!details?.open) return;
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !details.contains(event.target as Node)) {
        details.open = false;
      }
    }
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  return (
    <details ref={ref} onToggle={keepInViewport} className={cn('relative inline-block align-middle', className)}>
      <summary
        aria-label={label}
        title={label}
        className="text-muted-foreground hover:text-foreground flex size-6 cursor-pointer list-none items-center justify-center rounded-full [&::-webkit-details-marker]:hidden"
      >
        <InfoIcon className="size-4" aria-hidden="true" />
      </summary>
      <div
        ref={panelRef}
        className="bg-popover text-popover-foreground border-border absolute left-1/2 z-20 mt-1 w-64 max-w-[calc(100vw-1.5rem)] -translate-x-1/2 rounded-lg border p-3 text-left text-sm font-normal tracking-normal normal-case shadow-lg"
      >
        {children}
      </div>
    </details>
  );
}
