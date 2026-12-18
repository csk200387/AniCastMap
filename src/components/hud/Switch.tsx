import { cx } from '../nodes/nodeTheme';

/** Restrained archival ON/OFF toggle: single muted accent when on, soft graphite when off. */
export function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'relative h-4 w-7 shrink-0 rounded-full transition-colors duration-200',
        on ? 'bg-[var(--accent)]' : 'bg-white/[0.12]',
      )}
    >
      <span
        className={cx(
          'absolute top-[2px] h-3 w-3 rounded-full transition-all duration-200',
          on ? 'left-[14px] bg-[#0b0b0c]' : 'left-[2px] bg-[#a1a1aa]',
        )}
      />
    </span>
  );
}
