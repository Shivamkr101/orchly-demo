-- Runs on fresh databases only (self-hosted installs and local resets), never on Orchly Cloud.
-- Reference rows the app reads but no user creates. Re-runnable: every insert skips rows that exist.
-- No customer data, no Orchly business data, no secrets. See docs/platform/database.md (Seed).

-- Marks the install as the community edition, which lifts plan limits (see instance_settings).
-- This row is the community "plan": org_limits_internal reads it before any subscription, so no
-- subscription_plan_base or subscription_plan_prices rows are needed (those are Orchly Cloud pricing).
insert into public.instance_settings (id, edition) values (true, 'community') on conflict (id) do nothing;

-- Spend surfaces, mirroring USAGE_FEATURES in src/lib/services/usage-features.ts (the source of
-- truth). The spend views join usage_events to this table; a feature missing here shows as unlabelled.
-- Production also keeps inactive rows for historical feature names; a fresh install has no history.
insert into public.usage_feature_catalog (feature, canonical, label, area, funding, active) values
  ('agent-run', 'agent-run', 'Agent run', 'agent', 'credits', true),
  ('agent-chat', 'agent-chat', 'Agent chat', 'agent', 'credits', true),
  ('doc-chat', 'doc-chat', 'Document editor chat', 'agent', 'credits', true),
  ('collection-column', 'collection-column', 'Collection AI column', 'agent', 'credits', true),
  ('image-generation', 'image-generation', 'Image generation', 'agent', 'credits', true),
  ('content-brief', 'content-brief', 'Content brief', 'content', 'credits', true),
  ('site-health', 'site-health', 'Site Health crawl', 'content', 'credits', true),
  ('site-fix', 'site-fix', 'Site fix pull request', 'content', 'credits', true),
  ('outreach-writer', 'outreach-writer', 'Outreach email', 'outreach', 'credits', true),
  ('outreach-classify', 'outreach-classify', 'Reply classification', 'outreach', 'credits', true),
  ('contact-enrichment', 'contact-enrichment', 'Contact enrichment', 'outreach', 'credits', true),
  ('social-comment', 'social-comment', 'Social comment', 'outreach', 'credits', true),
  ('social-listening', 'social-listening', 'Social listening scan', 'outreach', 'free', true),
  ('web-search', 'web-search', 'Web search', 'research', 'credits', true),
  ('web-scrape', 'web-scrape', 'Page scrape', 'research', 'credits', true),
  ('serp-snapshot', 'serp-snapshot', 'SERP snapshot', 'research', 'credits', true),
  ('screenshot', 'screenshot', 'Screenshot', 'research', 'credits', true),
  ('keyword-research', 'keyword-research', 'Keyword research', 'research', 'credits', true),
  ('backlink-data', 'backlink-data', 'Backlink data', 'research', 'credits', true),
  ('seo-research', 'seo-research', 'SEO Research', 'research', 'credits', true),
  ('prompt-tracking', 'prompt-tracking', 'Prompt scan', 'visibility', 'quota', true),
  ('prompt-tracking-detection', 'prompt-tracking-detection', 'Brand detection', 'visibility', 'quota', true),
  ('prompt-tracking-sentiment', 'prompt-tracking-sentiment', 'Sentiment scoring', 'visibility', 'quota', true),
  ('citation-page-scan', 'citation-page-scan', 'Citation page scan', 'visibility', 'quota', true),
  ('page-embeddings', 'page-embeddings', 'Embeddings', 'visibility', 'quota', true),
  ('shopping-visibility', 'shopping-visibility', 'Shopping visibility', 'visibility', 'quota', true),
  ('topics-generator', 'topics-generator', 'Topic generation', 'visibility', 'quota', true),
  ('prompts-generator', 'prompts-generator', 'Prompt generation', 'visibility', 'quota', true),
  ('perception-scan', 'perception-scan', 'Perception scan', 'visibility', 'quota', true),
  ('perception-analysis', 'perception-analysis', 'Perception analysis', 'visibility', 'quota', true),
  ('brand-kit-generator', 'brand-kit-generator', 'Brand kit setup', 'platform', 'free', true),
  ('brand-brain', 'brand-brain', 'Brand Brain upkeep', 'platform', 'free', true),
  ('keyword-generator', 'keyword-generator', 'Keyword suggestions', 'platform', 'free', true),
  ('content-index', 'content-index', 'Content index crawl', 'platform', 'free', true),
  ('onboarding-scrape', 'onboarding-scrape', 'Onboarding scrape', 'platform', 'free', true),
  ('recommendation-engine', 'recommendation-engine', 'Recommendations', 'platform', 'free', true),
  ('other', 'other', 'Unclassified', 'platform', 'free', true)
on conflict (feature) do nothing;

-- Built-in agents that migrations do not create (they predate the baseline, which holds no rows).
-- The landing-page, skills-library and reporting agents come from their own migrations. Each row is
-- an anchor (id, name, face, inputs, outputs); instructions and access are read from the agent
-- platform's code, which only paid builds include.
-- The unique key (workspace_id, slug) treats NULLs as distinct, so "on conflict" cannot match a
-- built-in row; "where not exists" is the idempotency check instead.
insert into public.agents
  (workspace_id, slug, name, description, icon, icon_theme, is_prebuilt, model, allowed_skills, default_autonomy, domain,
   input_schema, title_template, output_schema, access, instructions)
select null, v.slug, v.name, v.description, v.icon, v.icon_theme, true, 'anthropic/claude-sonnet-5', v.skills::jsonb,
       v.autonomy, v.domain, v.input_schema::jsonb, v.title_template, v.output_schema::jsonb, '[]'::jsonb,
       'Defined in code: see prebuilt-agents.ts or super-agent.ts.'
from (values
  ('orchly-assistant', 'Ask Orchly',
   'Answers anything about your data, writes and edits content, and runs your agents.',
   'Sparkles', 'pink', '[]', 'approve', 'content', '[]', null, '[]'),
  ('article-writer', 'Article Writer',
   'Researches and writes an on-brand, AEO-optimized article for review.',
   'PenLine', 'blue', '["aeo-article-writing"]', 'approve', 'content',
   '[{"key": "primary_keyword", "bulk": true, "type": "text", "label": "Primary keyword / topic", "required": true, "placeholder": "e.g. ai visibility"}]',
   'Write new article for "{primary_keyword}"', '[{"key": "documentId", "label": "Article"}]'),
  ('article-refresher', 'Article Refresher',
   'Updates a decaying page with fresh facts, new sub-topics, and stronger links.',
   'RefreshCw', 'sky', '["content-refresh", "aeo-article-writing"]', 'approve', 'content',
   '[{"key": "page_url", "bulk": true, "type": "url", "label": "Page URL", "required": true, "placeholder": "https://…/blog/post"}]',
   'Refresh {page_url}', '[{"key": "documentId", "label": "Article"}]'),
  ('link-enricher', 'Internal & External Link Enricher',
   'Adds relevant internal links and authoritative outbound citations to a page.',
   'Link2', 'amber', '["link-enrichment"]', 'auto', 'content',
   '[{"key": "page_url", "bulk": true, "type": "url", "label": "Page URL", "required": true, "placeholder": "https://…"}]',
   'Enrich links on {page_url}', '[{"key": "documentId", "label": "Updated article"}]'),
  ('content-translator', 'Content Translator',
   'Translates an existing page into another language, localized and on-brand.',
   'Languages', 'emerald', '["content-translation"]', 'approve', 'content',
   '[{"key": "page_url", "bulk": true, "type": "url", "label": "Page URL", "required": true, "placeholder": "https://…"}, {"key": "target_language", "type": "text", "label": "Target language", "required": true, "placeholder": "e.g. Spanish"}]',
   'Translate {page_url} to {target_language}', '[{"key": "documentId", "label": "Translated article"}]'),
  ('meta-optimizer', 'Meta & Schema Optimizer',
   'Writes optimized page metadata (title, description, canonical, social tags) and valid JSON-LD structured data.',
   'Code2', null, '["schema-meta"]', 'approve', 'content',
   '[{"key": "page_url", "type": "url", "label": "Page URL", "required": true}]',
   null, '[{"key": "summary", "label": "What was changed"}]'),
  ('outreach-builder', 'Outreach Builder',
   'Finds the angle and drafts a value-first outreach pitch to earn a backlink or AI-citation mention on a specific page.',
   'Send', null, '["citation-outreach", "citation-gap"]', 'approve', 'offsite',
   '[{"key": "prospect_url", "type": "url", "label": "Prospect page URL", "required": true}]',
   null, '[{"key": "summary", "label": "Outreach draft"}]'),
  ('site-health-fixer', 'Site Health Agent',
   'Reads the Site Health audit and turns a finding into the exact change — applied where your stack allows it, written up where it does not.',
   'Stethoscope', null, '["ai-readiness-audit"]', 'approve', 'site_health', '[]', 'Fix: {check}', '[]')
) as v(slug, name, description, icon, icon_theme, skills, autonomy, domain, input_schema, title_template, output_schema)
where not exists (select 1 from public.agents a where a.workspace_id is null and a.slug = v.slug);
