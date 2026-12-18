import { AlertCircle, Check, Loader2, X } from 'lucide-react';
import { useT } from '../../i18n/ui';
import { removeWatchedAnime } from '../../lib/addAnime';
import { useGraphStore } from '../../store/useGraphStore';
import { animeNodeId, pickTitle } from '../../types/contract';
import { Avatar } from '../nodes/Avatar';

export function AdditionNotice() {
  const t = useT();
  const notice = useGraphStore((s) => s.additionNotice);
  const visible = useGraphStore((s) => !!s.graph && !!notice && s.watchedAnime.includes(notice.record));
  const loading = useGraphStore((s) => !!notice && s.addingAnimeIds.has(notice.requestId));
  const failed = useGraphStore((s) => !!notice && s.addErrors.has(notice.requestId));
  /** Voice actors linked to the anime hub on the map. */
  const linked = useGraphStore((s) => (notice ? (s.graph?.neighbors.get(animeNodeId(notice.record.id))?.size ?? 0) : 0));
  const locale = useGraphStore((s) => s.locale);
  if (!notice || !visible) return null;
  const dismiss = () => useGraphStore.setState({ additionNotice: null });
  const { record } = notice;
  const title = pickTitle(record.title, locale);
  return (
    <div className="sc-surface fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[70] mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-3 rounded-xl py-2 pr-1.5 pl-2.5">
      <div className="relative h-10 w-7 shrink-0 overflow-hidden rounded-[5px]">
        <Avatar src={record.coverImage} name={record.title.romaji} color={record.color} alt="" />
        {loading && <span className="sc-loading-strip absolute inset-x-0 top-0 h-[2px]" aria-hidden="true" />}
      </div>
      <div role="status" className="min-w-0 text-xs">
        <div className="truncate font-medium text-[#f4f4f5]">{title}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#a1a1aa]">
          {loading ? (
            <Loader2 size={11} className="shrink-0 animate-spin text-[var(--accent)] motion-reduce:animate-none" aria-hidden="true" />
          ) : failed ? (
            <AlertCircle size={11} className="shrink-0 text-[#d4a373]" aria-hidden="true" />
          ) : linked ? (
            <Check size={11} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          ) : null}
          <span className="truncate">{loading ? t.loadingCast : failed ? t.castUnavailable : linked ? t.addedLinked(linked) : t.noCastLinks}</span>
        </div>
      </div>
      <button
        type="button"
        onClick={() => { removeWatchedAnime(record.id); dismiss(); }}
        className="min-h-9 shrink-0 cursor-pointer rounded-md px-2 text-[12px] font-medium text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5]"
      >
        {t.undo}
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t.close}
        className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-[#71717a] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5]"
      >
        <X size={14} />
      </button>
    </div>
  );
}
