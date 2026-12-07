'use client';

import { fetchActiveConnections, oauthAuthUrl, rememberOAuthReturn } from './shared';
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';
import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import type { IntegrationProvider } from '@/lib/integrations/providers';
import { useWorkspaceStore } from '@/stores/workspace-store';

/**
 * "Connect <provider>" for an OAuth provider that is not connected yet: starts the provider's
 * sign-in, by full-page redirect or (when the user prefers it) a popup.
 */
export function OAuthConnectButton({ provider, onCancel }: { provider: IntegrationProvider; onCancel: () => void }) {
  const [isOAuthLoading, setIsOAuthLoading] = useState(false);
  // 'redirect' or 'popup'
  const [oauthPreference, setOauthPreference] = useState('redirect');

  // Load user's OAuth preference from localStorage
  useEffect(() => {
    const savedPreference = localStorage.getItem('oauth-preference');
    if (savedPreference) {
      setOauthPreference(savedPreference);
    }
  }, []);

  const handleOAuthSignIn = async () => {
    setIsOAuthLoading(true);
    try {
      const workspaceId = useWorkspaceStore.getState().currentWorkspace?.id;
      if (!workspaceId) throw new Error('No workspace selected.');
      const authUrl = await oauthAuthUrl({ provider: provider.id, workspaceId });

      // For OAuth callback integrations, prefer full page redirect due to COOP policies
      // Only use popup if explicitly requested and not on mobile
      const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
      const shouldUsePopup = oauthPreference === 'popup' && !isMobile;
      
      if (!shouldUsePopup) {
        // Use full page redirect, coming back to where it started (a chat card, or Settings).
        rememberOAuthReturn();
        window.location.href = authUrl;
      } else {
        // Use popup with fallback
        const popup = window.open(
          authUrl,
          'oauth-popup',
          'width=500,height=600,scrollbars=yes,resizable=yes'
        );

        // Check if popup was blocked
        if (!popup || popup.closed || typeof popup.closed === 'undefined') {
          // Popup was blocked, fall back to redirect
          toast("Popup blocked", { description: "Redirecting to complete authorization..." });
          rememberOAuthReturn();
          window.location.href = authUrl;
          return;
        }

        // Listen for OAuth completion
        const handleMessage = (event: MessageEvent) => {
          if (event.data.type === 'oauth-complete') {
            popup?.close();
            window.removeEventListener('message', handleMessage);
            
            // Small delay to ensure popup is fully closed and doesn't affect main window
            setTimeout(async () => {
              setIsOAuthLoading(false);
              
              try {
                if (!workspaceId) return;
                // Check if the new connection exists
                const newConnections = await fetchActiveConnections(workspaceId, provider.id);
                
                if (newConnections && newConnections.length > 0) {
                  // Connection was successfully created
                  toast("Success!", { description: `Successfully connected to ${provider.name}` });
                  onCancel(); // Close the drawer and trigger refresh
                } else {
                  // Connection was not created - show error
                  toast.error("Connection Failed", { description: `OAuth completed but failed to create ${provider.name} connection. Please try again.` });
                }
              } catch {
                toast.error("Verification Failed", { description: `Unable to verify ${provider.name} connection. Please refresh the page.` });
              }
            }, 200);
          }
        };

        window.addEventListener('message', handleMessage);

        // Clean up if popup is closed manually
        const checkClosed = setInterval(() => {
          if (popup?.closed) {
            setIsOAuthLoading(false);
            clearInterval(checkClosed);
            window.removeEventListener('message', handleMessage);
          }
        }, 1000);
      }

    } catch (error) {
      setIsOAuthLoading(false);
      toast.error("Error", { description: error instanceof Error ? error.message : "Failed to initiate OAuth" });
    }
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <Button onClick={handleOAuthSignIn} size="lg" loading={isOAuthLoading}>
        {!isOAuthLoading && <ArrowTopRightOnSquareIcon />}
        {isOAuthLoading ? `Redirecting to ${provider.name}...` : `Connect ${provider.name}`}
      </Button>
      <p className="text-xs text-muted-foreground">
        You sign in on {provider.name}. Tokens are encrypted at rest (AES-256).
      </p>
    </div>
  );
}
