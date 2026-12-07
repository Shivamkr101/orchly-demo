import React, { useState } from 'react';
import { CheckIcon, ChevronDownIcon, GlobeAltIcon, PlusIcon } from '@heroicons/react/24/outline';
import { useRouter } from 'next/navigation';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { optionIndicator } from '@/components/ui/menu-styles';
import { useWorkspaceStore } from '@/stores/workspace-store';
import { useAuthStore } from '@/stores/auth-store';
import { AddWorkspaceDialog } from './AddWorkspaceDialog';
import { buildWorkspaceUrl } from '@/utils/workspace-utils';
import { useCanAddWorkspace, useSubscriptionLimits } from '@/hooks/useSubscriptionLimits';
import { getFaviconUrl } from '@/lib/favicon';
import { useSample, useSampleMode } from '@/lib/edition/sample';
import { cn } from '@/lib/utils';
import type { Workspace } from '@/types';

interface WorkspaceSwitcherProps {
  onUpgradeRequired?: () => void;
  /** Fires when the switcher's menu opens or closes, so a hover-dismissed container can hold itself open. */
  onMenuOpenChange?: (open: boolean) => void;
}

export const WorkspaceSwitcher: React.FC<WorkspaceSwitcherProps> = ({ onUpgradeRequired, onMenuOpenChange }) => {
  const { currentWorkspace, workspaces, setCurrentWorkspace } = useWorkspaceStore();
  const { user } = useAuthStore();
  const [showAddWorkspace, setShowAddWorkspace] = useState(false);
  const canAddWorkspace = useCanAddWorkspace();
  const { isFreeTrial, planName } = useSubscriptionLimits();
  const router = useRouter();
  const sampleMode = useSampleMode();
  const sampleWorkspace = useSample<Pick<Workspace, 'name' | 'company_url'>>('brand.workspace');

  const handleWorkspaceSwitch = (workspace: Workspace) => {
    setCurrentWorkspace(workspace);
    
    // Navigate to the workspace home page
    const workspaceUrl = buildWorkspaceUrl(workspace, '');
    router.push(workspaceUrl);
  };

  const handleAddWorkspace = () => {
    if (!canAddWorkspace) {
      /*
       * A paying customer at their website limit most likely wants one more website, not a bigger
       * plan: take them to Billing with the Add websites dialog open. Trials still see the plans.
       */
      const paying = !isFreeTrial && planName && planName !== 'Free Trial' && planName !== 'No Plan';
      if (paying && currentWorkspace?.slug) {
        router.push(`/${currentWorkspace.slug}/settings/billing?add=websites`);
        return;
      }
      onUpgradeRequired?.();
      return;
    }
    setShowAddWorkspace(true);
  };

  const handleWorkspaceComplete = async (newWorkspace: Workspace) => {
    setShowAddWorkspace(false);
    if (!newWorkspace) return;

    // Append to the store (loadWorkspaces is a no-op when workspaces already loaded)
    useWorkspaceStore.setState((state) => ({
      workspaces: state.workspaces.some((w) => w.id === newWorkspace.id)
        ? state.workspaces
        : [...state.workspaces, newWorkspace],
    }));

    setCurrentWorkspace(newWorkspace);
    router.push(buildWorkspaceUrl(newWorkspace, ''));
  };

  if (!currentWorkspace) {
    return null;
  }

  // Sample answers are another brand's data, so the sidebar names that brand as the workspace too.
  // Only the label changes: the menu still lists the real workspaces, and switching works as usual.
  const shown = sampleMode && sampleWorkspace
    ? sampleWorkspace
    : { name: currentWorkspace.name, company_url: currentWorkspace.company_url };

  return (
    <>
      <DropdownMenu onOpenChange={onMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <button className="flex h-8 w-full items-center gap-1.5 rounded-field px-1.5 transition-colors hover:bg-selected data-[state=open]:bg-selected">
            {/* The site this workspace is about, as its own favicon: the same tile the menu below
                already shows against every row, so the one you are in is recognisable at a glance
                and matches the row you picked it from. */}
            <WorkspaceLogo key={shown.company_url ?? ''} url={shown.company_url} size="sm" />
            {/* font-medium is --weight-emphasis, the same weight heading-surface sets on the chat's
                opener: the workspace name says where you are, it is not a claim, so it is neither
                the boldest nor the largest thing in the sidebar. */}
            <span className="truncate text-left text-base font-medium text-foreground">{shown.name}</span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64" align="start">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {workspaces.map((workspace) => (
            <DropdownMenuItem key={workspace.id} onClick={() => handleWorkspaceSwitch(workspace)} className="pr-9">
              <WorkspaceLogo url={workspace.company_url} />
              <span className="truncate">{workspace.name}</span>
              {workspace.id === currentWorkspace.id && <span className={optionIndicator}><CheckIcon /></span>}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleAddWorkspace}>
            <PlusIcon />
            Create workspace
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {showAddWorkspace && user && (
        <AddWorkspaceDialog
          user={user}
          onComplete={handleWorkspaceComplete}
          onClose={() => setShowAddWorkspace(false)}
        />
      )}
    </>
  );
}; 
/**
 * The workspace's favicon in a small squircle tile, or a globe when it has none.
 *
 * Nothing is fetched for this beyond the image itself. getFaviconUrl builds a deterministic URL
 * from the domain the workspace already carries, so the same workspace always asks for the same
 * file and the browser's HTTP cache answers every visit after the first. The switcher's menu draws
 * the same tile for every workspace from the same URLs, so opening it costs nothing new either.
 *
 * The tile is sized by its wrapper rather than by the image, so the row's height is settled before
 * the favicon arrives and a slow one never moves the workspace name. `decoding="async"` keeps the
 * decode off the paint that draws the sidebar, and no-referrer keeps the app's own URL out of a
 * third-party request that only needs a domain.
 *
 * No ring and no fill behind it. A favicon is already a finished mark with its own edge and its own
 * background, so a hairline round it was a box drawn round a logo, and against the sidebar's grey
 * the tile read as a slot the logo had been dropped into rather than as the logo itself.
 *
 * `size` because the tile sits beside two different sizes of type: the switcher's name is text-base
 * and a menu row's is text-sm, and one tile for both leaves it either lost against the name or
 * overbearing in the list.
 */
export function WorkspaceLogo({ url, size = 'sm' }: { url?: string | null; size?: 'sm' | 'md' }) {
  const [failed, setFailed] = useState(false)
  const src = getFaviconUrl(url)
  const box = size === 'md' ? 'size-6' : 'size-5'
  const px = size === 'md' ? 24 : 20
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-[22%]', box)}>
      {src && !failed ? (
        <img
          src={src}
          alt=""
          width={px}
          height={px}
          decoding="async"
          referrerPolicy="no-referrer"
          className={cn('object-contain', box)}
          onError={() => setFailed(true)}
        />
      ) : (
        <GlobeAltIcon className={cn('text-muted-foreground', size === 'md' ? 'size-5' : 'size-4')} />
      )}
    </span>
  )
}
