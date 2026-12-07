'use client';
import { ChartBarIcon, CheckIcon, ChevronDownIcon } from '@heroicons/react/24/outline'

/**
 * The numbers Home opens with, as one strip: the date range said once, and every cell the same
 * shape so they scan as a row. A section rather than a card, with no icons or descriptions: a heading
 * and alignment group the numbers without boxes, rules and hairlines around them. Each cell is
 * itself the link to its detail page.
 */
import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Delta } from '@/components/ui/delta';
import { InfoTip } from '@/components/ui/info-tip';
import { Stat, StatGroup } from '@/components/ui/stat';
import { menuItem, optionIndicator } from '@/components/ui/menu-styles';
import { HOME_RANGES, type HomeRange } from '@/lib/home/range';
import { cn } from '@/lib/utils';

export interface HomeStat {
  /**
   * What this number is, said in full.
   *
   * The cards carried the section in their title ("Organic Traffic" over Impressions and Clicks)
   * and it was lost when they went: "Impressions" alone could be any of three things this product
   * measures. It came back briefly as a small uppercase group above each label, which put three
   * sizes of text in a cell holding one number and repeated "AI TRAFFIC" and "ORGANIC SEARCH"
   * twice each. So the label carries it instead: "Search impressions", not "ORGANIC SEARCH /
   * Impressions". One line, and the cell is a label and a number again.
   */
  label: string;
  /**
   * What the number actually counts, for the info tooltip.
   *
   * Every one of these five is a measurement with a boundary that is not obvious from a
   * two-word label: "AI referral traffic" counts only people who arrived from an AI assistant
   * and nobody else, and the organic pair comes from Search Console, which reports two days
   * behind. A label cannot carry that and a dashboard that never says it invites people to
   * quote the number for something it does not mean.
   */
  hint: string;
  /** Already formatted. Null means the source behind it is not connected yet, or has no data yet. */
  value: string | null;
  /** Shown in place of "Set it up" when the source is set up but has nothing to count yet. */
  pending?: string;
  /** Percent change over the window. Undefined where the source has no comparison to make. */
  change?: number;
  href: string;
}

const RANGE_LABEL: Record<HomeRange, string> = {
  7: 'Last 7 days',
  30: 'Last 30 days',
  90: 'Last 90 days',
};

/**
 * The window picker.
 *
 * Shaped as quiet text with a chevron rather than as a bordered select, because it replaced a
 * label: it has to go on reading as the caption that qualifies the numbers rather than become the
 * loudest control on the panel.
 *
 * `onOpen` fires on hover and on the menu opening, never on an option being clicked. That is where
 * the speed comes from. Warm, the analytics endpoint still answers in ~600ms: the payload is 0.6KB,
 * so that is auth plus a Redis round trip, a floor no amount of tuning moves much. Starting the
 * fetch when the pointer arrives buys most of it back before there is anything to wait for.
 * Fetching all three on page load would instead compute three windows on every visit to serve the
 * one nearly everybody keeps.
 */
function RangePicker({ range, onChange, onOpen }: {
  range: HomeRange;
  onChange: (r: HomeRange) => void;
  onOpen: () => void;
}) {
  /* Controlled, so choosing an option closes the menu. Left uncontrolled it stayed open over the
     numbers it had just changed, and the next click went to dismissing it rather than to the page. */
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) onOpen(); }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" onPointerEnter={onOpen} onFocus={onOpen}>
          {RANGE_LABEL[range]}
          <ChevronDownIcon />
        </Button>
      </PopoverTrigger>
      {/* No auto-focus: the menu opens with the mouse, and Radix focusing its first item drew a
          ring around "Last 7 days" that read as the current selection rather than as a cursor. */}
      <PopoverContent align="end" className="w-40 p-1" onOpenAutoFocus={(e) => e.preventDefault()}>
        {HOME_RANGES.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => { onChange(r); setOpen(false); }}
            className={cn(menuItem({ kind: 'option' }), 'w-full text-left hover:bg-accent')}
          >
            {RANGE_LABEL[r]}
            {r === range && <span className={optionIndicator}><CheckIcon /></span>}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function HomeStats({
  stats, loading, refreshing, range, onRangeChange, onRangeMenuOpen, className,
}: {
  stats: HomeStat[];
  /** Nothing to show yet: the cells are skeletons. */
  loading?: boolean;
  /**
   * A window is on its way and the tab has never seen it.
   *
   * The labels stay and only the values go to skeletons. Dimming the previous window's numbers was
   * tried first and is worse: a stale number at half opacity is still a readable number, and
   * "314" sitting under "Last 7 days" for half a second is a wrong answer, not a loading state.
   * A skeleton cannot be misread.
   *
   * It is only ever true for a window with nothing cached. A prefetched one arrives in under
   * 100ms with no intermediate state at all.
   */
  refreshing?: boolean;
  range: HomeRange;
  onRangeChange: (r: HomeRange) => void;
  onRangeMenuOpen: () => void;
  className?: string;
}) {
  return (
    <Card className={cn('overflow-hidden', className)}>
      {/* The window is named once, in the bar, opposite the title, so it reads as the caption
          qualifying every number below rather than as a control on one of them. */}
      <CardHeader bar actions={<RangePicker range={range} onChange={onRangeChange} onOpen={onRangeMenuOpen} />}>
        <CardTitle icon={ChartBarIcon}>Performance snapshot</CardTitle>
      </CardHeader>

      {/* One row of equal cells, held together by alignment rather than by a grid of rules. Each
          cell goes where its card went; clicking anywhere navigates, clicking the (i) does not. */}
      <StatGroup columns={5} variant="plain" className="p-1">
        {stats.map((stat) => (
          <Stat
            key={stat.label}
            href={stat.href}
            label={stat.label}
            info={
              // What the percentage is measured against; it follows the picker, so it stays true.
              <InfoTip label={`What ${stat.label} measures`} note={`Compared with the previous ${range} days.`}>
                {stat.hint}
              </InfoTip>
            }
            loading={loading || refreshing}
            // Null is not "0": a source nobody has connected has no number.
            value={stat.value}
            delta={stat.value === null
              // A bare verb ("Configure") says nothing about what happens next; this says it acts
              // on the cell it sits in, and the cell is the link.
              ? <span className="text-xs font-medium text-interactive group-hover:underline">{stat.pending ?? 'Set it up'}</span>
              : <Delta value={stat.change} suffix="%" decimals={1} showFlat />}
          />
        ))}
      </StatGroup>
    </Card>
  );
}
