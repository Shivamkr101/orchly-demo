'use client';

import { ExclamationCircleIcon, ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';
import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { toast } from '@/components/ui/toast';
import type { IntegrationProvider } from '@/lib/integrations/providers';
import type { Connection } from '@/lib/integration-service';
import { Ga4Settings } from './Ga4Settings';
import { BingSiteSettings, GscSiteSettings, type GscSiteProps } from './SiteSettings';
import { OAuthConnectButton } from './OAuthConnectButton';

export interface IntegrationFormProps extends GscSiteProps {
  provider: IntegrationProvider;
  existingConnection?: Connection;
  onSave: (saved: { id: string }) => void;
  onCancel: () => void;
  onDelete?: () => void;
  extraSections?: React.ReactNode;
}

/** The Settings or Connect section of a provider's drawer. */
export function IntegrationForm(props: IntegrationFormProps) {
  const { provider, workspaceId, existingConnection, onSave, onCancel } = props;

  // For OAuth providers, show different UI
  if (provider.authType === 'oauth') {
    return (
      <div className="flex flex-col gap-6">
        {existingConnection ? (
          <div className="flex flex-col gap-5">
            {/* Google Search Console site configuration */}
            {provider.id === 'google_search_console' && <GscSiteSettings {...props} />}

            {/* Without this the only place to pick a Bing site was the post-OAuth modal, so a
                missed modal left the integration permanently unusable with no way back. */}
            {provider.id === 'bing_webmaster_tools' && (
              <BingSiteSettings connectionId={existingConnection.id} onSetupChanged={props.onSetupChanged} />
            )}

            {/* Google Analytics property and event configuration */}
            {provider.id === 'google_analytics' && (
              <Ga4Settings workspaceId={workspaceId} existingConnection={existingConnection} onSave={onSave} />
            )}
          </div>
        ) : (
          // Not connected OAuth provider
          <div className="flex flex-col gap-5">

            {/* Permission warning for Google Search Console */}
            {provider.id === 'google_search_console' && (
              <Alert tone="warning">
                <ExclamationCircleIcon />
                <AlertTitle>Permission required</AlertTitle>
                <AlertDescription className="flex flex-col items-start gap-1">
                  <span>
                    You must have <strong>Owner</strong> or <strong>Full User</strong> permission for your website in Google Search Console.
                    Restricted or Associate permissions will connect successfully but fail during data sync.
                  </span>
                  <a
                    href="https://search.google.com/search-console"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                  >
                    Verify your permissions in GSC
                    <ArrowTopRightOnSquareIcon className="size-3.5" />
                  </a>
                </AlertDescription>
              </Alert>
            )}

            <OAuthConnectButton provider={provider} onCancel={onCancel} />
          </div>
        )}

      </div>
    );
  }

  return <ApiKeyForm {...props} />;
}

/** API key providers: the provider's fields, saved through the server, which encrypts secrets. */
function ApiKeyForm({ provider, workspaceId, existingConnection, onSave, extraSections }: IntegrationFormProps) {
  const [formData, setFormData] = useState({
    name: '',
    apiKey: '',
    oauthPreference: 'redirect' // 'redirect', 'popup'
  });
  const [isLoading, setIsLoading] = useState(false);

  // Load user's OAuth preference from localStorage
  useEffect(() => {
    const savedPreference = localStorage.getItem('oauth-preference');
    if (savedPreference) {
      setFormData(prev => ({ ...prev, oauthPreference: savedPreference }));
    }
  }, []);

  useEffect(() => {
    if (existingConnection?.config) {
      setFormData(prev => ({ ...prev, ...existingConnection.config }));
    }
  }, [existingConnection]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // WordPress connects only through the plugin (WordPressConnectCard); there are no credentials to save.
    if (provider.id === 'wordpress') return;
    setIsLoading(true);

    try {
      const name = formData.name || existingConnection?.name || `${provider.name} Integration`;
      const integrationType = provider.authType === 'oauth' ? 'oauth' : 'api_key';

      // Providers with secrets: detect a password/api_key field and store as secret
      const secretField = provider.fields?.find((f) => f.type === 'password' || f.name === 'api_key' || f.name?.toLowerCase().includes('token'));
      // Saved through the server, which encrypts the credential before it is stored (SEC-12).
      // The form holds every provider field, not only the three it starts with.
      const fields: Record<string, unknown> = formData;
      let config: Record<string, unknown>;
      let secret: { value: string; keyName: string } | null = null;
      if (secretField) {
        const { [secretField.name]: secretValueRaw, ...publicConfig } = fields;
        config = publicConfig;
        secret = { value: String(secretValueRaw ?? ''), keyName: secretField.name };
      } else {
        // Only real settings go into config: the form also holds UI state (name, OAuth preference)
        // that does not belong there.
        const { name: _name, oauthPreference: _pref, apiKey, ...settings } = fields;
        config = apiKey ? { ...settings, apiKey } : settings;
      }
      const res = await fetch('/api/integrations/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          connectionId: existingConnection?.id || null,
          provider: provider.id,
          name,
          integrationType,
          providerCategory: provider.category,
          description: provider.description,
          config,
          secret,
        }),
      });
      const saved = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !saved?.id) throw new Error(saved?.error || 'Failed to save integration');
      onSave({ id: saved.id });
    } catch (error) {
      toast.error("Error", { description: "Failed to save integration" });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={handleSubmit} className="flex flex-col gap-6">
        <div className="flex flex-col gap-4">

          {(provider.fields ?? []).map((field) => {
            /*
             * Secrets are never read back to the browser, so this field is always blank on an
             * edit even when a key IS stored. That read as "you must enter it again", when in
             * fact POST /api/integrations/connections keeps the existing secret if this is left
             * empty. Say so, rather than leaving an empty box that implies the opposite.
             */
            const isSecret =
              field.type === 'password' || field.name === 'api_key' || field.name?.toLowerCase().includes('token');
            const hasStoredSecret = isSecret && !!existingConnection?.secret_id;
            return (
              <Field
                key={field.name}
                label={field.label}
                htmlFor={field.name}
                hint={hasStoredSecret ? 'Saved. Leave blank to keep it, or enter a new key to replace it.' : field.helpText}
              >
                <Input
                  id={field.name}
                  type={field.type}
                  value={formData[field.name as keyof typeof formData] || ''}
                  onChange={(e) => setFormData({ ...formData, [field.name]: e.target.value })}
                  placeholder={hasStoredSecret ? '••••••••••••••••' : field.placeholder}
                  // A stored secret means this can stay empty, whatever the provider says.
                  required={field.required && !hasStoredSecret}
                />
              </Field>
            );
          })}
        </div>

        <Button type="submit" className="self-start" loading={isLoading}>
          {existingConnection ? 'Save changes' : `Connect ${provider.name}`}
        </Button>
      </form>

      {extraSections}
    </div>
  );
}
