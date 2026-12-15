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
    <div className="sc-surface fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[70] mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-2.5 rounded-xl py-2 pr-1 pl-2 shadow-lg">
      <div className="relative h-11 w-8 shrink-0 overflow-hidden rounded-md border border-white/15">
        <Avatar src={record.coverImage} name={record.title.romaji} color={record.color} alt="" />
        <span className="absolute inset-x-0 bottom-0 h-[2px]" style={{ background: record.color }} aria-hidden="true" />
        {loading && <span className="sc-loading-strip absolute inset-x-0 top-0 h-[2px]" aria-hidden="true" />}
      </div>
      <div role="status" className="min-w-0 text-xs">
        <div className="truncate font-semibold">{title}</div>
        <div className="mt-0.5 flex items-center gap-1 text-zinc-300">
          {loading ? (
            <Loader2 size={12} className="shrink-0 animate-spin text-[#7cf3ff] motion-reduce:animate-none" aria-hidden="true" />
          ) : failed ? (
            <AlertCircle size={12} className="shrink-0 text-amber-300" aria-hidden="true" />
          ) : linked ? (
            <Check size={12} className="shrink-0 text-[#7cf3ff]" aria-hidden="true" />
          ) : null}
          <span className="truncate">{loading ? t.loadingCast : failed ? t.castUnavailable : linked ? t.addedLinked(linked) : t.noCastLinks}</span>
        </div>
      </div>
      <button type="button" onClick={() => { removeWatchedAnime(record.id); dismiss(); }} className="min-h-11 shrink-0 px-2 text-sm underline">{t.undo}</button>
      <button type="button" onClick={dismiss} aria-label={t.close} className="grid size-11 shrink-0 place-items-center"><X size={15} /></button>
    </div>
  );
}
