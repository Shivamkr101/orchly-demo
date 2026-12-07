'use client';

import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { toast } from '@/components/ui/toast';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CheckboxField } from '@/components/ui/checkbox';
import { describeGoogleSetupError } from '@/lib/integrations/google-setup';
import type { Connection } from '@/lib/integration-service';
import { useWorkspaceStore } from '@/stores/workspace-store';
import { messageOf } from '@/lib/errors';
import { Loading, fetchConnection, saveGa4Property } from './shared';

/** A property from GET /api/integrations/ga4/properties. */
interface Ga4Property { propertyId: string; propertyName?: string; measurementId?: string; websiteUrl?: string }
/** An event from GET /api/integrations/ga4/events. */
interface Ga4Event { name: string; displayName?: string; description?: string }

/** A connected GA4 account: pick the property to track and the conversion events to count. */
export function Ga4Settings({ workspaceId, existingConnection, onSave }: {
  workspaceId: string;
  existingConnection: Connection;
  onSave: (saved: { id: string }) => void;
}) {
  const [isLoading, setIsLoading] = useState(false);
  const { currentWorkspace } = useWorkspaceStore();

  const [ga4Properties, setGa4Properties] = useState<Ga4Property[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('');
  const [ga4Events, setGa4Events] = useState<Ga4Event[]>([]);
  const [selectedEvents, setSelectedEvents] = useState<string[]>([]);
  // True until the first answer: the effect below runs after the first paint, and a frame of
  // "No properties available" before it is a wrong answer, not a loading state.
  const [loadingProperties, setLoadingProperties] = useState(true);
  const [loadingEvents, setLoadingEvents] = useState(false);

  // Load GA4 properties and events when connection exists
  useEffect(() => {
    if (existingConnection) {
      loadGA4Properties();
      loadExistingGA4Property();
    }
  }, [existingConnection?.id]);

  const loadExistingGA4Property = async () => {
    const propertyId = existingConnection?.config?.property_id;
    if (typeof propertyId === 'string' && propertyId) setSelectedPropertyId(propertyId);
  };

  // Load events when property is selected
  useEffect(() => {
    if (existingConnection && selectedPropertyId) {
      loadGA4Events();
      loadSavedEvents();
    }
  }, [existingConnection?.id, selectedPropertyId]);

  const loadGA4Properties = async () => {
    if (!existingConnection?.id) { setLoadingProperties(false); return; }
    setLoadingProperties(true);
    try {
      const res = await fetch(`/api/integrations/ga4/properties?connection_id=${existingConnection.id}`);
      const data = (await res.json().catch(() => ({}))) as { properties?: Ga4Property[] };
      if (!res.ok) {
        // Say what actually went wrong and whether reconnecting is the fix. A blanket "failed"
        // message looks the same as a transient network error.
        const described = describeGoogleSetupError(res.status, data);
        setGa4Properties([]);
        toast.error(described.needsReconnect ? 'Reconnect required' : 'Could not load properties', { description: described.message });
        return;
      }
      setGa4Properties(data.properties || []);
      // Auto-select first property if only one
      if (data.properties?.length === 1) {
        setSelectedPropertyId(data.properties[0].propertyId);
      }
    } catch (error) {
      toast.error('Error', { description: messageOf(error) });
    } finally {
      setLoadingProperties(false);
    }
  };

  const loadGA4Events = async () => {
    if (!existingConnection?.id || !selectedPropertyId) return;
    setLoadingEvents(true);
    try {
      const res = await fetch(`/api/integrations/ga4/events?connection_id=${existingConnection.id}&property_id=${selectedPropertyId}`);
      if (!res.ok) throw new Error('Failed to load events');
      const data = (await res.json()) as { events?: Ga4Event[] };
      setGa4Events(data.events || []);
    } catch (error) {
      toast.error('Error', { description: messageOf(error) });
    } finally {
      setLoadingEvents(false);
    }
  };

  const loadSavedEvents = async () => {
    if (!selectedPropertyId) return;
    try {
      const res = await fetch(`/api/integrations/ga4/conversion-events?workspace_id=${workspaceId}&property_id=${selectedPropertyId}`);
      if (res.ok) {
        const data = (await res.json()) as { events?: { event_name: string }[] };
        setSelectedEvents((data.events || []).map((e) => e.event_name));
      }
    } catch {
      // Ignore errors, just means no saved events yet
    }
  };

  const handleSaveGA4Property = async () => {
    if (!selectedPropertyId || !existingConnection?.id) return;
    setIsLoading(true);
    try {
      const selectedProperty = ga4Properties.find(p => p.propertyId === selectedPropertyId);

      // Save property configuration in connections.config, then initialize sync status
      await saveGa4Property({
        connectionId: existingConnection.id,
        workspaceId,
        baseConfig: existingConnection.config || {},
        propertyId: selectedPropertyId,
        property: selectedProperty,
      });

      toast('Success', { description: `Property "${selectedProperty?.propertyName || selectedPropertyId}" configured successfully` });

      // Fire-and-forget: kick off the first-time GA4 → Tinybird backfill (the daily cron self-heals as a fallback).
      if (currentWorkspace?.slug) {
        fetch(`/api/analytics/ga/backfill?workspace=${currentWorkspace.slug}`, { method: 'POST' }).catch(() => {});
      }

      // Reload connection to get updated config
      const updatedConnection = await fetchConnection(existingConnection.id);

      if (updatedConnection) {
        // Trigger parent to reload connections
        onSave({ id: existingConnection.id });
      }

      // Reload to show events
      await loadGA4Events();
      await loadSavedEvents();
    } catch (error) {
      toast.error('Error', { description: messageOf(error) });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveGA4Events = async () => {
    if (!selectedPropertyId || !existingConnection?.id) return;
    setIsLoading(true);
    try {
      const eventsToSave = ga4Events
        .filter(e => selectedEvents.includes(e.name))
        .map(e => ({ name: e.name, displayName: e.displayName }));

      const res = await fetch('/api/integrations/ga4/conversion-events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          property_id: selectedPropertyId,
          connection_id: existingConnection.id,
          events: eventsToSave
        })
      });

      if (!res.ok) throw new Error('Failed to save events');

      toast('Success', { description: `Saved ${eventsToSave.length} conversion event(s)` });
    } catch (error) {
      toast.error('Error', { description: messageOf(error) });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <Field label="GA4 property" htmlFor="ga4-property" hint="Select the Google Analytics property to track. This is required to activate the integration.">
        {loadingProperties ? (
          <Loading>Loading properties...</Loading>
        ) : (
          <>
            <Select value={selectedPropertyId} onValueChange={setSelectedPropertyId}>
              <SelectTrigger id="ga4-property">
                <SelectValue placeholder={ga4Properties.length ? 'Select a property' : 'No properties available'} />
              </SelectTrigger>
              <SelectContent>
                {ga4Properties.map((prop) => (
                  <SelectItem key={prop.propertyId} value={prop.propertyId}>
                    {prop.propertyName || prop.propertyId}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedPropertyId ? (
              <Button type="button" onClick={handleSaveGA4Property} disabled={isLoading} className="mt-2 self-start">
                {isLoading ? 'Saving...' : 'Save property'}
              </Button>
            ) : (
              <Alert tone="warning">
                <AlertDescription>Select and save a property to activate this integration.</AlertDescription>
              </Alert>
            )}
          </>
        )}
      </Field>

      {selectedPropertyId && (
        <Field label="Conversion events" hint="Select which conversion events to track in your analytics.">
          {loadingEvents ? (
            <Loading>Loading events...</Loading>
          ) : ga4Events.length === 0 ? (
            <EmptyState variant="section" title="No conversion events on this property" />
          ) : (
            <Card>
              <div className="flex max-h-60 flex-col gap-3 overflow-y-auto p-3">
                {ga4Events.map((event) => (
                  <CheckboxField
                    key={event.name}
                    checked={selectedEvents.includes(event.name)}
                    onCheckedChange={(checked) => setSelectedEvents(checked
                      ? [...selectedEvents, event.name]
                      : selectedEvents.filter((e) => e !== event.name))}
                    label={event.displayName}
                    description={<>{event.description && <span className="block">{event.description}</span>}<span className="font-mono">{event.name}</span></>}
                  />
                ))}
              </div>
            </Card>
          )}
          {selectedEvents.length > 0 && (
            <Button type="button" onClick={handleSaveGA4Events} disabled={isLoading} className="mt-2 self-start">
              {isLoading ? 'Saving...' : `Save ${selectedEvents.length} event(s)`}
            </Button>
          )}
        </Field>
      )}
    </>
  );
}
