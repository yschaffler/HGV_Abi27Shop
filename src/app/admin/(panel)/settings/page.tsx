import type { Metadata } from 'next';
import { AccessCodeForm } from '@/components/admin/access-code-form';
import { HeroImageForm } from '@/components/admin/hero-image-form';
import { SettingsForm } from '@/components/admin/settings-form';
import { toBerlinDateTimeLocal } from '@/lib/berlin-time';
import { getSettings } from '@/server/settings';

export const metadata: Metadata = { title: 'Einstellungen', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const settings = await getSettings();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl">Einstellungen</h1>

      <AccessCodeForm active={settings.accessCodeHash !== null} hint={settings.accessHint ?? ''} />

      <HeroImageForm mediaId={settings.heroImageId} />

      <SettingsForm
        values={{
          shopName: settings.shopName,
          contactEmail: settings.contactEmail,
          orderStartAt: toBerlinDateTimeLocal(settings.orderStartAt),
          orderEndAt: toBerlinDateTimeLocal(settings.orderEndAt),
          closedNotice: settings.closedNotice ?? '',
          pickupInfo: settings.pickupInfo,
          sizeAdvice: settings.sizeAdvice,
          imprintText: settings.imprintText,
          privacyText: settings.privacyText,
          withdrawalText: settings.withdrawalText,
          termsText: settings.termsText,
        }}
      />
    </div>
  );
}
