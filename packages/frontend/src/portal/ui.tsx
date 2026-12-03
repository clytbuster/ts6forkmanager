import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

// Building blocks for the pages of the self-service portal (stage 2): what every portal function's page
// uses for its frame, its waiting state and its error messages, so the functions look and behave alike.

/**
 * The message for a failed portal request, by its status. `kind`: 'code' when a 401 means a wrong
 * sign-in code, 'feature' when a 404 means that this one function is switched off (not the portal).
 */
export function usePortalErrorText() {
  const { t } = useTranslation();
  return (err: any, kind?: 'code' | 'feature'): string => {
    const status = err?.response?.status;
    if (status === 429) return t('portal.errors.tooMany');
    if (status === 401 && kind === 'code') return t('portal.errors.wrongCode');
    if (status === 403) return t(kind === 'feature' ? 'portal.errors.featureNotAllowed' : 'portal.errors.notAllowed');
    if (status === 404) return t(kind === 'feature' ? 'portal.errors.featureOff' : 'portal.errors.off');
    if (status === 503) return t('portal.errors.unreachable');
    return t('portal.errors.generic');
  };
}

export function PortalLoading() {
  const { t } = useTranslation();
  return (
    <div className="flex justify-center py-16" role="status" aria-label={t('portal.loading')}>
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden />
    </div>
  );
}

/** A plain message in place of a page: an error, or "not available". */
export function PortalMessage({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="py-8 text-center text-sm text-muted-foreground" role="status">{children}</CardContent>
    </Card>
  );
}

/** The frame of one portal page: its title and the content below. */
export function PortalPage({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader><CardTitle className="break-words">{title}</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/**
 * The operator's privacy policy and legal notice (his decision 5), on every portal page. Only absolute
 * http(s) addresses get here (the backend refuses anything else); checked once more before rendering.
 */
export function PortalFooter({ privacyUrl, imprintUrl }: { privacyUrl?: string; imprintUrl?: string }) {
  const { t } = useTranslation();
  const links = [
    { url: privacyUrl, label: t('portal.footer.privacy') },
    { url: imprintUrl, label: t('portal.footer.imprint') },
  ].filter((l): l is { url: string; label: string } => !!l.url && /^https?:\/\//i.test(l.url));
  if (!links.length) return null;
  return (
    <footer className="mx-auto max-w-2xl px-4 pb-6">
      <nav aria-label={t('portal.footer.label')} className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
        {links.map((l) => (
          <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:text-foreground hover:underline">
            {l.label}
          </a>
        ))}
      </nav>
    </footer>
  );
}
