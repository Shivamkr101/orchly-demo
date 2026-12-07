/**
 * The conversation in one byte-exact form, however it was loaded. The provider reuses a prompt prefix
 * at a tenth of the price up to the first differing byte, and jsonb reorders keys (`{title, why}` comes
 * back `{why, title}`), so a conversation reloaded from Postgres would be billed again at full price
 * from the first tool call. Keys are sorted on every path; their order means nothing to the model.
 */
import type { ModelMessage } from 'ai';

export function sortKeysDeep<T>(value: T): T {
  if (Array.isArray(value)) return value.map(sortKeysDeep) as T;
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value as Record<string, unknown>).sort()) out[k] = sortKeysDeep((value as Record<string, unknown>)[k]);
  return out as T;
}

/** Tool-call arguments and tool results with their keys in one fixed order. */
export function canonicalMessages<M extends ModelMessage>(messages: M[]): M[] {
  return messages.map((m) => {
    if (!Array.isArray(m.content)) return m;
    let changed = false;
    const content = (m.content as Array<{ type?: string; input?: unknown; output?: unknown }>).map((p) => {
      if (p?.type === 'tool-call' && p.input && typeof p.input === 'object') {
        changed = true;
        return { ...p, input: sortKeysDeep(p.input) };
      }
      if (p?.type === 'tool-result' && p.output && typeof p.output === 'object') {
        changed = true;
        return { ...p, output: sortKeysDeep(p.output) };
      }
      return p;
    });
    return changed ? ({ ...m, content } as M) : m;
  });
}
