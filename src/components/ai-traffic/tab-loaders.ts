/**
 * Code for each AI Traffic tab, loaded on demand. The page renders them through next/dynamic, and
 * the tab row calls the same loaders on hover so the click lands on code that is already there.
 */
export const loadPagesTab = () => import('./PagesTab')
export const loadAuditLogsTab = () => import('./AuditLogsTab')
export const loadSettingsTab = () => import('./AITrafficSettings')
