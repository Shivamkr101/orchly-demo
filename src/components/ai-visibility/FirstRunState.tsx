'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { getJson, sendJson } from '@/lib/http';
import { errorMessage } from '@/lib/errors';

/**
 * The whole page while the first run is going, instead of a banner over skeleton widgets.
 *
 * The claims are true, not padding: prompts are created due immediately, the orchestrator picks
 * them up on a 15-minute cron and the poller collects results on a 10-minute one, so 20 to 30
 * minutes is the real window. Nothing promises an email, because nothing sends one.
 */

/** The engines we actually query, orbiting the mark so the wait has a recognisable shape. */
const ENGINES = [
  '/provider-logos/openai.png',
  '/provider-logos/anthropic.png',
  '/provider-logos/perplexity.png',
  '/provider-logos/gemini.png',
  '/provider-logos/copilot.png',
];

/**
 * `failed`: the first run left only failures. `workspaceId`/`workspaceSlug` turn on the two ways out:
 * telling a self-hosted install's owner that the Bright Data key is missing, and running again now
 * rather than at tomorrow's scheduled run.
 */
export function FirstRunState({ failed = false, workspaceId, workspaceSlug }: {
  failed?: boolean;
  workspaceId?: string | null;
  workspaceSlug?: string | null;
}) {
  // The sidebar notice's query: features this install has not set up, for its owner only (empty on
  // Cloud and for everyone else).
  const { data: setup } = useQuery({
    queryKey: ['instance-setup'],
    queryFn: ({ signal }) => getJson<{ missing: { id: string }[] }>('/api/instance/setup', { signal }),
    staleTime: 10 * 60_000,
  });
  const [retrying, setRetrying] = useState(false);
  const [retried, setRetried] = useState(false);

  if (setup?.missing.some((m) => m.id === 'ai-visibility')) {
    return (
      <EmptyState
        variant="feature"
        logos={ENGINES}
        title="Add your Bright Data key to start"
        description="AI Visibility asks ChatGPT, Gemini, Perplexity and Google AI Mode your prompts through Bright Data. Add BRIGHTDATA_API_KEY to this install's environment variables and redeploy. Your prompts run within 15 minutes of that, and nothing you set up is lost."
        action={
          <Button asChild>
            <Link href={`${workspaceSlug ? `/${workspaceSlug}` : ''}/settings/install`}>See what this install has set up</Link>
          </Button>
        }
        docs={['aiVisibility', 'aiPrompts']}
      />
    );
  }

  const retry = async () => {
    setRetrying(true);
    try {
      await sendJson('/api/ai-visibility/prompts/run', { workspace_id: workspaceId });
      setRetried(true);
      toast('Run started', { description: 'Your first results arrive in 20 to 30 minutes.' });
    } catch (e) {
      toast.error('Could not start the run', { description: errorMessage(e) });
    } finally {
      setRetrying(false);
    }
  };

  if (failed && !retried) {
    return (
      <EmptyState
        variant="feature"
        logos={ENGINES}
        title="The first run did not finish"
        description="Asking the AI models failed. Try again now, or the next scheduled run retries on its own. Nothing you set up is lost."
        action={workspaceId ? <Button onClick={() => void retry()} loading={retrying}>Try again now</Button> : undefined}
        docs={['aiVisibility', 'aiPrompts']}
      />
    );
  }

  return (
    <EmptyState
      variant="waiting"
      logos={ENGINES}
      docs={['aiVisibility', 'aiPrompts']}
      title="Collecting your first results"
      description={
        <>
          We&apos;re running your questions across ChatGPT, Claude, Perplexity and Google AI. This takes{' '}
          <span className="font-medium text-foreground">20 to 30 minutes</span>.
        </>
      }
    />
  );
}
