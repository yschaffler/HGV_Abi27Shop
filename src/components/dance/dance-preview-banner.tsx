import { EyeOffIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** Hinweis für Admins, solange der Tanzkurs noch nicht freigeschaltet ist. */
export function DancePreviewBanner() {
  return (
    <Alert variant="warning" className="mb-6">
      <EyeOffIcon aria-hidden="true" />
      <AlertTitle>Vorschau – nur für Admins sichtbar</AlertTitle>
      <AlertDescription>
        <p>
          Der Tanzkurs ist noch nicht freigeschaltet. Alle anderen bekommen hier „Seite nicht
          gefunden“. Achtung: Zahlungen sind trotzdem echt. Freischalten unter Admin › Tanzkurs.
        </p>
      </AlertDescription>
    </Alert>
  );
}
