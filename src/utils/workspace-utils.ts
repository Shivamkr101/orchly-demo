import { Workspace } from '@/types';

/**
 * Generate a URL-safe slug from a workspace name
 */
export const generateWorkspaceSlug = (name: string): string => {
  const slug = name
    .toLowerCase()
    .trim()
    .normalize('NFD') // decompose accented chars (é → e + combining accent)
    .replace(/[\u0300-\u036f]/g, '') // strip accent/combining marks
    .replace(/[^a-z0-9\s-]/g, '') // Remove remaining special characters
    .replace(/\s+/g, '-') // Replace spaces with hyphens
    .replace(/-+/g, '-') // Replace multiple hyphens with single
    .replace(/^-|-$/g, ''); // Remove leading/trailing hyphens

  // Fallback for names that produce no valid ASCII chars (e.g. all non-latin/emoji)
  return slug || `workspace-${Math.random().toString(36).slice(2, 8)}`;
};

/**
 * Get the base path for a workspace
 */
const getWorkspaceBasePath = (workspace: Workspace | null): string => {
  return workspace?.slug ? `/${workspace.slug}` : '';
};

/**
 * Build a workspace-scoped URL
 */
export const buildWorkspaceUrl = (workspace: Workspace | null, path: string): string => {
  const basePath = getWorkspaceBasePath(workspace);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${basePath}${cleanPath}`;
};
