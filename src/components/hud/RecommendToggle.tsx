import { memo } from 'react';
import { Loader2 } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { Switch } from './Switch';

/** ON/OFF switch for "main-role recommendation expansion" of the selected voice actor. */
export const RecommendToggle = memo(function RecommendToggle({ variant }: { variant: 'hud' | 'inspector' }) {
  const t = useT();
  const enabled = useGraphStore((s) => s.recommendEnabled);
  const setEnabled = useGraphStore((s) => s.setRecommendEnabled);
  const status = useGraphStore((s) => s.recommendations?.status);

  const note =
    !enabled ? null
    : status === 'loading' ? t.recLoading
    : status === 'empty' ? t.recEmpty
    : status === 'error' ? t.recError
    : null;

  const sw = <Switch on={enabled} />;

  if (variant === 'hud') {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        onClick={() => setEnabled(!enabled)}
        className="sc-surface pointer-events-auto flex cursor-pointer items-center gap-2.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-[#e4e4e7] transition-colors hover:text-[#f4f4f5] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
      >
        {sw}
        <span>{t.recToggle}</span>
        {enabled && status === 'loading' && <Loader2 size={12} className="animate-spin text-[#a1a1aa]" aria-hidden="true" />}
        {note && status !== 'loading' && <span className="text-[11px] font-normal text-[#71717a]">{note}</span>}
      </button>
    );
  }

  return (
    <div className="pt-1">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        onClick={() => setEnabled(!enabled)}
        className="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
      >
        <span className="min-w-0">
          <span className="block text-[12.5px] font-medium text-[#e4e4e7] group-hover:text-[#f4f4f5]">{t.recToggle}</span>
          <span className="mt-0.5 block text-[11px] leading-[15px] text-[#71717a]">{t.recToggleHint}</span>
        </span>
        {sw}
      </button>
      {note && (
        <p className="mt-1 flex items-center gap-1.5 text-[11px] text-[#a1a1aa]">
          {status === 'loading' && <Loader2 size={11} className="animate-spin text-[var(--accent)]" aria-hidden="true" />}
          {note}
        </p>
      )}
    </div>
  );
});
