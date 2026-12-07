'use client'
import { CheckCircleIcon, CheckIcon, DocumentDuplicateIcon, ExclamationTriangleIcon, ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline'
import React from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { CodeBlock } from '@/components/ui/code-block'

/** GA-based methods (Framer, Webflow...) track humans through Google Analytics, set up in Integrations. */
export function GaConnectPanel({ platformName, onConnect }: { platformName: string; onConnect: () => void }) {
  return (
    <div className="space-y-4">
      <Alert tone="info">
        <AlertDescription>
          <strong>Connect Google Analytics</strong> to track AI search human traffic for your {platformName} site.
        </AlertDescription>
      </Alert>
      <div className="space-y-3 rounded-lg bg-subtle p-4">
        <div>
          <h4 className="mb-2 text-sm font-medium">Why Google Analytics?</h4>
          <ul className="list-inside list-disc space-y-1 text-xs text-foreground-secondary">
            <li>Track AI referral traffic with country and device data</li>
            <li>Monitor conversion events from AI visitors</li>
            <li>Get comprehensive page-level analytics</li>
            <li>No code changes needed - works automatically</li>
          </ul>
        </div>
        <Alert tone="warning">
          <ExclamationTriangleIcon />
          <AlertDescription>
            <strong>Note:</strong> Bot traffic cannot be captured for {platformName} sites, but you&apos;ll get detailed human traffic analytics from Google Analytics.
          </AlertDescription>
        </Alert>
      </div>
      <Button onClick={onConnect} className="w-full" size="lg">
        Connect Google Analytics
        <ArrowTopRightOnSquareIcon />
      </Button>
    </div>
  )
}

/** One Worker environment variable: name and value, each copyable, since both are typed into Cloudflare. */
function EnvVarRow({
  envVar, scope, copiedKey, onCopy, secretBadge,
}: {
  envVar: { name: string; value: string }
  /** Keeps copy ticks apart between the two lists. */
  scope: string
  copiedKey: string | null
  onCopy: (key: string, text: string) => void
  secretBadge?: boolean
}) {
  const nameKey = `${scope}-name:${envVar.name}`
  const valueKey = `${scope}-value:${envVar.name}`
  return (
    <div className="space-y-2 rounded-lg bg-subtle p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">{envVar.name}</span>
          <Button variant="ghost" size="icon-xs" title="Copy name" onClick={() => onCopy(nameKey, envVar.name)}>
            {copiedKey === nameKey ? <CheckIcon className="text-success" /> : <DocumentDuplicateIcon />}
          </Button>
        </div>
        {secretBadge && envVar.name === 'API_KEY' && <Badge tone="blue">Set as &quot;Secret&quot;</Badge>}
      </div>
      <div className="flex items-center gap-2">
        <code className="flex-1 rounded-md bg-background p-2 font-mono text-xs break-all inset-ring inset-ring-border">
          {envVar.value}
        </code>
        <Button variant="secondary" size="icon-lg" title="Copy value" onClick={() => onCopy(valueKey, envVar.value)}>
          {copiedKey === valueKey ? <CheckIcon className="text-success" /> : <DocumentDuplicateIcon />}
        </Button>
      </div>
    </div>
  )
}

/** Numbered setup steps; a warning step swaps its number for a warning mark. */
export function StepList({ steps }: { steps: { body: React.ReactNode; warning?: boolean }[] }) {
  return (
    <ol className="space-y-2">
      {steps.map((step, index) => (
        <li key={index} className="flex gap-3 rounded-lg bg-subtle p-3">
          {step.warning ? (
            <span className="tone-amber flex size-5 shrink-0 items-center justify-center rounded-full bg-tone text-tone-fg">
              <ExclamationTriangleIcon className="size-3.5" />
            </span>
          ) : (
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-selected text-xs font-medium text-foreground-secondary">
              {index + 1}
            </span>
          )}
          <div className="min-w-0 flex-1 text-xs text-foreground-secondary">{step.body}</div>
        </li>
      ))}
    </ol>
  )
}

export function InlineCode({ children }: { children: React.ReactNode }) {
  return <code className="rounded-md bg-selected px-1 font-mono text-xs">{children}</code>
}

/**
 * The Vercel middleware for the user to commit. Orchly never deploys to their project: their own
 * Git deploy ships the file, so their build stays in charge of their site.
 */
export function VercelMiddlewareFile({ file }: { file: { path: string; contents: string } }) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-medium">Add the tracking middleware</h4>
      <StepList
        steps={[
          { body: <>Create <InlineCode>{file.path}</InlineCode> at the root of your project, next to <InlineCode>package.json</InlineCode> (inside <InlineCode>src/</InlineCode> if your app uses one).</> },
          { body: <>Paste the code below. If the project already has a middleware file, merge this one into it instead.</>, warning: true },
          { body: <>Commit and push. Your next Vercel deploy starts sending AI visits to Orchly.</> },
        ]}
      />
      <CodeBlock code={file.contents} className="max-h-80 overflow-y-auto" />
    </div>
  )
}

interface WorkerVarsProps {
  envVars: { name: string; value: string }[]
  copiedKey: string | null
  onCopy: (key: string, text: string) => void
}

/** A connected Cloudflare Worker's variables, for checking or re-entering them in the dashboard. */
export function CloudflareWorkerVars({ envVars, copiedKey, onCopy }: WorkerVarsProps) {
  return (
    <div className="space-y-4 border-t border-border pt-4">
      <div>
        <h4 className="mb-2 text-sm font-medium">Environment Variables</h4>
        <p className="text-xs text-muted-foreground">
          These environment variables are configured in your Cloudflare Worker. If you need to update them, go to Cloudflare Dashboard → Workers & Pages → Settings → Variables and Secrets.
        </p>
      </div>
      {envVars.map((envVar) => (
        <EnvVarRow key={envVar.name} envVar={envVar} scope="cfg" copiedKey={copiedKey} onCopy={onCopy} />
      ))}
      <Alert tone="info">
        <AlertDescription>
          <strong>Tip:</strong> Click the copy icon to copy each value. Make sure these match exactly in your Cloudflare Worker settings.
        </AlertDescription>
      </Alert>
    </div>
  )
}

/** After a Worker deploy: the variables to set and where to set them. Tracking starts once they are in. */
export function CloudflareDeployed({ envVars, copiedKey, onCopy, onDone }: WorkerVarsProps & { onDone: () => void }) {
  return (
    <div className="space-y-4">
      <Alert tone="success">
        <CheckCircleIcon />
        <AlertDescription>Worker deployed successfully!</AlertDescription>
      </Alert>
      <Alert tone="warning">
        <ExclamationTriangleIcon />
        <AlertDescription>
          <strong>Important:</strong> Set these environment variables in your Cloudflare Worker settings for tracking to work.
        </AlertDescription>
      </Alert>

      <div className="space-y-3">
        <h4 className="text-sm font-medium">Environment Variables</h4>
        {envVars.map((envVar) => (
          <EnvVarRow key={envVar.name} envVar={envVar} scope="new" copiedKey={copiedKey} onCopy={onCopy} secretBadge />
        ))}
      </div>

      <div>
        <h4 className="mb-3 text-sm font-medium">Setup Steps</h4>
        <StepList
          steps={[
            <>Go to Cloudflare Dashboard → Workers &amp; Pages</>,
            <>Click on your worker: <InlineCode>orchly-ai-traffic-...</InlineCode></>,
            <>Go to Settings → Variables and Secrets</>,
            <>Click &quot;Add variable&quot; for each variable above</>,
            <>Copy the Name and Value exactly as shown</>,
            <>For <InlineCode>API_KEY</InlineCode>, select <strong>&quot;Secret&quot;</strong> type (not &quot;Text&quot;)</>,
            <>Save and deploy</>,
          ].map((body) => ({ body }))}
        />
      </div>

      <Button onClick={onDone} className="w-full">Done</Button>
    </div>
  )
}
