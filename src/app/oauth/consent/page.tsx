'use client';
import { ShieldCheckIcon } from '@heroicons/react/24/outline'

// OAuth 2.1 consent screen: the Authorization Path configured in Supabase (Auth → OAuth Server).
// Supabase redirects here with ?authorization_id=… after the user is authenticated. We show the
// requesting app + scopes, then approve/deny via the Supabase OAuth-server client methods and redirect
// back to the OAuth client. See docs/features/public-api-and-mcp.md and Supabase OAuth-server docs.

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/errors';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

interface AuthDetails {
  client?: { name?: string };
  redirect_uri?: string;
  scope?: string;
}

const SCOPE_LABEL: Record<string, string> = {
  openid: 'Verify your identity',
  email: 'Read your email address',
  profile: 'Read your basic profile',
};

export default function OAuthConsentPage() {
  return (
    <Suspense fallback={null}>
      <ConsentInner />
    </Suspense>
  );
}

function ConsentInner() {
  const params = useSearchParams();
  const authorizationId = params?.get('authorization_id') || '';

  const [loading, setLoading] = useState(true);
  const [details, setDetails] = useState<AuthDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<false | 'approve' | 'deny'>(false);

  const oauth = () => supabase.auth.oauth;

  useEffect(() => {
    (async () => {
      if (!authorizationId) {
        setError('Missing authorization_id.');
        setLoading(false);
        return;
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        // Send to sign-in, returning here afterwards (relative path only, a safe same-origin redirect).
        const ret = encodeURIComponent(`${window.location.pathname}${window.location.search}`);
        window.location.href = `/signin?redirect_to=${ret}`;
        return;
      }
      const { data, error: detErr } = await oauth().getAuthorizationDetails(authorizationId);
      if (detErr) {
        setError(detErr.message || 'Could not load the authorization request.');
        setLoading(false);
        return;
      }
      // Already consented: Supabase answers with the client's registered redirect, so go straight on.
      if ('redirect_url' in data) {
        window.location.href = data.redirect_url;
        return;
      }
      setDetails(data);
      setLoading(false);
    })();
  }, [authorizationId]);

  const decide = useCallback(async (decision: 'approve' | 'deny') => {
    setSubmitting(decision);
    try {
      const fn = decision === 'approve' ? 'approveAuthorization' : 'denyAuthorization';
      const { data, error: decErr } = await oauth()[fn](authorizationId);
      if (decErr || !data?.redirect_url) {
        setError(decErr?.message || 'Failed to complete the authorization.');
        setSubmitting(false);
        return;
      }
      window.location.href = data.redirect_url;
    } catch (e) {
      setError(errorMessage(e, 'Unexpected error.'));
      setSubmitting(false);
    }
  }, [authorizationId]);

  const scopes = (details?.scope || '').split(' ').filter(Boolean);

  return (
    <div className="flex min-h-screen items-center justify-center bg-subtle p-4">
      <Card variant="raised" padding="md" className="w-full max-w-md">
        {loading ? (
          <div className="flex flex-col items-center gap-3 py-8 text-sm text-muted-foreground">
            <Spinner />
            Loading authorization request…
          </div>
        ) : error ? (
          <p className="py-6 text-center text-sm text-danger">{error}</p>
        ) : (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col items-center gap-2 text-center">
              <div className="tone-blue mb-1 flex size-12 items-center justify-center rounded-full bg-tone">
                <ShieldCheckIcon className="size-6 text-tone-fg" />
              </div>
              <h1 className="heading-page">
                {details?.client?.name || 'An application'} wants to access your Orchly account
              </h1>
              <p className="text-sm text-foreground-secondary">
                Approve to let it act on your behalf via the Orchly API & MCP.
              </p>
            </div>

            <div className="flex flex-col gap-2 rounded-xl bg-muted p-4">
              <p className="text-xs text-foreground-secondary">This will allow it to:</p>
              <ul className="flex flex-col gap-1.5 text-sm text-foreground">
                {(scopes.length ? scopes.map((s) => SCOPE_LABEL[s] || s) : [
                  'Access your Orchly workspaces and data, governed by your account permissions.',
                ]).map((label) => (
                  <li key={label} className="flex items-start gap-2">
                    <ShieldCheckIcon className="tone-green mt-0.5 size-4 shrink-0 text-tone-solid" />
                    {label}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col gap-4">
              <div className="flex gap-3">
                <Button variant="secondary" className="flex-1" disabled={!!submitting} loading={submitting === 'deny'} onClick={() => decide('deny')}>
                  {submitting === 'deny' ? 'Denying…' : 'Deny'}
                </Button>
                <Button className="flex-1" disabled={!!submitting} loading={submitting === 'approve'} onClick={() => decide('approve')}>
                  {submitting === 'approve' ? 'Approving…' : 'Approve'}
                </Button>
              </div>
              {details?.redirect_uri && (
                <p className="text-center text-xs break-all text-muted-foreground">
                  Redirects to {details.redirect_uri}
                </p>
              )}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
