/**
 * Release and security update emails. The owner of a self-hosted install can give an email
 * address and a company name on Settings, Install; the install sends them to Orchly Cloud with its
 * install id and keeps a copy on its instance_settings row, so the page can show them and
 * unsubscribe. Nothing leaves the install until the owner subscribes, and the install ping never
 * carries them. The receiving end is /api/telemetry/updates on Orchly Cloud.
 */
import { z } from 'zod';
import type { Db } from '@/lib/supabase/db';

const UPDATES_URL = 'https://app.orchly.ai/api/telemetry/updates';

export const updateContactSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  company: z.string().trim().max(120).optional().transform((c) => c || null),
});

export type UpdateContact = z.infer<typeof updateContactSchema>;

/** What Orchly Cloud accepts: the contact and the install it belongs to. */
export const updateSubscriptionSchema = updateContactSchema.extend({ install_id: z.string().uuid() });

export const updateUnsubscribeSchema = z.object({ install_id: z.string().uuid() });

/** The contact this install has subscribed with, or null. */
export async function updateContact(db: Db): Promise<UpdateContact | null> {
  const { data, error } = await db.from('instance_settings').select('updates_email, updates_company').eq('id', true).maybeSingle();
  if (error) throw error;
  return data?.updates_email ? { email: data.updates_email, company: data.updates_company } : null;
}

async function installId(db: Db): Promise<string> {
  const { data, error } = await db.from('instance_settings').select('install_id').eq('id', true).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Only a self-hosted install can subscribe to update emails.');
  return data.install_id;
}

async function callCloud(method: 'POST' | 'DELETE', body: object): Promise<void> {
  const res = await fetch(UPDATES_URL, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Orchly could not be reached (HTTP ${res.status}). Try again later.`);
}

/** Sends the contact to Orchly Cloud, then records it on this install. */
export async function subscribeToUpdates(db: Db, contact: UpdateContact): Promise<void> {
  await callCloud('POST', { install_id: await installId(db), ...contact });
  const { error } = await db
    .from('instance_settings')
    .update({ updates_email: contact.email, updates_company: contact.company })
    .eq('id', true);
  if (error) throw error;
}

/** Removes this install's contact from Orchly Cloud, then from this install. */
export async function unsubscribeFromUpdates(db: Db): Promise<void> {
  await callCloud('DELETE', { install_id: await installId(db) });
  const { error } = await db.from('instance_settings').update({ updates_email: null, updates_company: null }).eq('id', true);
  if (error) throw error;
}
