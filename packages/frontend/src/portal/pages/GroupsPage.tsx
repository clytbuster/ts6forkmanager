import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PORTAL_GROUPS_CHANGES_PER_MINUTE, type PortalGroupsView } from '@ts6/common';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { portalHttp } from '../portal-api';
import { usePortalSession } from '../session';
import { PortalLoading, PortalMessage, PortalPage, usePortalErrorText } from '../ui';

/** "Groups" (roadmap #30): the server groups the admin made selectable, each with a switch. */
export default function GroupsPage() {
  const { t } = useTranslation();
  const { reload } = usePortalSession();
  const errorText = usePortalErrorText();
  const [view, setView] = useState<PortalGroupsView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    portalHttp.get('/groups').then((r) => setView(r.data)).catch((err) => setLoadError(errorText(err, 'feature')));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The reasons the backend gives by code; everything else by status (switched off, unreachable, too fast).
  const changeError = (err: any): string => {
    const code = err?.response?.data?.code;
    if (code === 'NOT_SELECTABLE') return t('portal.groups.errors.notSelectable');
    if (code === 'LIMIT') return t('portal.groups.errors.limit', { max: view?.maxSelected ?? 0 });
    if (code === 'TEMPORARY') return t('portal.groups.errors.temporary');
    if (code === 'GROUP_POWER') return t('portal.groups.errors.power');
    if (code === 'TOO_FAST') return t('portal.groups.errors.tooFast', { max: PORTAL_GROUPS_CHANGES_PER_MINUTE });
    return errorText(err, 'feature');
  };

  const toggle = async (sgid: number, name: string, add: boolean) => {
    setBusy(sgid);
    setNote(null);
    try {
      const r = await (add ? portalHttp.put(`/groups/${sgid}`) : portalHttp.delete(`/groups/${sgid}`));
      const next = r.data as PortalGroupsView;
      setView(next);
      const key = next.result === 'already' ? (add ? 'alreadyIn' : 'alreadyOut') : (add ? 'added' : 'removed');
      setNote({ text: t(`portal.groups.${key}`, { name }), error: false });
      // The profile lists the groups too, and a group may open or close other functions.
      reload();
    } catch (err) {
      setNote({ text: changeError(err), error: true });
    } finally {
      setBusy(null);
    }
  };

  if (loadError) return <PortalMessage>{loadError}</PortalMessage>;
  if (!view) return <PortalLoading />;
  const held = view.groups.filter((g) => g.member).length;
  const full = view.maxSelected > 0 && held >= view.maxSelected;

  return (
    <PortalPage title={t('portal.features.groups.name')}>
      <div className="space-y-4 text-sm">
        <p className="text-muted-foreground">{t('portal.groups.intro')}</p>
        {view.maxSelected > 0 && (
          <p className="text-muted-foreground">{t('portal.groups.limitInfo', { held, max: view.maxSelected })}</p>
        )}
        {view.groups.length === 0 ? (
          <p className="py-4 text-center text-muted-foreground">{t('portal.groups.none')}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {view.groups.map((g) => {
              const locked = g.temporary && g.member;
              const id = `portal-group-${g.sgid}`;
              return (
                <li key={g.sgid} className="flex items-center justify-between gap-3 p-3">
                  <label htmlFor={id} className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="break-words font-medium">{g.name}</span>
                    {locked && <Badge variant="secondary">{t('portal.groups.temporary')}</Badge>}
                  </label>
                  <Switch
                    id={id}
                    checked={g.member}
                    disabled={busy !== null || locked || (!g.member && full)}
                    onCheckedChange={(v) => { void toggle(g.sgid, g.name, v); }}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {view.groups.some((g) => g.temporary && g.member) && (
          <p className="text-xs text-muted-foreground">{t('portal.groups.temporaryHint')}</p>
        )}
        <p role="status" aria-live="polite" className={note?.error ? 'text-destructive' : 'text-muted-foreground'}>{note?.text ?? ''}</p>
      </div>
    </PortalPage>
  );
}
