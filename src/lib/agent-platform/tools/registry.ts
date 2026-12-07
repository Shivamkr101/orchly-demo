/**
 * Tool registry — the single place all agent tools are registered and looked up.
 */
import type { RegistryTool } from '../types';
import { currentToolName } from './legacy-names';

class ToolRegistry {
  private tools = new Map<string, RegistryTool>();
  private sources: Array<() => RegistryTool[]> = [];

  /**
   * Tools computed when they are asked for, after the registered ones. Shared tools come in this
   * way, because paid features can add to them after this module has loaded.
   */
  addSource(source: () => RegistryTool[]): this {
    this.sources.push(source);
    return this;
  }

  private all(): Map<string, RegistryTool> {
    if (!this.sources.length) return this.tools;
    const all = new Map(this.tools);
    for (const source of this.sources) for (const t of source()) if (!all.has(t.key)) all.set(t.key, t);
    return all;
  }

  register(tool: RegistryTool): this {
    if (this.tools.has(tool.key)) {
      throw new Error(`Tool already registered: ${tool.key}`);
    }
    this.tools.set(tool.key, tool);
    return this;
  }

  /**
   * A tool by name, following a rename.
   *
   * Old conversations carry the names tools had when they ran, and those parts are looked up both
   * to render the transcript and to decide whether history is safe to replay. Resolving the old
   * name here means one rename cannot erase the agent's own past work from its memory.
   */
  get(key: string): RegistryTool | undefined {
    const all = this.all();
    return all.get(key) ?? all.get(currentToolName(key));
  }

  /** All tools, or just the ones whose keys are listed (preserving order, dropping unknowns). */
  list(keys?: string[]): RegistryTool[] {
    const all = this.all();
    if (!keys) return [...all.values()];
    return keys.map((k) => all.get(k)).filter((t): t is RegistryTool => !!t);
  }

  readTools(): RegistryTool[] {
    return this.list().filter((t) => t.kind === 'read');
  }

  actTools(): RegistryTool[] {
    return this.list().filter((t) => t.kind === 'act');
  }
}

export const toolRegistry = new ToolRegistry();
