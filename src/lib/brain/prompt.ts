/**
 * Brand Brain as the agent reads it: one block in the cached part of every prompt, grouped the way the
 * person grouped it. Budgeted, because a prompt that grows with hundreds of items slows every turn:
 * sections get shares most-needed first (voice and strategy, then identity and audience, then product)
 * and what does not fit is named with its count so the agent fetches it with get_brand_brain.
 */
import { isPaused, SECTION_LABEL, type BrainGroup, type BrainItem, type BrainSection } from './types';

export interface BrainProfile {
  brand_name: string | null;
  brand_url: string | null;
  primary_market: string | null;
  primary_language: string | null;
  about_the_brand: string | null;
  writing_style: string | null;
  aliases: string[] | null;
  brand_colors?: { hex?: string; name?: string }[] | null;
  logo_url?: string | null;
  icon_url?: string | null;
  brand_fonts?: { heading?: string; body?: string } | null;
}

/**
 * The brand's look, in a few lines: the exact colours, fonts and logo files to use.
 *
 * In the block every agent starts with, because anything visual it makes (a canvas, an image, a
 * chart) has to match the brand, and an agent that had to look these up did not: a landing page
 * came back in a blue the brand does not use, with its name typed as a text logo.
 */
function lookLines(p: BrainProfile | null): string {
  if (!p) return '';
  const colours = (p.brand_colors ?? []).filter((c) => c?.hex).map((c) => `${c.name ? `${c.name} ` : ''}${c.hex}`);
  const lines = [
    colours.length && `Colours: ${colours.join('; ')}. Use these exact values, primary for actions and accents.`,
    (p.brand_fonts?.heading || p.brand_fonts?.body) && `Fonts: headings ${p.brand_fonts?.heading ?? p.brand_fonts?.body}, body ${p.brand_fonts?.body ?? p.brand_fonts?.heading}.`,
    p.logo_url && `Logo (full wordmark): ${p.logo_url}`,
    p.icon_url && `Icon (square mark, for favicons and small spots): ${p.icon_url}`,
  ].filter(Boolean);
  return lines.length ? `### Look: the brand's visual identity\n${lines.join('\n')}` : '';
}

const BUDGET_CHARS = 14_000;
const SHARE: Record<BrainSection, number> = { voice: 0.2, strategy: 0.12, company: 0.2, audience: 0.18, products: 0.3 };
const ORDER: BrainSection[] = ['company', 'products', 'audience', 'strategy', 'voice'];

/** The first paragraph of the About text: the overview. Its details are items already. */
function overview(about: string | null): string {
  const text = (about ?? '').replace(/^#+\s.*$/gm, '').trim();
  const first = text.split(/\n\s*\n/).find((p) => p.trim().split(/\s+/).length > 8) ?? '';
  return first.trim().slice(0, 700);
}

function sectionLines(items: BrainItem[], groups: Map<string, string>, budget: number, section: BrainSection): string {
  const byGroup = new Map<string, BrainItem[]>();
  for (const it of items) {
    const g = (it.group_id && groups.get(it.group_id)) || '';
    byGroup.set(g, [...(byGroup.get(g) ?? []), it]);
  }
  const lines: string[] = [];
  let used = 0;
  let shown = 0;
  for (const [g, list] of byGroup) {
    if (g) lines.push(`${g}:`);
    for (const it of list) {
      const line = section === 'strategy' ? `${shown + 1}. ${it.content}` : `- ${it.content}`;
      if (used + line.length > budget && shown > 0) break;
      lines.push(line);
      used += line.length + 1;
      shown++;
    }
    if (used > budget) break;
  }
  const rest = items.length - shown;
  if (rest > 0) lines.push(`(${rest} more ${SECTION_LABEL[section].toLowerCase()} items: get_brand_brain with section "${section}")`);
  return lines.join('\n');
}

export function brainPromptBlock(profile: BrainProfile | null, items: BrainItem[], groups: BrainGroup[], files: { name: string }[] = []): string {
  const live = items.filter((i) => i.scope === 'workspace' && i.status === 'active' && !isPaused(i));
  const names = new Map(groups.map((g) => [g.id, g.name]));
  const name = profile?.brand_name || 'this business';
  const head = [
    `## Brand Brain: what you know about ${name}`,
    'This is the team\'s own knowledge of their business. Treat it as true, write from it, and never contradict it; if the person says something different, they are right and you can save the correction with remember. For anything not here, use get_brand_brain or search (kind brand_brain) before guessing. If it is still missing and the answer turns on it (a price, a plan limit, who the buyer is), ask the person one short question rather than inventing it (in a background run, leave it out and say what was missing), then save their answer with remember.',
    [profile?.brand_url && `Website: ${profile.brand_url}`, profile?.primary_market && `Market: ${profile.primary_market}`, profile?.primary_language && `Language: ${profile.primary_language}`, profile?.aliases?.length && `Also known as: ${profile.aliases.join(', ')}`].filter(Boolean).join('. '),
  ].filter(Boolean);

  const parts: string[] = [head.join('\n')];
  const look = lookLines(profile);
  if (look) parts.push(look);
  for (const section of ORDER) {
    const list = live.filter((i) => i.section === section);
    const intro = section === 'company' ? overview(profile?.about_the_brand ?? null) : section === 'voice' ? (profile?.writing_style ?? '').trim().slice(0, 900) : '';
    if (!list.length && !intro) continue;
    const title = section === 'strategy' ? 'Strategy: current priorities, most important first' : section === 'voice' ? 'Voice: how to write for them' : SECTION_LABEL[section];
    parts.push(`### ${title}\n${[intro, list.length ? sectionLines(list, names, Math.floor(BUDGET_CHARS * SHARE[section]), section) : ''].filter(Boolean).join('\n')}`);
  }
  // Named, so "which files do we have" is answered from fact rather than guessed.
  parts.push(files.length
    ? `### Files and links (${files.length})\nSearch them with search (kind brand_brain); when the person names one, read it with inspect (kind brain_file): ${files.slice(0, 15).map((f) => f.name).join('; ')}${files.length > 15 ? `; and ${files.length - 15} more (list_records, kind brain_files)` : ''}.`
    : '### Files and links\nNone yet. The team can add them on the Brand Brain page, or you can with manage_brand_brain (action add_brain_file).');
  return parts.join('\n\n');
}

/** The person the work is for: their own notes. Small, and only theirs. */
export function personalPromptBlock(items: Pick<BrainItem, 'content' | 'status'>[]): string {
  const live = items.filter((i) => i.status === 'active').slice(0, 40);
  if (!live.length) return '';
  return `## About the person you are working for\nTheir own notes on how they work. Follow them for this person.\n${live.map((i) => `- ${i.content}`).join('\n')}`;
}
