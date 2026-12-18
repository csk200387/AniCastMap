import { memo } from 'react';
import { setGraphFilter } from '../../lib/rebuildGraph';
import { useGraphStore } from '../../store/useGraphStore';
import { useT } from '../../i18n/ui';
import { Switch } from './Switch';

/** Graph filters shown inside the slim HUD's filter popover. */
export const FilterToggles = memo(function FilterToggles() {
  const t = useT();
  const showSupporting = useGraphStore((s) => s.showSupportingRoles);
  const includeSub = useGraphStore((s) => s.includeSubVoiceActors);
  const bridgesOnly = useGraphStore((s) => s.bridgesOnly);
  const showNameLabels = useGraphStore((s) => s.showNameLabels);
  const setShowNameLabels = useGraphStore((s) => s.setShowNameLabels);

  const items = [
    { key: 'supporting', label: t.filterSupporting, tip: t.filterSupportingTip, on: showSupporting, flip: () => setGraphFilter({ showSupportingRoles: !showSupporting }) },
    { key: 'sub', label: t.filterSub, tip: t.filterSubTip, on: includeSub, flip: () => setGraphFilter({ includeSubVoiceActors: !includeSub }) },
    { key: 'bridges', label: t.filterBridges, tip: t.filterBridgesTip, on: bridgesOnly, flip: () => setGraphFilter({ bridgesOnly: !bridgesOnly }) },
    { key: 'labels', label: t.filterNameLabels, tip: t.filterNameLabelsTip, on: showNameLabels, flip: () => setShowNameLabels(!showNameLabels) },
  ];

  return (
    <div className="flex flex-col gap-0.5" role="group" aria-label={t.filterGroup}>
      <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-[#71717a]">{t.filterGroup}</div>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="switch"
          aria-checked={item.on}
          title={item.tip}
          onClick={item.flip}
          className="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-medium text-[#e4e4e7] group-hover:text-[#f4f4f5]">{item.label}</span>
            <span className="mt-0.5 block truncate text-[10.5px] leading-[14px] text-[#71717a]">{item.tip}</span>
          </span>
          <Switch on={item.on} />
        </button>
      ))}
    </div>
  );
});
