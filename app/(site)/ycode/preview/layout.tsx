import { getSettingsByKeys } from '@/lib/repositories/settingsRepository';
import { resolveCustomCodePlaceholders } from '@/lib/resolve-cms-variables';
import CustomCodeInjector from '@/components/CustomCodeInjector';

/** Preview layout — injects global custom body code. Head code is handled by root layout. */
export default async function PreviewLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const settings = await getSettingsByKeys(['custom_code_body']);
  const globalCustomCodeBody = await resolveCustomCodePlaceholders(
    (settings.custom_code_body as string | null) || '',
    null,
    [],
    false,
  );

  return (
    <>
      {children}
      {globalCustomCodeBody && (
        <CustomCodeInjector html={globalCustomCodeBody} />
      )}
    </>
  );
}
