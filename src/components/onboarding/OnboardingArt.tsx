'use client';

/**
 * The picture beside every onboarding step: what the person's answers are building, drawn from what
 * they entered. Each step has its own drawing, made from the app's own primitives and tokens on the
 * `sweep` surface, so there is no image to ship; adding a step is one entry in ART. Presentational:
 * it never fetches or writes, and every field is optional (a placeholder stands in until it exists).
 */

import * as React from 'react';
import { CheckCircleIcon } from '@heroicons/react/24/solid';
import {
  GlobeAltIcon, FlagIcon, LanguageIcon, ChartBarIcon, ArrowTrendingUpIcon,
  SparklesIcon, BoltIcon, MagnifyingGlassIcon, BuildingOffice2Icon,
} from '@heroicons/react/24/outline';
import { type IconComponent } from '@/components/icons';
import { Sweep } from '@/components/ui/sweep';
import { OpenAILogo, AnthropicLogo, GeminiLogo, PerplexityLogo } from '@/components/ui/provider-logos';
import { cn } from '@/lib/utils';

export type OnboardingArtContext = {
  /** An agency is setting up a client's workspace, so the card has to name both. */
  userType?: 'brand' | 'agency';
  agencyName?: string;
  agencyWebsite?: string;
  companyName?: string;
  companyUrl?: string;
  faviconUrl?: string | null;
  gscConnected?: boolean;
  /** Country code or label, already resolved for display. */
  market?: string;
  language?: string;
  topicCount?: number;
  promptCount?: number;
  competitors?: { name?: string; domain?: string }[];
  planName?: string | null;
  trialDays?: number;
};

// primitives

/**
 * The app behind the card: rows of grey bars standing in for a sidebar and a list.
 *
 * Deliberately unreadable. Its whole job is to say "this lands somewhere real" and to give the
 * card in front of it something to sit on, so it is built from widths and gaps and carries no
 * text that anybody could try to read or that we would have to translate.
 */
/** A placeholder bar, in the grey Skeleton is drawn in. Sized by the caller. */
function Bar({ w, h = 2, className }: { w?: number | string; h?: number; className?: string }) {
  return <div className={cn('rounded bg-selected', className)} style={{ width: w, height: h }} />;
}

/**
 * A faint word. A few of these are what stop the mock reading as a loading state.
 *
 * A block, not a span, and that is load-bearing: Tailwind v4's `space-y` puts its margin on the
 * element itself, and vertical margin does nothing on an inline box. As a span the group label sat
 * flush against the first nav row with no gap at all.
 */
function Word({ children }: { children: React.ReactNode }) {
  return <span className="block text-2xs text-muted-foreground">{children}</span>;
}

/**
 * The app behind the card.
 *
 * Shaped like the product rather than like a loading state: a workspace row and two labelled nav
 * groups on the left, then a row of metric tiles, a chart and a list of rows. Earlier it was one
 * column of identical bars beside another column of identical bars, which says "something is
 * loading" and nothing about what the thing being set up actually does. A handful of real words
 * carry the rest: with none at all it reads as a skeleton, and with many it becomes a screen
 * someone tries to read instead of the card in front of it.
 */
function GhostApp() {
  return (
    /*
     * Opaque, and leaving the frame. Translucent would make the panel look like a glass effect
     * rather than like the product, and the colour behind it would muddy the rows. It is the app, so it is the app's white.
     *
     * Inset at the top and left, running off the right, and sitting ON the bottom edge: a
     * rectangle floating in the middle of a panel reads as a picture OF the app, while one leaving
     * the frame reads as the app itself. Square corners and no border where it meets the bottom,
     * because an edge and a shadow there would draw a line across the foot of the dialog.
     *
     * The inset at the TOP is what leaves the gradient a corner to sit in; see the panel below.
     */
    <div className="absolute top-24 -right-14 bottom-0 left-20 overflow-hidden rounded-t-2xl border border-b-0 border-border bg-background shadow-dialog">
      <div className="flex h-full">
        {/* A column, with its footer pushed to the bottom. Without one the nav ran out a third of
            the way down and left 300px of white, which reads as a fault rather than as a sidebar;
            the real one carries the meters and the account row down there. */}
        <div className="flex w-40 shrink-0 flex-col gap-4 border-r border-border p-3">
          <div className="flex items-center gap-2">
            <div className="size-6 shrink-0 rounded-md bg-selected" />
            <Bar w={58} h={7} />
          </div>
          {[['Analytics', [64, 48, 72, 52]], ['Content', [56, 68, 44]], ['Agents', [60, 46, 70]]].map(([label, rows]) => (
            <div key={label as string} className="space-y-2.5">
              <Word>{label as string}</Word>
              {(rows as number[]).map((w, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="size-3 shrink-0 rounded bg-selected" />
                  <Bar w={w} />
                </div>
              ))}
            </div>
          ))}

          <div className="mt-auto space-y-2.5">
            {[[64, 40], [52, 34]].map(([a, b], i) => (
              <div key={i} className="flex items-center gap-2">
                <div className="size-4 shrink-0 rounded-full bg-selected" />
                <div className="space-y-1">
                  <Bar w={a} />
                  <Bar w={b} />
                </div>
              </div>
            ))}
            <div className="flex items-center gap-2 border-t border-border pt-2.5">
              <div className="size-5 shrink-0 rounded-full bg-selected" />
              <Bar w={62} />
            </div>
          </div>
        </div>

        <div className="flex-1 space-y-3 p-3.5">
          <div className="flex items-center justify-between">
            <Bar w={88} h={8} />
            <Bar w={52} h={18} className="rounded-md" />
          </div>

          {/* Three metric tiles: a label, the number, and a line that moved. */}
          <div className="grid grid-cols-3 gap-2">
            {[[34, 8], [26, 5], [30, 7]].map(([n, pts], i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border p-2.5">
                <Bar w={38} />
                <Bar w={n} h={10} />
                <svg viewBox="0 0 60 16" className="h-3 w-full" preserveAspectRatio="none" aria-hidden>
                  <polyline
                    points={Array.from({ length: pts as number }, (_, k) => `${(k / ((pts as number) - 1)) * 60},${14 - ((k * 5 + i * 3) % 11)}`).join(' ')}
                    fill="none" stroke="var(--color-selected)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                  />
                </svg>
              </div>
            ))}
          </div>

          {/* The chart. Bars of different heights are the cheapest thing that reads as data. */}
          <div className="space-y-2.5 rounded-lg border border-border p-2.5">
            <Bar w={64} />
            <div className="flex h-16 items-end gap-1.5">
              {[38, 62, 45, 80, 55, 92, 48, 70, 58, 86, 41, 66].map((h, i) => (
                <div key={i} className="flex-1 rounded-sm bg-selected" style={{ height: `${h}%` }} />
              ))}
            </div>
          </div>

          {/* A worklist under it, the shape every board in the product takes. */}
          <div className="space-y-2">
            {/* More rows than fit. The mock is clipped, so a list that ends halfway down leaves a
                white void and reads as broken, while one running past the edge reads as a list. */}
            {[[104, 58], [86, 44], [118, 62], [92, 50], [110, 54], [80, 66], [124, 48], [96, 52], [114, 60]].map(([a, b], i) => (
              <div key={i} className="flex items-center gap-2.5 rounded-lg border border-border p-2.5">
                <div className="size-5 shrink-0 rounded bg-selected" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Bar w={a} />
                  <Bar w={b} />
                </div>
                <Bar w={30} h={12} className="rounded-md" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The card in front.
 *
 * A black edge, not the hairline every other surface wears. It is sitting ON another white surface
 * and half of it hangs off that surface onto the canvas, so a `border-border` hairline left it
 * reading as one more panel inside the app instead of as the thing being pulled out and shown.
 */
function PreviewCard({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'relative w-[19rem] rounded-2xl border border-foreground bg-background p-5 shadow-dialog',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A labelled value inside the card: icon and name on the left, the answer on the right. */
function CardRow({ icon: Icon, label, value, muted }: {
  icon: IconComponent;
  label: string;
  value?: React.ReactNode;
  /** No answer yet: the row still holds its place, in grey, rather than disappearing. */
  muted?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="flex min-w-0 items-center gap-2 text-sm text-foreground-secondary">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
      </span>
      <span className={cn('shrink-0 truncate text-sm', muted ? 'text-muted-foreground' : 'font-medium text-foreground')}>
        {value ?? 'Pending'}
      </span>
    </div>
  );
}

/** The brand block every card after the brand step opens with: mark, name, domain. */
function BrandHead({ ctx }: { ctx: OnboardingArtContext }) {
  const domain = (ctx.companyUrl || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  return (
    <div className="mb-4">
      <div className="flex size-10 items-center justify-center overflow-hidden rounded-xl border border-border bg-subtle">
        {ctx.faviconUrl
          ? <img src={ctx.faviconUrl} alt="" className="size-5" />
          : <GlobeAltIcon className="size-5 text-muted-foreground" />}
      </div>
      <p className="mt-3 truncate text-base font-medium text-foreground">
        {ctx.companyName || 'Your brand'}
      </p>
      {domain
        ? <p className="mt-0.5 flex items-center gap-1.5 truncate text-sm text-interactive"><GlobeAltIcon className="size-3.5 shrink-0" />{domain}</p>
        : <p className="mt-0.5 text-sm text-muted-foreground">yourdomain.com</p>}
    </div>
  );
}

/** One checked line in a list: the shape a "we found these for you" result takes. */
function CheckLine({ children, done = true }: { children: React.ReactNode; done?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 py-1.5">
      {done
        ? <CheckCircleIcon className="size-4 shrink-0 text-interactive" />
        : <span className="size-4 shrink-0 rounded-full border border-border-strong" />}
      <span className="min-w-0 truncate text-sm text-foreground">{children}</span>
    </div>
  );
}

// compositions

/** A composition with nothing behind it: centred on the well, for the steps without the mock. */
function Stage({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 p-10">{children}</div>;
}

/**
 * A wireframe globe with a pin in it.
 *
 * Drawn rather than mapped: a real map of the world is a lot of path data to ship, it invites
 * somebody to check whether their country is the right shape, and it has borders in it, which is a
 * political argument this panel does not need to have. A globe says "which market" on its own.
 *
 * Large, and the meridians are half-ellipse ARCS rather than full ellipses. At 176px with ellipses
 * it read as a wireframe ball dropped in the middle of a 600px panel: too small to be the subject,
 * and with the back of the sphere showing through the front, which is what stopped it reading as a
 * globe at all. Only the near face is drawn now.
 */
function Globe() {
  const R = 150;
  return (
    <svg viewBox="0 0 360 360" className="size-80 text-border-strong" aria-hidden>
      <circle cx="180" cy="180" r={R} fill="var(--color-background)" stroke="currentColor" strokeWidth="1.5" />
      {[-96, -50, 0, 50, 96].map((dy) => (
        <ellipse
          key={dy}
          cx="180" cy={180 + dy}
          rx={Math.sqrt(Math.max(R * R - dy * dy, 0))} ry={Math.abs(dy) * 0.28 + 6}
          fill="none" stroke="currentColor" strokeWidth="1" opacity="0.7"
        />
      ))}
      {[0.3, 0.65, 1].map((k) => (
        <React.Fragment key={k}>
          <path d={`M180 ${180 - R} A ${R * k} ${R} 0 0 0 180 ${180 + R}`} fill="none" stroke="currentColor" strokeWidth="1" opacity="0.7" />
          <path d={`M180 ${180 - R} A ${R * k} ${R} 0 0 1 180 ${180 + R}`} fill="none" stroke="currentColor" strokeWidth="1" opacity="0.7" />
        </React.Fragment>
      ))}
      {/* The pin. Not at real coordinates: it marks "somewhere", not a latitude. */}
      <circle cx="238" cy="112" r="30" className="text-interactive" fill="currentColor" opacity="0.12" />
      <circle cx="238" cy="112" r="15" className="text-interactive" fill="currentColor" opacity="0.22" />
      <circle cx="238" cy="112" r="7" className="text-interactive" fill="currentColor" />
    </svg>
  );
}

/**
 * One row in a ranking: a mark, who, and a bar as long as their share.
 *
 * No percentage. This panel shows the SHAPE of the answer, and a made-up "74%" printed beside a
 * real competitor's name is a number somebody remembers and then finds contradicted by their own
 * dashboard a week later. Lengths say "you against them" without claiming anything.
 */
function RankRow({ name, width, own, favicon }: { name: string; width: number; own?: boolean; favicon?: string | null }) {
  return (
    <div className="flex items-center gap-3">
      {/*
        * A favicon never sits on a fill: on a solid black tile it loses its colour and picks up an
        * outline it does not own. The tile is light whenever it holds a picture; the black fill is
        * only for the initial-letter fallback, where it is a shape rather than somebody's mark.
        */}
      <span className={cn(
        'flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border text-2xs font-medium',
        favicon ? 'border-border bg-background'
          : own ? 'border-foreground bg-foreground text-inverse-foreground'
          : 'border-border bg-subtle text-muted-foreground',
      )}>
        {favicon ? <img src={favicon} alt="" className="size-4" /> : name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <span className={cn('block truncate text-xm', own ? 'font-medium text-foreground' : 'text-foreground-secondary')}>{name}</span>
        <div className="h-1.5 overflow-hidden rounded-full bg-selected">
          <div className={cn('h-full rounded-full', own ? 'bg-foreground' : 'bg-border-strong')} style={{ width: `${width}%` }} />
        </div>
      </div>
    </div>
  );
}

// per step

/*
 * One entry per step key (community-steps.tsx and ee/onboarding.ts). A step with no entry renders the well
 * alone rather than throwing, so adding a step to the flow never breaks this panel.
 */
const ART: Record<string, (ctx: OnboardingArtContext) => React.ReactNode> = {
  /*
   * The workspace forming. This is the only step that shows the app itself, because it is the one
   * that creates the thing: the card is lifted out of the product it is about to be part of.
   */
  brand_website: (ctx) => (
    <>
      <GhostApp />
      <div className="absolute top-28 left-6">
        <PreviewCard>
          <BrandHead ctx={ctx} />
          <div className="border-t border-border pt-2">
            {/* An agency is setting this up for a client, so the card names both: the workspace is
                the client's, and the row above says whose desk it was made from. */}
            {ctx.userType === 'agency' && (
              <CardRow icon={BuildingOffice2Icon} label="Agency" value={ctx.agencyName || undefined} muted={!ctx.agencyName} />
            )}
            <CardRow icon={MagnifyingGlassIcon} label="Search Console" value={ctx.gscConnected ? 'Connected' : undefined} muted={!ctx.gscConnected} />
            <CardRow icon={SparklesIcon} label="AI visibility" value="Ready to track" muted />
          </div>
        </PreviewCard>
      </div>
    </>
  ),

  /* Where and in what language, so: a globe, and the two answers under it. */
  market_language: (ctx) => (
    <Stage>
      {/* The card straddles the globe's lower edge, the way the workspace card straddles the mock:
          one element over another reads as composed, two stacked read as a list. */}
      <div className="flex flex-col items-center">
        <Globe />
        <div className="-mt-12 w-72 rounded-2xl border border-foreground bg-background p-4 shadow-dialog">
          <CardRow icon={FlagIcon} label="Market" value={ctx.market} muted={!ctx.market} />
          <CardRow icon={LanguageIcon} label="Language" value={ctx.language} muted={!ctx.language} />
        </div>
      </div>
    </Stage>
  ),

  /*
   * Nothing typed here shows up in the workspace, so this step shows the setup so far instead. It
   * is the one that would otherwise be a form with a blank wall beside it, and the flow is nearly
   * done, which is worth saying at the point somebody is most likely to wonder how much is left.
   */
  discovery: (ctx) => (
    <Stage>
      <div className="w-80 rounded-2xl border border-foreground bg-background p-5 shadow-dialog">
        <p className="mb-1 text-sm font-medium text-foreground">{ctx.companyName || 'Your workspace'}</p>
        <p className="mb-4 text-xs text-muted-foreground">Setting up</p>
        <div className="space-y-0.5">
          <CheckLine>Brand and website</CheckLine>
          <CheckLine>Market and language</CheckLine>
          <CheckLine done={false}>Topics and prompts</CheckLine>
          <CheckLine done={false}>Competitors</CheckLine>
        </div>
      </div>
    </Stage>
  ),

  /*
   * What tracking produces: the engines it asks, and a stacked column per day of how much of the
   * answer is yours. The step's own screen is already a list of prompts, so the panel shows the
   * measurement rather than repeating the input.
   */
  topics: (ctx) => {
    const ENGINES: [React.ComponentType<{ className?: string }>, string][] = [
      [OpenAILogo, 'ChatGPT'], [AnthropicLogo, 'Claude'], [PerplexityLogo, 'Perplexity'], [GeminiLogo, 'Gemini'],
    ];
    /* Twelve days of a stacked column: your share on top, the rest of the answer beneath it, in
       the sequential blue ramp (--chart-seq-1/3/5), which is the palette the chart spec names for
       a single measure split into parts. Black and two greys read as chrome rather than as data.
       The numbers are shape, not data: the chart is a fixed pattern and claims nothing. */
    const DAYS = [
      [46, 30, 24], [52, 26, 22], [44, 34, 22], [58, 24, 18], [50, 30, 20], [62, 22, 16],
      [55, 27, 18], [68, 20, 12], [60, 25, 15], [72, 18, 10], [66, 22, 12], [78, 14, 8],
    ];
    return (
      <Stage>
        {/*
          * The engines, then what the tracking produces. No prompt text and no answer mock any
          * more: the step's own screen is a list of prompts, and repeating one beside it said the
          * same thing twice while leaving the actual point, that this is measured every day and
          * moves, undrawn.
          */}
        <div className="flex items-center gap-2">
          {ENGINES.map(([Logo, name]) => (
            <span key={name} className="flex items-center gap-1.5 rounded-full border border-border bg-background py-1 pr-2.5 pl-2 text-2xs text-foreground-secondary shadow-control">
              <Logo className="size-3.5" />
              {name}
            </span>
          ))}
        </div>

        <div className="w-full max-w-sm rounded-2xl border border-foreground bg-background p-5 shadow-dialog">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">AI visibility performance</p>
              <p className="mt-0.5 truncate text-2xs text-muted-foreground">{ctx.companyName || 'Your brand'}</p>
            </div>
            <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-2xs text-foreground-secondary">Checked daily</span>
          </div>

          {/* The columns take h-full, not auto. `items-end` left each one sized by its content, so
              the segments' percentage heights resolved against zero and the chart drew nothing. */}
          <div className="flex h-44 items-stretch gap-1.5">
            {DAYS.map((col, i) => (
              <div key={i} className="flex h-full flex-1 flex-col justify-end gap-px">
                <div className="rounded-t-sm bg-chart-seq-1" style={{ height: `${col[0]}%` }} />
                <div className="bg-chart-seq-3" style={{ height: `${col[1]}%` }} />
                <div className="rounded-b-sm bg-chart-seq-5" style={{ height: `${col[2]}%` }} />
              </div>
            ))}
          </div>

          {/* A legend, not a spinner. The spinner said "working" on a panel that is not working on
              anything, and it sat under a chart whose three bands were otherwise unexplained. This
              says what the stack is made of, which is the one thing the drawing needed. */}
          <div className="mt-4 flex items-center gap-4 border-t border-border pt-3">
            {[['bg-chart-seq-1', 'Your brand'], ['bg-chart-seq-3', 'Competitors'], ['bg-chart-seq-5', 'Others']].map(([tone, label]) => (
              <span key={label} className="flex items-center gap-1.5 text-2xs text-foreground-secondary">
                <span className={cn('size-2 rounded-xs', tone)} />
                {label}
              </span>
            ))}
          </div>
        </div>
      </Stage>
    );
  },

  competitors: (ctx) => {
    const named = (ctx.competitors ?? []).map((c) => c.name || c.domain).filter(Boolean) as string[];
    const rivals = named.length ? named.slice(0, 4) : ['Competitor one', 'Competitor two', 'Competitor three', 'Competitor four'];
    const widths = [74, 58, 41, 29];
    /* A rising line for the small card. Shape, not data, like the bars on the previous step. */
    const TREND = [26, 22, 34, 30, 44, 38, 52, 48, 62, 58, 71, 80];
    return (
      <Stage>
        {/*
          * Two drawings, one lying on the other: the ranking, and a small card of the brand's own
          * line over time tucked into its corner. A single centred card was the same object the
          * three steps before it use, in the same place, and by the fifth screen that stops being
          * looked at. Two layers also say the two things this step is for at once: where you stand
          * against them, and which way that is going.
          */}
        <div className="relative">
          <div className="w-[21rem] rounded-2xl border border-foreground bg-background p-5 shadow-dialog">
            <div className="mb-4 flex items-center gap-2">
              <ChartBarIcon className="size-4 text-muted-foreground" />
              <span className="text-sm font-medium text-foreground">Share of AI answers</span>
            </div>
            <div className="space-y-3.5">
              <RankRow name={ctx.companyName || 'Your brand'} width={92} own favicon={ctx.faviconUrl} />
              {rivals.map((n, i) => <RankRow key={n} name={n} width={widths[i]} />)}
            </div>
          </div>

          <div className="absolute -right-12 -bottom-10 w-44 rounded-2xl border border-border bg-background p-3.5 shadow-dialog">
            {/* Generic on purpose: the ranking beside it already names the brand, so this card only
                says what the line is. */}
            <div className="flex items-center gap-1.5">
              <ArrowTrendingUpIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate text-2xs text-foreground-secondary">Share of voice</span>
            </div>
            <svg viewBox="0 0 120 44" className="mt-2.5 h-12 w-full" preserveAspectRatio="none" aria-hidden>
              <polygon
                points={`0,44 ${TREND.map((v, i) => `${(i / (TREND.length - 1)) * 120},${44 - (v / 100) * 40}`).join(' ')} 120,44`}
                fill="var(--chart-seq-5)"
              />
              <polyline
                points={TREND.map((v, i) => `${(i / (TREND.length - 1)) * 120},${44 - (v / 100) * 40}`).join(' ')}
                fill="none" stroke="var(--chart-seq-1)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              />
            </svg>
            <p className="mt-1.5 text-2xs text-muted-foreground">Over time</p>
          </div>
        </div>
      </Stage>
    );
  },

  /* What the trial turns on, as a list of things rather than as another table of values. */
  subscribe: (ctx) => (
    <Stage>
      <div className="w-72 rounded-2xl border border-foreground bg-background p-5 shadow-dialog">
        <div className="flex items-center gap-2">
          <BoltIcon className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">{ctx.planName || 'Your trial'}</span>
        </div>
        <div className="mt-4 space-y-0.5 border-t border-border pt-3">
          <CheckLine>{ctx.promptCount ? `${ctx.promptCount} prompts tracked` : 'Prompts tracked daily'}</CheckLine>
          <CheckLine>{ctx.competitors?.length ? `${ctx.competitors.length} competitors watched` : 'Competitors watched'}</CheckLine>
          <CheckLine>Agents that write and publish</CheckLine>
          <CheckLine>Every AI engine, one dashboard</CheckLine>
        </div>
      </div>
    </Stage>
  ),
};

// panel

/*
 * The tone behind each step, so moving through the flow changes colour the way the website's sections
 * do: rose (the brand) first, then sun and lilac, with no two neighbours alike in either edition's
 * order. A step missing here gets lilac.
 */
const TONE: Record<string, 'lilac' | 'sun' | 'rose'> = {
  brand_website: 'rose',
  market_language: 'sun',
  discovery: 'rose',
  topics: 'lilac',
  competitors: 'sun',
  subscribe: 'rose',
};

export function OnboardingArt({ stepKey, ctx }: { stepKey: string; ctx: OnboardingArtContext }) {
  return (
    /*
     * The app's own Sweep: one of the website's tones with its grain and the grid fading out from
     * the top-right corner, the same brand surface the sign-in panel and integration pages wear.
     * The grid sits top right, away from the workspace step's mock on the bottom edge. The art is a
     * sibling of the surface, not a child, so it lies over the whole panel.
     */
    <div className="relative size-full overflow-hidden bg-background" aria-hidden>
      <Sweep color={TONE[stepKey] ?? 'lilac'} strength={0.6} className="absolute inset-0" />
      {ART[stepKey]?.(ctx)}
    </div>
  );
}
