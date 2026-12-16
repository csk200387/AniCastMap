import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, Flag, Loader2, RotateCcw, Send, X } from 'lucide-react';
import { useT } from '../../i18n/ui';
import { reportCharacterName, saveDevCharacterOverride } from '../../lib/characterNames';
import { defaultKoreanCharacterName, hasCharacterKoreanOverride } from '../../services/localize';
import { pickName, type CharacterRecord } from '../../types/contract';
import { Avatar } from '../nodes/Avatar';
import { cx } from '../nodes/nodeTheme';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50';

/* ------------------------------------------------------------------ */
/* Local Dev inline editor (`npm run dev` only)                        */
/* ------------------------------------------------------------------ */

export interface DevCharacterNameEditorProps {
  characters: readonly CharacterRecord[];
  isPhone?: boolean;
  onClose: () => void;
}

export function DevCharacterNameEditor({ characters, isPhone = false, onClose }: DevCharacterNameEditorProps) {
  const t = useT();
  const [idx, setIdx] = useState(0);
  const target = characters[idx] ?? characters[0];
  const currentKo = target ? pickName(target.name, 'ko') : '';
  const [value, setValue] = useState(currentKo);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue(currentKo);
    setError(null);
  }, [target?.id, currentKo]);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [target?.id]);

  if (!target) return null;
  const overridden = hasCharacterKoreanOverride(target.id);
  const defaultKo = defaultKoreanCharacterName(target.name, target.id);

  const commit = async (next: string | null) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await saveDevCharacterOverride(target.id, next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.nameEditFailed);
      setSaving(false);
    }
  };

  return (
    <div className="mt-1 flex flex-col gap-1.5 rounded-lg border border-[#7cf3ff]/30 bg-white/[0.04] p-2">
      {characters.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {characters.map((c, i) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setIdx(i)}
              className={cx(
                'cursor-pointer rounded-md border px-2 py-0.5 text-[11px] transition-colors',
                i === idx ? 'border-[#7cf3ff]/50 bg-[#7cf3ff]/12 text-white' : 'border-white/10 text-zinc-400 hover:text-white',
                FOCUS_RING,
              )}
            >
              {pickName(c.name, 'ko')}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          type="text"
          value={value}
          disabled={saving}
          maxLength={80}
          placeholder={t.nameEditPlaceholder}
          aria-label={t.nameEdit}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') {
              e.stopPropagation();
              onClose();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              const trimmed = value.trim();
              if (!trimmed || trimmed === currentKo) {
                onClose();
                return;
              }
              void commit(trimmed === defaultKo ? null : trimmed);
            }
          }}
          className={cx(
            'min-w-0 flex-1 rounded-md border border-white/15 bg-black/35 px-2 text-white placeholder:text-zinc-500 focus:border-[#7cf3ff]/60 focus:outline-none',
            isPhone ? 'h-10 text-[15px]' : 'h-7 text-[12px]',
          )}
        />
        <button
          type="button"
          disabled={saving || !value.trim()}
          onClick={() => {
            const trimmed = value.trim();
            if (!trimmed || trimmed === currentKo) {
              onClose();
              return;
            }
            void commit(trimmed === defaultKo ? null : trimmed);
          }}
          aria-label={t.nameEditSave}
          title={t.nameEditSave}
          className={cx(
            'flex shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#7cf3ff]/40 bg-[#7cf3ff]/15 text-[#7cf3ff] transition-colors hover:bg-[#7cf3ff]/25 disabled:cursor-not-allowed disabled:opacity-40',
            isPhone ? 'h-10 w-10' : 'h-7 w-7',
            FOCUS_RING,
          )}
        >
          {saving ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Check size={13} strokeWidth={2.4} aria-hidden="true" />}
        </button>
        {overridden && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void commit(null)}
            aria-label={t.nameEditReset}
            title={`${t.nameEditReset} (${defaultKo})`}
            className={cx(
              'flex shrink-0 cursor-pointer items-center justify-center rounded-md border border-white/12 text-zinc-400 transition-colors hover:border-white/30 hover:text-white disabled:opacity-40',
              isPhone ? 'h-10 w-10' : 'h-7 w-7',
              FOCUS_RING,
            )}
          >
            <RotateCcw size={12} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          aria-label={t.nameEditCancel}
          title={t.nameEditCancel}
          className={cx(
            'flex shrink-0 cursor-pointer items-center justify-center rounded-md border border-white/10 text-zinc-400 transition-colors hover:border-white/25 hover:text-white',
            isPhone ? 'h-10 w-10' : 'h-7 w-7',
            FOCUS_RING,
          )}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 text-[10.5px] text-zinc-500">
        <span className="truncate font-mono">
          #{target.id} · {target.name.native ?? target.name.full}
        </span>
        {overridden && <span className="shrink-0 text-zinc-400">기본: {defaultKo}</span>}
      </div>
      {error && (
        <p role="alert" className="flex items-center gap-1 text-[11px] text-rose-400">
          <AlertCircle size={11} className="shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Public User Report Modal (`POST /api/report-name` → GitHub Issue)   */
/* ------------------------------------------------------------------ */

export interface CharacterNameReportTarget {
  characters: readonly CharacterRecord[];
  animeId: number;
  animeTitle: string;
  animeColor: string;
}

export function CharacterNameReportModal({
  target,
  onClose,
}: {
  target: CharacterNameReportTarget | null;
  onClose: () => void;
}) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>{target && <ReportDialog key={`${target.animeId}:${target.characters.map((c) => c.id).join(',')}`} target={target} onClose={onClose} />}</AnimatePresence>,
    document.body,
  );
}

function ReportDialog({ target, onClose }: { target: CharacterNameReportTarget; onClose: () => void }) {
  const t = useT();
  const [idx, setIdx] = useState(0);
  const [suggestedKo, setSuggestedKo] = useState('');
  const [note, setNote] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [status, setStatus] = useState<'idle' | 'submitting' | 'done' | 'duplicate' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const character = target.characters[idx] ?? target.characters[0]!;
  const currentKo = pickName(character.name, 'ko');
  const original = [character.name.native, character.name.full].filter(Boolean).join(' · ');

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status === 'submitting') return;
    setStatus('submitting');
    setErrorMsg(null);
    try {
      const res = await reportCharacterName({
        characterId: character.id,
        animeId: target.animeId,
        animeTitle: target.animeTitle,
        currentKo,
        full: character.name.full,
        native: character.name.native,
        suggestedKo,
        note,
        website,
      });
      setStatus(res.deduplicated ? 'duplicate' : 'done');
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error && err.message ? err.message : t.nameReportFailed);
    }
  };

  const done = status === 'done' || status === 'duplicate';

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={t.nameReportTitle}
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
        className="sc-surface flex w-full max-w-[420px] flex-col overflow-hidden rounded-2xl outline-none"
      >
        <header className="flex items-center justify-between border-b border-white/8 px-4 py-3">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-white">
            <Flag size={14} className="text-[#7cf3ff]" aria-hidden="true" />
            {t.nameReportTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className={cx(
              'flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-zinc-400 hover:border-white/25 hover:text-white',
              FOCUS_RING,
            )}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="flex flex-col gap-3.5 p-4">
          {target.characters.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-zinc-400">{t.nameReportPickChar}</span>
              <div className="flex flex-wrap gap-1.5">
                {target.characters.map((c, i) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={done}
                    onClick={() => {
                      setIdx(i);
                      setStatus('idle');
                      setErrorMsg(null);
                    }}
                    className={cx(
                      'cursor-pointer rounded-full border px-2.5 py-1 text-[11.5px] transition-colors',
                      i === idx
                        ? 'border-white/40 bg-white/12 text-white'
                        : 'border-white/10 text-zinc-400 hover:border-white/25 hover:text-white',
                      FOCUS_RING,
                    )}
                  >
                    {pickName(c.name, 'ko')}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
            <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-white/15">
              <Avatar src={character.image} name={character.name.full} color={target.animeColor} alt={currentKo} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-white">{currentKo}</div>
              <div className="mt-0.5 truncate text-[11px] text-zinc-400">{original}</div>
              <div className="mt-0.5 truncate text-[10.5px] text-zinc-500">{target.animeTitle}</div>
            </div>
          </div>

          {done ? (
            <div className="flex flex-col items-center gap-3 py-3 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#7cf3ff]/35 bg-[#7cf3ff]/12 text-[#7cf3ff]">
                <Check size={18} strokeWidth={2.5} aria-hidden="true" />
              </div>
              <p className="text-[13px] leading-relaxed text-zinc-200">
                {status === 'duplicate' ? t.nameReportDuplicate : t.nameReportSuccess}
              </p>
              <button
                type="button"
                onClick={onClose}
                className={cx(
                  'mt-1 cursor-pointer rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-[12px] font-medium text-white transition-colors hover:bg-white/15',
                  FOCUS_RING,
                )}
              >
                {t.close}
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
              {/* Honeypot field for bots */}
              <input
                type="text"
                name="website"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="pointer-events-none fixed -left-[9999px] h-0 w-0 opacity-0"
              />

              <label className="flex flex-col gap-1.5">
                <span className="text-[11.5px] font-medium text-zinc-300">{t.nameReportSuggested}</span>
                <input
                  ref={inputRef}
                  type="text"
                  value={suggestedKo}
                  onChange={(e) => setSuggestedKo(e.target.value)}
                  maxLength={80}
                  placeholder={t.nameReportSuggestedPlaceholder}
                  className="h-9 rounded-lg border border-white/12 bg-white/[0.04] px-3 text-[13px] text-white placeholder:text-zinc-500 focus:border-white/35 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[11.5px] font-medium text-zinc-300">{t.nameReportNote}</span>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={240}
                  rows={2}
                  placeholder={t.nameReportNotePlaceholder}
                  className="resize-none rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-[12.5px] text-white placeholder:text-zinc-500 focus:border-white/35 focus:outline-none"
                />
              </label>

              <p className="text-[11px] leading-relaxed text-zinc-500">{t.nameReportHint}</p>

              {status === 'error' && (
                <p role="alert" className="flex items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-2 text-[11.5px] text-rose-300">
                  <AlertCircle size={13} className="shrink-0" aria-hidden="true" />
                  <span>{errorMsg ?? t.nameReportFailed}</span>
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className={cx(
                    'cursor-pointer rounded-xl border border-white/10 px-3.5 py-2 text-[12px] font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white',
                    FOCUS_RING,
                  )}
                >
                  {t.close}
                </button>
                <button
                  type="submit"
                  disabled={status === 'submitting'}
                  className={cx(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#7cf3ff]/40 bg-[#7cf3ff]/15 px-4 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-[#7cf3ff]/25 disabled:cursor-wait disabled:opacity-60',
                    FOCUS_RING,
                  )}
                >
                  {status === 'submitting' ? (
                    <>
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      {t.nameReportSubmitting}
                    </>
                  ) : (
                    <>
                      <Send size={13} aria-hidden="true" />
                      {t.nameReportSubmit}
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
