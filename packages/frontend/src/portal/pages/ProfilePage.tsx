import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { usePortalSession } from '../session';
import { PortalPage } from '../ui';

/** "My profile": the signed-in identity's own data, read-only. */
export default function ProfilePage() {
  const { t, i18n } = useTranslation();
  const { profile } = usePortalSession();

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid gap-1 py-2 sm:grid-cols-[10rem_1fr] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm text-foreground">{value}</dd>
    </div>
  );
  return (
    <PortalPage
      title={(
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-all">{profile.nickname}</span>
          <Badge variant={profile.online ? 'default' : 'secondary'}>{profile.online ? t('portal.profile.online') : t('portal.profile.offline')}</Badge>
        </span>
      )}
    >
      <dl className="divide-y divide-border">
        {row(t('portal.profile.uid'), <code className="break-all font-mono text-xs">{profile.uid}</code>)}
        {row(t('portal.profile.groups'), profile.groups.length
          ? <div className="flex flex-wrap gap-1.5">{profile.groups.map((g) => <Badge key={g.sgid} variant="outline">{g.name}</Badge>)}</div>
          : <span className="text-muted-foreground">{t('portal.profile.noGroups')}</span>)}
        {row(t('portal.profile.linkedAt'), new Date(profile.linkedAt).toLocaleString(i18n.language))}
      </dl>
    </PortalPage>
  );
}
