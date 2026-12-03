import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { RANK_LIMITS, type RankSettings } from '@ts6/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Channel = { cid: number; name: string };
const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v.replace(',', '.')));
const shown = (n: number) => (Number.isFinite(n) ? String(n) : '');

/** The bonus rules of the rank system (roadmap #38/#39 stage 3): daily limit, daily bonus, streak, channel factors. */
export function BonusSettings({ st, set, channels }: { st: RankSettings; set: (patch: Partial<RankSettings>) => void; channels: Channel[] }) {
  const { t } = useTranslation();
  const channelName = (id: number) => channels.find((c) => c.cid === id)?.name ?? t('pages.ranks.bonus.unknownChannel', { id });
  return (
    <section className="space-y-3" aria-labelledby="rank-bonus">
      <h2 id="rank-bonus" className="font-medium">{t('pages.ranks.bonus.title')}</h2>
      <p className="text-muted-foreground">{t('pages.ranks.bonus.intro')}</p>

      <div className="flex items-start gap-3">
        <Switch id="rank-daily" checked={st.dailyBonusHours > 0} onCheckedChange={(v) => set({ dailyBonusHours: v ? 0.5 : 0 })} aria-describedby="rank-daily-hint" />
        <div className="space-y-1">
          <Label htmlFor="rank-daily">{t('pages.ranks.bonus.daily')}</Label>
          <p id="rank-daily-hint" className="text-xs text-muted-foreground">{t('pages.ranks.bonus.dailyHint')}</p>
          {st.dailyBonusHours > 0 || Number.isNaN(st.dailyBonusHours) ? (
            <div className="w-40">
              <Label htmlFor="rank-daily-hours" className="text-xs">{t('pages.ranks.tiers.hours')}</Label>
              <Input id="rank-daily-hours" inputMode="decimal" value={shown(st.dailyBonusHours)} onChange={(e) => set({ dailyBonusHours: num(e.target.value) })} />
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex items-start gap-3">
        <Switch id="rank-streak" checked={st.streakDays > 0} onCheckedChange={(v) => set(v ? { streakDays: 7, streakBonusHours: 2 } : { streakDays: 0, streakBonusHours: 0 })} aria-describedby="rank-streak-hint" />
        <div className="space-y-1">
          <Label htmlFor="rank-streak">{t('pages.ranks.bonus.streak')}</Label>
          <p id="rank-streak-hint" className="text-xs text-muted-foreground">{t('pages.ranks.bonus.streakHint')}</p>
          {st.streakDays !== 0 && (
            <div className="flex flex-wrap gap-2">
              <div className="w-32">
                <Label htmlFor="rank-streak-days" className="text-xs">{t('pages.ranks.bonus.streakDays')}</Label>
                <Input id="rank-streak-days" type="number" min={1} max={RANK_LIMITS.streakDays[1]} step={1} value={shown(st.streakDays)} onChange={(e) => set({ streakDays: num(e.target.value) })} />
              </div>
              <div className="w-32">
                <Label htmlFor="rank-streak-hours" className="text-xs">{t('pages.ranks.tiers.hours')}</Label>
                <Input id="rank-streak-hours" inputMode="decimal" value={shown(st.streakBonusHours)} onChange={(e) => set({ streakBonusHours: num(e.target.value) })} />
              </div>
            </div>
          )}
        </div>
      </div>

      <div>
        <Label htmlFor="rank-cap" className="text-xs">{t('pages.ranks.bonus.cap')}</Label>
        <Input id="rank-cap" className="w-40" inputMode="decimal" value={shown(st.bonusCapHours)} onChange={(e) => set({ bonusCapHours: num(e.target.value) })} aria-describedby="rank-cap-hint" />
        <p id="rank-cap-hint" className="mt-1 text-xs text-muted-foreground">{t('pages.ranks.bonus.capHint')}</p>
      </div>

      <div className="space-y-2">
        <p className="font-medium">{t('pages.ranks.bonus.channels')}</p>
        <p className="text-xs text-muted-foreground">{t('pages.ranks.bonus.channelsHint')}</p>
        {st.channelMultipliers.map((m, i) => {
          const known = channels.some((c) => c.cid === m.channelId);
          return (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <div className="w-56 max-w-full">
                <Label htmlFor={`rank-ch-${i}`} className="text-xs">{t('pages.ranks.bonus.channel')}</Label>
                <Select value={m.channelId ? String(m.channelId) : undefined}
                  onValueChange={(v) => set({ channelMultipliers: st.channelMultipliers.map((x, j) => (j === i ? { ...x, channelId: Number(v) } : x)) })}>
                  <SelectTrigger id={`rank-ch-${i}`}><SelectValue placeholder={t('pages.ranks.bonus.pickChannel')} /></SelectTrigger>
                  <SelectContent>
                    {!known && m.channelId > 0 && <SelectItem value={String(m.channelId)}>{channelName(m.channelId)}</SelectItem>}
                    {channels.filter((c) => c.cid === m.channelId || !st.channelMultipliers.some((x) => x.channelId === c.cid)).map((c) => (
                      <SelectItem key={c.cid} value={String(c.cid)}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-24">
                <Label htmlFor={`rank-ch-f-${i}`} className="text-xs">{t('pages.ranks.multipliers.factor')}</Label>
                <Input id={`rank-ch-f-${i}`} inputMode="decimal" value={shown(m.factor)}
                  onChange={(e) => set({ channelMultipliers: st.channelMultipliers.map((x, j) => (j === i ? { ...x, factor: num(e.target.value) } : x)) })} />
              </div>
              <Button variant="ghost" size="icon" aria-label={t('pages.ranks.remove')} onClick={() => set({ channelMultipliers: st.channelMultipliers.filter((_, j) => j !== i) })}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          );
        })}
        <Button variant="outline" size="sm" onClick={() => set({ channelMultipliers: [...st.channelMultipliers, { channelId: 0, factor: 2 }] })}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />{t('pages.ranks.bonus.addChannel')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('pages.ranks.bonus.flowNote')}</p>
    </section>
  );
}
