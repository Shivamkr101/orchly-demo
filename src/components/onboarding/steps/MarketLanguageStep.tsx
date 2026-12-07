'use client';

import { Combobox } from '@/components/ui/combobox';
import { Field } from '@/components/ui/field';
import { COUNTRY_OPTIONS } from '@/lib/constants/countries';
import { LANGUAGE_OPTIONS } from '@/lib/constants/languages';
import type { Wizard } from '../actions';

/** The market_language step: the market and language topics, prompts and keywords are generated for. */
export function MarketLanguageStep({ w }: { w: Wizard }) {
  const {
    data, setData,
  } = w;

  return (
    /* One per row, not two columns. Both are searchable comboboxes over long lists, and side
       by side in a 34rem column each got half the width of the names it has to show. */
    <div className="space-y-6">
      <Field label="Primary Market *" hint="Your primary target market">
        <Combobox
          options={COUNTRY_OPTIONS}
          value={data.primaryMarket}
          onValueChange={(value) => setData({ ...data, primaryMarket: value })}
          placeholder="Select country"
          searchPlaceholder="Search countries..."
          emptyMessage="No country found."
        />
      </Field>
      <Field label="Primary Language *" hint="Language for generating topics and prompts">
        <Combobox
          options={LANGUAGE_OPTIONS}
          value={data.primaryLanguage}
          onValueChange={(value) => setData({ ...data, primaryLanguage: value })}
          placeholder="Select language"
          searchPlaceholder="Search languages..."
          emptyMessage="No language found."
        />
      </Field>
    </div>
  );
}
