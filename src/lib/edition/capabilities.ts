/**
 * Actions community pages can offer only when a paid feature or Orchly Cloud provides them, set
 * from ee/client.ts. Absent in the community edition, where callers hide the action.
 */
/** What the plans dialog says it is for, when opened from a locked feature. */
export interface UpgradeContext {
  title?: string
  description?: string
  feature?: string
}

/** Work a page hands to an agent, placed on that agent's board. */
export interface AgentTaskDraft {
  board: 'content' | 'offsite'
  agentSlug: string
  title: string
  summary: string
  inputs: Record<string, unknown>
  /** What the task is based on (quotes, sources), shown to the agent and the reviewer. */
  evidence?: Record<string, unknown>
  /** What done looks like. */
  steps?: string[]
}

export interface Capabilities {
  /** Open the assistant with a prompt waiting in its box. */
  askAssistant: (prompt: string) => void
  /** Show the plans dialog (a limit was reached, or the person asked to upgrade). */
  openUpgrade: (context?: UpgradeContext) => void
  /** Open the support chat. */
  openSupportChat: () => void
  /** Put a task on an agent board. */
  createAgentTask: (workspaceId: string, task: AgentTaskDraft) => Promise<void>
}

const provided: Partial<Capabilities> = {}

export function provide<K extends keyof Capabilities>(key: K, fn: Capabilities[K]): void {
  provided[key] = fn
}

export function capability<K extends keyof Capabilities>(key: K): Capabilities[K] | undefined {
  return provided[key]
}
