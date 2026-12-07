/**
 * Old tool names mapped to their current ones. Transcripts persist parts typed `tool-<name>`, so
 * without this a rename makes `sanitizeUiParts` drop the agent's own past work from its history and
 * the renderer fall back to raw JSON for old threads. Entries are permanent. "collection" and then
 * "table" both map straight to "grid", the object that holds the views.
 */
const LEGACY_TOOL_NAMES: Record<string, string> = {
  manage_tables: 'manage_grids',
  list_tables: 'list_grids',
  get_table: 'get_grid',
  create_table: 'create_grid',
  delete_table: 'delete_grid',

  list_collections: 'list_grids',
  get_collection: 'get_grid',
  create_collection: 'create_grid',
  delete_collection: 'delete_grid',

  // "routine" named one of the three kinds of scheduled work the page lists; "schedule" names all.
  list_routines: 'list_schedules',
  create_routine: 'create_schedule',
  update_routine: 'update_schedule',
  delete_routines: 'delete_schedules',
};

/** The current name for a tool, following a rename if there was one. */
export function currentToolName(name: string): string {
  return LEGACY_TOOL_NAMES[name] ?? name;
}
