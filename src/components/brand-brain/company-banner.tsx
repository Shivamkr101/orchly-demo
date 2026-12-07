'use client';
import { PencilIcon } from '@heroicons/react/24/outline'

/**
 * The company at the top of Brand Brain: its logo (the site's favicon), name, website, market and
 * language on the brand banner. Overview and Company both open with it; Company adds "Edit profile",
 * a dialog over the same profile fields.
 */
import { useState } from 'react';
import { ProfileBanner } from '@/components/ui/brand-hero';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Combobox } from '@/components/ui/combobox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { COUNTRY_OPTIONS } from '@/lib/constants/countries';
import { LANGUAGE_OPTIONS } from '@/lib/constants/languages';
import { getFaviconFromUrl } from '@/lib/favicon';
import type { BrainApi, BrainData, BrainProfileRow } from './use-brain';
import { bareHost, withScheme } from '@/lib/url';

// "English (English)" reads twice; show the name once when it is its own native name.
const label = (options: { value: string; label: string }[], v: string | null | undefined) =>
  v ? options.find((o) => o.value === v)?.label.replace(/^(.+) \(\1\)$/, '$1') ?? v : null;

export function CompanyBanner({ data, api, actions, editable = false }: { data: BrainData; api: BrainApi; actions?: React.ReactNode; editable?: boolean }) {
  const [editing, setEditing] = useState(false);
  const p = data.profile;
  const url = p?.brand_url?.trim();
  return (
    <>
      <ProfileBanner
        logo={url ? getFaviconFromUrl(url, 128) : null}
        name={p?.brand_name || 'Your company'}
        meta={[
          url && <a key="url" href={withScheme(url)} target="_blank" rel="noopener noreferrer" className="text-interactive hover:underline">{bareHost(url) ?? url}</a>,
          label(COUNTRY_OPTIONS, p?.primary_market),
          label(LANGUAGE_OPTIONS, p?.primary_language),
        ]}
        actions={<>{editable && <Button variant="secondary" onClick={() => setEditing(true)}><PencilIcon />Edit profile</Button>}{actions}</>}
      />
      {editable && <EditProfileDialog key={String(editing)} open={editing} onClose={() => setEditing(false)} profile={p} api={api} />}
    </>
  );
}

function EditProfileDialog({ open, onClose, profile, api }: { open: boolean; onClose: () => void; profile: BrainProfileRow | null; api: BrainApi }) {
  const initial = {
    brand_name: profile?.brand_name ?? '',
    brand_url: profile?.brand_url ?? '',
    primary_market: profile?.primary_market ?? '',
    primary_language: profile?.primary_language ?? '',
    aliases: (profile?.aliases ?? []).join(', '),
  };
  const [form, setForm] = useState(initial);
  const set = (k: keyof typeof initial) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const save = () => {
    const patch: Partial<BrainProfileRow> = {};
    if (form.brand_name !== initial.brand_name) patch.brand_name = form.brand_name;
    if (form.brand_url !== initial.brand_url) patch.brand_url = form.brand_url;
    if (form.primary_market !== initial.primary_market) patch.primary_market = form.primary_market;
    if (form.primary_language !== initial.primary_language) patch.primary_language = form.primary_language;
    if (form.aliases !== initial.aliases) patch.aliases = form.aliases.split(',').map((s) => s.trim()).filter(Boolean);
    if (Object.keys(patch).length) void api.saveProfile(patch);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit profile</DialogTitle><DialogDescription>Every agent starts from these.</DialogDescription></DialogHeader>
        <form className="contents" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <DialogBody className="flex flex-col gap-4">
            <Field label="Name"><Input autoFocus value={form.brand_name} onChange={(e) => set('brand_name')(e.target.value)} /></Field>
            <Field label="Website"><Input value={form.brand_url} onChange={(e) => set('brand_url')(e.target.value)} placeholder="https://example.com" /></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Primary market">
                <Combobox options={COUNTRY_OPTIONS} value={form.primary_market} onValueChange={set('primary_market')} placeholder="Select country" searchPlaceholder="Search countries" emptyMessage="No country found." />
              </Field>
              <Field label="Language">
                <Combobox options={LANGUAGE_OPTIONS} value={form.primary_language} onValueChange={set('primary_language')} placeholder="Select language" searchPlaceholder="Search languages" emptyMessage="No language found." />
              </Field>
            </div>
            <Field label="Other names" hint="Used to spot you in AI answers.">
              <Input value={form.aliases} onChange={(e) => set('aliases')(e.target.value)} placeholder="e.g. Source Loop, SL" />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit">Save profile</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
