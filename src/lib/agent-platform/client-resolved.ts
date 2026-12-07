/**
 * Tools whose result comes from the BROWSER. They reach the model without `execute`, so the turn ends
 * with the call in `input-available`, which looks exactly like a turn that died. The chat's orphan
 * reaper and question panel read this list to tell WAITING from BROKEN; it lives apart from the tool
 * registry (too heavy for the client), and define.ts enforces that every clientResolved tool is here.
 */
export const CLIENT_RESOLVED_TOOLS: ReadonlySet<string> = new Set(['ask_user', 'apply_fix']);

/** True for a UI message part like `tool-ask_user` whose result the browser supplies. */
export function isClientResolvedToolPart(type: unknown): boolean {
  return typeof type === 'string'
    && type.startsWith('tool-')
    && CLIENT_RESOLVED_TOOLS.has(type.slice('tool-'.length));
}
