import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useWorkspaceStore } from '@/stores/workspace-store';
import { useAuthStore } from '@/stores/auth-store';
import { readOnboardingCache } from '@/lib/onboarding-cache';

export const useSimpleWorkspaceSlug = () => {
  const params = useParams();
  const workspaceSlug = params?.workspaceSlug as string;
  const router = useRouter();
  const { workspaces, currentWorkspace, setCurrentWorkspace } = useWorkspaceStore();
  const userId = useAuthStore((state) => state.user?.id);

  useEffect(() => {
    if (!workspaceSlug) {
      // No workspace slug in URL - check if we should redirect
      if (workspaces.length > 0 && currentWorkspace) {
        // Check if we're on a root-level route that should be workspace-scoped
        const currentPath = window.location.pathname;
        const isRootLevelRoute = ['/', '/home', '/grids', '/workflows', '/data', '/team', '/settings'].includes(currentPath);
        
        if (isRootLevelRoute && currentWorkspace.slug) {
          // Don't redirect if onboarding is incomplete — the popup on '/' handles it
          if (userId && readOnboardingCache(userId) === false) return;

          // Redirect to workspace-scoped URL
          const newPath = currentPath === '/' || currentPath === '/home' 
            ? `/${currentWorkspace.slug}` 
            : `/${currentWorkspace.slug}${currentPath}`;
          
          router.replace(newPath);
          return;
        }
      }
      return;
    }

    // Find workspace by slug in our existing workspaces
    const workspace = workspaces.find(w => w.slug === workspaceSlug);
    
    if (workspace && workspace.id !== currentWorkspace?.id) {
      setCurrentWorkspace(workspace);
    }
  }, [workspaceSlug, workspaces, currentWorkspace, setCurrentWorkspace, router, userId]);

  return {
    workspaceSlug,
    currentWorkspace
  };
}; 