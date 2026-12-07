-- The schema of every edition, from an empty database. Later changes are new migrations after this one.

-- A fresh Supabase database gives anon, authenticated and service_role every right on whatever postgres creates in
-- public. The migrations revoke that (logged-out visitors hold nothing), but a dump records only
-- grants, so revoke Supabase's defaults before any object exists. The grants below then restore
-- exactly what each object and the final defaults should have.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;




SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";






CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";






CREATE SCHEMA IF NOT EXISTS "private";


ALTER SCHEMA "private" OWNER TO "postgres";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "private"."owns_storage_path"("p_bucket" "text", "p_name" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with folders as (select storage.foldername(p_name) as f)
  select case
    when p_bucket = 'attachments' then (
      case (select f[1] from folders)
        when 'grid-attachments' then
          (select f[2] from folders) in (select m.workspace_id::text from public.workspace_members m where m.user_id = auth.uid())
        when 'organization-branding' then
          (select f[2] from folders) in (select o.organization_id::text from public.organization_members o where o.user_id = auth.uid() and o.status = 'active')
        -- Older uploads used {workspace_id}/... at the top level.
        else
          (select f[1] from folders) in (select m.workspace_id::text from public.workspace_members m where m.user_id = auth.uid())
      end)
    when p_bucket = 'documents' then
      (select f[1] from folders) = 'workspace-logos'
      and left(storage.filename(p_name), 36) in (select m.workspace_id::text from public.workspace_members m where m.user_id = auth.uid())
    else false
  end
$$;


ALTER FUNCTION "private"."owns_storage_path"("p_bucket" "text", "p_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."accept_user_invitation"("invitation_token_param" "text", "accepting_user_id" "uuid") RETURNS json
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_caller uuid := auth.uid();
  inv organization_members%ROWTYPE;
  v_caller_email text;
  v_workspace_role text;
  v_granted uuid[];
BEGIN
  IF v_caller IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Please sign in to accept this invitation');
  END IF;

  IF accepting_user_id IS DISTINCT FROM v_caller THEN
    RETURN json_build_object('success', false, 'error', 'An invitation can only be accepted by the person signed in');
  END IF;

  SELECT * INTO inv
  FROM organization_members
  WHERE invitation_token = invitation_token_param
    AND status = 'pending'
    AND (expires_at IS NULL OR expires_at > now());

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Invalid or expired invitation');
  END IF;

  SELECT lower(u.email) INTO v_caller_email FROM auth.users u WHERE u.id = v_caller;

  IF inv.email IS NOT NULL AND lower(inv.email) IS DISTINCT FROM v_caller_email THEN
    RETURN json_build_object(
      'success', false,
      'wrong_account', true,
      'invited_email', inv.email,
      'error', format('This invitation was sent to %s, but you are signed in as %s.',
                      inv.email, COALESCE(v_caller_email, 'another account'))
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = inv.organization_id
      AND user_id = v_caller
      AND status = 'active'
      AND id <> inv.id
  ) THEN
    UPDATE organization_members
    SET status = 'inactive', updated_at = now()
    WHERE id = inv.id;

    RETURN json_build_object(
      'success', true,
      'already_member', true,
      'organization_id', inv.organization_id,
      'role', inv.role
    );
  END IF;

  UPDATE organization_members
  SET status = 'active',
      user_id = v_caller,
      accepted_at = now(),
      updated_at = now()
  WHERE id = inv.id;

  IF inv.invited_user_name IS NOT NULL THEN
    UPDATE profiles
    SET full_name = inv.invited_user_name,
        updated_at = now()
    WHERE id = v_caller
      AND (full_name IS NULL OR full_name = '');
  END IF;

  v_workspace_role := CASE WHEN inv.role = 'admin' THEN 'admin' ELSE 'editor' END;

  WITH granted AS (
    INSERT INTO workspace_members (workspace_id, user_id, role)
    SELECT w.id, v_caller, v_workspace_role
    FROM workspaces w
    WHERE w.id = ANY(COALESCE(inv.workspace_ids, '{}'::uuid[]))
      AND w.organization_id = inv.organization_id
    ON CONFLICT (workspace_id, user_id) DO NOTHING
    RETURNING workspace_id
  )
  SELECT COALESCE(array_agg(workspace_id), '{}'::uuid[]) INTO v_granted FROM granted;

  RAISE LOG 'accept_user_invitation: accepted user=% email=% member=% org=% role=% workspaces=%',
    v_caller, inv.email, inv.id, inv.organization_id, inv.role, v_granted;

  RETURN json_build_object(
    'success', true,
    'organization_id', inv.organization_id,
    'role', inv.role,
    'workspace_ids', v_granted
  );
END;
$$;


ALTER FUNCTION "public"."accept_user_invitation"("invitation_token_param" "text", "accepting_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_audit_log_append_only"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  raise exception 'admin_audit_log is append-only';
end;
$$;


ALTER FUNCTION "public"."admin_audit_log_append_only"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ai_prompts_auto_branding"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.branding_source = 'auto' THEN
    NEW.branding := CASE WHEN prompt_names_own_brand(NEW.workspace_id, NEW.prompt_text) THEN 'branded' ELSE 'non_branded' END;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."ai_prompts_auto_branding"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ai_prompts_clean_tag_ids"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.tag_ids IS NULL OR cardinality(NEW.tag_ids) = 0 THEN
    NEW.tag_ids := '{}';
    RETURN NEW;
  END IF;
  PERFORM 1 FROM prompt_tags
   WHERE id = ANY (NEW.tag_ids) AND workspace_id = NEW.workspace_id
   FOR KEY SHARE;
  SELECT coalesce(array_agg(x.id ORDER BY x.ord), '{}')
    INTO NEW.tag_ids
    FROM (
      SELECT u.id, min(u.ord) AS ord
        FROM unnest(NEW.tag_ids) WITH ORDINALITY AS u(id, ord)
       WHERE u.id IS NOT NULL
       GROUP BY u.id
    ) x
    JOIN prompt_tags t ON t.id = x.id AND t.workspace_id = NEW.workspace_id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."ai_prompts_clean_tag_ids"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ai_prompts_reset_auto_intent"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.intent_source = 'auto'
     AND (NEW.prompt_text IS DISTINCT FROM OLD.prompt_text OR OLD.intent_source = 'user') THEN
    NEW.intent := NULL;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."ai_prompts_reset_auto_intent"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."answer_agent_run"("p_run_id" "uuid", "p_action" "text", "p_note" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  update public.agent_threads
     set status = 'queued',
         state = state || jsonb_build_object('answer', p_action, 'answer_note', p_note),
         last_activity_at = now()
   where id = p_run_id
     and status = 'review'
     and state ? 'waiting'
     and p_action in ('approved', 'rejected')
  returning workspace_id;
$$;


ALTER FUNCTION "public"."answer_agent_run"("p_run_id" "uuid", "p_action" "text", "p_note" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."api_keys_limit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if (select count(*) from public.api_keys where organization_id = new.organization_id and revoked_at is null) >= 50 then
    raise exception 'An organization can have at most 50 active API keys. Revoke unused keys first.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."api_keys_limit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."api_usage_record_day"("p_rows" "jsonb") RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with rows as (
    select
      (r->>'organization_id')::uuid as organization_id,
      nullif(r->>'workspace_id', '')::uuid as workspace_id,
      nullif(r->>'api_key_id', '')::uuid as api_key_id,
      (r->>'day')::date as day,
      r->>'route' as route,
      r->>'surface' as surface,
      (r->>'request_count')::bigint as request_count
    from jsonb_array_elements(p_rows) r
    where exists (select 1 from public.organizations o where o.id = (r->>'organization_id')::uuid)
  ), ins as (
    insert into public.api_usage_daily (organization_id, workspace_id, api_key_id, day, route, surface, request_count)
    select organization_id,
      case when workspace_id is not null and exists (select 1 from public.workspaces w where w.id = rows.workspace_id) then workspace_id end,
      case when api_key_id is not null and exists (select 1 from public.api_keys k where k.id = rows.api_key_id) then api_key_id end,
      day, route, surface, request_count
    from rows
    on conflict (organization_id, day, route, surface,
                 coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid),
                 coalesce(api_key_id, '00000000-0000-0000-0000-000000000000'::uuid))
    do update set request_count = excluded.request_count
    returning 1
  )
  select count(*)::integer from ins;
$$;


ALTER FUNCTION "public"."api_usage_record_day"("p_rows" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_content_column_order"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_order text[] := array[
    'title', 'primary_keyword', 'target_page', 'priority', 'status', 'action', 'content_type',
    'agent_write', 'document_url',
    'agent', 'refreshed_document',
    'search_volume', 'keyword_difficulty',
    'detected_at', 'scheduled_for', 'published_at'
  ];
begin
  update grid_columns p
  set position = coalesce(array_position(v_order, p.key), 900)
  from grids d where d.id = p.grid_id and d.key = 'content';

  update grid_views v
  set visible = coalesce((
        select jsonb_agg(k order by coalesce(array_position(v_order, k), 900))
        from jsonb_array_elements_text(v.visible) k), '[]'::jsonb)
  from grids d where d.id = v.grid_id and d.key = 'content';
end;
$$;


ALTER FUNCTION "public"."apply_content_column_order"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."auth_user_id_by_email"("p_email" "text") RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$;


ALTER FUNCTION "public"."auth_user_id_by_email"("p_email" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."auto_generate_url_hash"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  NEW.url_hash := generate_url_hash(NEW.url);
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."auto_generate_url_hash"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."brain_nearest_items"("p_workspace_id" "uuid", "p_embedding" "extensions"."vector", "p_user_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 3) RETURNS TABLE("id" "uuid", "section" "text", "content" "text", "status" "text", "source" "text", "similarity" double precision)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  select i.id, i.section, i.content, i.status, i.source, 1 - (i.embedding <=> p_embedding)
    from public.brain_items i
   where i.workspace_id = p_workspace_id and i.embedding is not null and i.superseded_by is null
     and ((p_user_id is null and i.scope = 'workspace') or (p_user_id is not null and i.user_id = p_user_id))
   order by i.embedding <=> p_embedding
   limit p_limit
$$;


ALTER FUNCTION "public"."brain_nearest_items"("p_workspace_id" "uuid", "p_embedding" "extensions"."vector", "p_user_id" "uuid", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."brand_normalize_domain"("d" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  SELECT NULLIF(
    split_part(
      regexp_replace(regexp_replace(lower(btrim(d)), '^https?://', ''), '^www\.', ''),
      '/', 1),
    '')
$$;


ALTER FUNCTION "public"."brand_normalize_domain"("d" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."brand_normalize_name"("n" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  SELECT NULLIF(btrim(regexp_replace(lower(btrim(n)), '\s+', ' ', 'g')), '')
$$;


ALTER FUNCTION "public"."brand_normalize_name"("n" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."brand_resolver_snapshot"("p_workspace_id" "uuid") RETURNS json
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select json_build_object(
    'brands', coalesce((
      select json_agg(json_build_array(b.id, b.canonical_name, b.primary_domain, b.kind) order by b.id)
      from public.workspace_brands b
      where b.workspace_id = p_workspace_id
    ), '[]'::json),
    'aliases', coalesce((
      select json_agg(json_build_array(a.brand_id, a.alias, a.alias_type) order by a.id)
      from public.workspace_brand_aliases a
      where a.workspace_id = p_workspace_id
    ), '[]'::json)
  );
$$;


ALTER FUNCTION "public"."brand_resolver_snapshot"("p_workspace_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."brand_resolver_snapshot"("p_workspace_id" "uuid") IS 'Every brand and alias of a workspace in one call, for BrandResolver.load(). Invoker rights.';



CREATE OR REPLACE FUNCTION "public"."can_create_ai_visibility_prompt"("p_workspace_id" "uuid") RETURNS TABLE("can_create" boolean, "current_count" integer, "prompt_limit" integer, "plan_name" "text", "remaining_prompts" integer)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_org uuid; v_current_count integer; v_limits record;
begin
  if auth.uid() is not null and not exists (
    select 1 from workspace_members where workspace_id = p_workspace_id and user_id = auth.uid()
  ) then
    raise exception 'not a member of this workspace' using errcode = '42501';
  end if;

  select organization_id into v_org from workspaces where id = p_workspace_id;

  select count(*) into v_current_count
  from ai_prompts ap
  join workspaces w on w.id = ap.workspace_id
  where w.organization_id = v_org and ap.enabled = true;

  select * into v_limits from org_limits_internal(v_org);

  return query select
    (v_limits.prompt_limit is null or v_current_count < v_limits.prompt_limit),
    v_current_count,
    v_limits.prompt_limit,
    v_limits.plan_name,
    case when v_limits.prompt_limit is null then null
         else greatest(v_limits.prompt_limit - v_current_count, 0) end;
end;
$$;


ALTER FUNCTION "public"."can_create_ai_visibility_prompt"("p_workspace_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_create_ai_visibility_prompt"("p_workspace_id" "uuid") IS 'Check if workspace can create more AI Visibility prompts based on plan limit (NOT credits)';



CREATE OR REPLACE FUNCTION "public"."can_view_org_credits"("p_org_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT auth.uid() IS NULL
      OR public.is_user_org_member(p_org_id, auth.uid())
      OR EXISTS (
           SELECT 1 FROM public.workspace_members wm
           JOIN public.workspaces w ON w.id = wm.workspace_id
           WHERE w.organization_id = p_org_id AND wm.user_id = auth.uid()
         );
$$;


ALTER FUNCTION "public"."can_view_org_credits"("p_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_organization_subscription_polar"("p_polar_subscription_id" "text", "p_cancellation_reason" "text" DEFAULT NULL::"text", "p_effective_until" timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_subscription_id UUID;
BEGIN
  UPDATE organization_subscriptions
  SET
    status = 'canceled',
    cancellation_reason = COALESCE(p_cancellation_reason, cancellation_reason),
    effective_until = COALESCE(p_effective_until, current_period_end),
    updated_at = NOW()
  WHERE polar_subscription_id = p_polar_subscription_id
  RETURNING id INTO v_subscription_id;

  RETURN v_subscription_id;
END;
$$;


ALTER FUNCTION "public"."cancel_organization_subscription_polar"("p_polar_subscription_id" "text", "p_cancellation_reason" "text", "p_effective_until" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."charge_run_usage"("p_run_id" "uuid", "p_org_id" "uuid", "p_workspace_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("charged" numeric, "run_total" numeric, "available" numeric, "has_grants" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_total numeric;
  v_already numeric;
  v_delta numeric;
  v_short numeric := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('charge_run_usage:' || p_run_id::text, 0));

  select coalesce(sum(u.credits), 0) into v_total
  from usage_events u where u.run_id = p_run_id;

  select coalesce(-sum(l.credits), 0) into v_already
  from credit_ledger l where l.run_id = p_run_id and l.entry = 'debit';

  v_delta := v_total - v_already;
  if v_delta > 0 then
    v_short := consume_credits(
      p_org_id, v_delta, 'debit', 'run:' || p_run_id::text || ':upto:' || v_total::text,
      p_workspace_id, null, null, p_run_id,
      jsonb_build_object('run_total', v_total, 'already_charged', v_already)
    );
  end if;

  update credit_holds set state = 'settled' where run_id = p_run_id and state = 'open';

  return query
    select greatest(v_delta, 0) - coalesce(v_short, 0), v_total, b.available, b.has_grants
    from credit_balance b
    where b.organization_id = p_org_id;
end;
$$;


ALTER FUNCTION "public"."charge_run_usage"("p_run_id" "uuid", "p_org_id" "uuid", "p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."citation_pages_for_discovery"("p_urls" "text"[]) RETURNS TABLE("id" "uuid", "normalized_url" "text", "url" "text", "domain" "text", "title" "text", "author" "text", "outbound_domains" "text"[])
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  select
    p.id, p.normalized_url, p.url, p.domain, p.title, p.author,
    coalesce(
      array_agg(distinct l.target_domain) filter (where l.target_domain is not null),
      '{}'
    ) as outbound_domains
  from citation_pages p
  left join citation_page_links l on l.page_id = p.id
  where p.scrape_status = 'success'
    and p.normalized_url = any(p_urls)
  group by p.id;
$$;


ALTER FUNCTION "public"."citation_pages_for_discovery"("p_urls" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."citation_pages_scanned"("p_urls" "text"[]) RETURNS SETOF "text"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select normalized_url
  from public.citation_pages
  where scrape_status = 'success'
    and normalized_url = any(p_urls)
$$;


ALTER FUNCTION "public"."citation_pages_scanned"("p_urls" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_due_ai_prompts"("p_limit" integer DEFAULT 100, "p_worker_id" "text" DEFAULT 'orchestrator'::"text", "p_lock_timeout_minutes" integer DEFAULT 5) RETURNS TABLE("prompt_id" "uuid", "topic_id" "uuid", "workspace_id" "uuid", "prompt_text" "text", "country" "text", "priority" integer, "target_models" "text"[], "primary_brand_domain" "text")
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  RETURN QUERY
  UPDATE ai_prompts p
  SET
    processing_at = NOW(),
    processing_by = p_worker_id,
    last_checked_at = NOW()
  FROM ai_topics t
  LEFT JOIN brand_profiles bp ON bp.workspace_id = t.workspace_id
  WHERE p.topic_id = t.id
    AND p.id IN (
      SELECT s.id
      FROM ai_prompts s
      LEFT JOIN ai_topics st ON s.topic_id = st.id
      -- Skip workspaces with recurring tracking paused (demo/outreach/idle-unpaid).
      JOIN workspaces w ON w.id = st.workspace_id AND w.tracking_mode = 'live'
      WHERE s.enabled = TRUE
        AND st.enabled = TRUE
        AND COALESCE(s.auto_paused, FALSE) = FALSE
        AND s.next_run_at <= NOW()
        AND (
          s.processing_at IS NULL
          OR s.processing_at < NOW() - (p_lock_timeout_minutes || ' minutes')::INTERVAL
        )
      ORDER BY s.priority DESC, s.next_run_at ASC
      LIMIT p_limit
      FOR UPDATE OF s SKIP LOCKED
    )
  RETURNING
    p.id as prompt_id,
    p.topic_id,
    t.workspace_id,
    p.prompt_text,
    p.country,
    COALESCE(p.priority, 5) as priority,
    p.target_models,
    bp.brand_url AS primary_brand_domain;
END;
$$;


ALTER FUNCTION "public"."claim_due_ai_prompts"("p_limit" integer, "p_worker_id" "text", "p_lock_timeout_minutes" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."claim_due_ai_prompts"("p_limit" integer, "p_worker_id" "text", "p_lock_timeout_minutes" integer) IS 'Claims due prompts for processing. Returns prompt-level target_models_override only (no topic fallback).';



CREATE OR REPLACE FUNCTION "public"."claim_instance_owner"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  update public.instance_settings set owner_user_id = new.id, updated_at = now()
  where owner_user_id is null;
  return new;
end;
$$;


ALTER FUNCTION "public"."claim_instance_owner"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_scheduled_record"("p_record_id" "uuid") RETURNS boolean
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with claimed as (
    update records
    set properties = jsonb_set(properties, '{status}', '"in_progress"'::jsonb), updated_at = now()
    where id = p_record_id and properties->>'status' = 'scheduled'
    returning 1
  )
  select exists (select 1 from claimed);
$$;


ALTER FUNCTION "public"."claim_scheduled_record"("p_record_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_sl_snapshots_for_polling"("batch_size" integer DEFAULT 30, "max_age_minutes" integer DEFAULT 360) RETURNS TABLE("id" "uuid", "snapshot_id" "text", "workspace_id" "uuid", "search_term" "text", "search_type" "text", "keyword_id" "uuid", "competitor_id" "uuid", "poll_attempts" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT s.id
    FROM social_listening_pending_snapshots s
    WHERE s.status IN ('pending', 'polling')
      AND s.poll_attempts < s.max_poll_attempts
      AND s.created_at > NOW() - (max_age_minutes || ' minutes')::INTERVAL
      AND (
        s.last_polled_at IS NULL
        OR s.last_polled_at < NOW() - INTERVAL '5 minutes'
      )
    ORDER BY s.created_at ASC, s.poll_attempts ASC
    LIMIT batch_size
    FOR UPDATE SKIP LOCKED
  )
  UPDATE social_listening_pending_snapshots s
  SET
    status = 'polling',
    last_polled_at = NOW(),
    poll_attempts = s.poll_attempts + 1
  FROM claimed
  WHERE s.id = claimed.id
  RETURNING
    s.id, s.snapshot_id, s.workspace_id,
    s.search_term, s.search_type, s.keyword_id, s.competitor_id,
    s.poll_attempts;
END;
$$;


ALTER FUNCTION "public"."claim_sl_snapshots_for_polling"("batch_size" integer, "max_age_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."clear_stale_ai_prompt_locks"("p_timeout_minutes" integer DEFAULT 10) RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE ai_prompts
  SET 
    processing_at = NULL,
    processing_by = NULL,
    updated_at = NOW()
  WHERE processing_at IS NOT NULL
    AND processing_at < NOW() - (p_timeout_minutes || ' minutes')::INTERVAL;
  
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;


ALTER FUNCTION "public"."clear_stale_ai_prompt_locks"("p_timeout_minutes" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."clear_stale_ai_prompt_locks"("p_timeout_minutes" integer) IS 'Admin function to force-clear stale locks';



CREATE OR REPLACE FUNCTION "public"."comments_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
begin
  if new.body is distinct from old.body and old.author_id <> auth.uid() then
    raise exception 'only the author can edit a comment';
  end if;
  if new.author_id is distinct from old.author_id then
    raise exception 'author cannot be reassigned';
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."comments_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."comments_set_thread"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
begin
  if new.thread_id is null then new.thread_id := new.id; end if;
  return new;
end $$;


ALTER FUNCTION "public"."comments_set_thread"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."comments_touch"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
begin
  new.updated_at := now();
  if new.body is distinct from old.body then new.edited_at := now(); end if;
  return new;
end $$;


ALTER FUNCTION "public"."comments_touch"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_sitemap_config_id UUID;
  v_total_urls_found INTEGER;
  v_new_urls_added INTEGER;
BEGIN
  -- Get config ID
  SELECT sitemap_config_id INTO v_sitemap_config_id
  FROM sitemap_sync_jobs
  WHERE id = p_job_id;

  -- Extract stats
  v_total_urls_found := COALESCE((p_stats->>'total_urls_found')::INTEGER, 0);
  v_new_urls_added := COALESCE((p_stats->>'new_urls_added')::INTEGER, 0);

  -- Update job
  UPDATE sitemap_sync_jobs
  SET 
    status = p_status,
    total_urls_found = COALESCE((p_stats->>'total_urls_found')::INTEGER, total_urls_found),
    total_urls_processed = COALESCE((p_stats->>'total_urls_processed')::INTEGER, total_urls_processed),
    new_urls_added = COALESCE((p_stats->>'new_urls_added')::INTEGER, new_urls_added),
    urls_updated = COALESCE((p_stats->>'urls_updated')::INTEGER, urls_updated),
    metadata_extracted_count = COALESCE((p_stats->>'metadata_extracted_count')::INTEGER, metadata_extracted_count),
    completed_at = NOW(),
    duration_seconds = EXTRACT(EPOCH FROM (NOW() - started_at))::INTEGER
  WHERE id = p_job_id;

  -- Update sitemap config
  UPDATE sitemap_configs
  SET 
    status = CASE 
      WHEN p_status = 'completed' THEN 'active'
      WHEN p_status = 'failed' THEN 'failed'
      ELSE status
    END,
    last_synced_at = CASE WHEN p_status = 'completed' THEN NOW() ELSE last_synced_at END,
    next_sync_at = CASE 
      WHEN p_status = 'completed' AND sync_frequency = 'monthly' THEN NOW() + INTERVAL '30 days'
      WHEN p_status = 'completed' AND sync_frequency = 'weekly' THEN NOW() + INTERVAL '7 days'
      ELSE next_sync_at
    END,
    total_urls_found = COALESCE(v_total_urls_found, total_urls_found),
    total_urls_stored = COALESCE(
      (SELECT COUNT(*) FROM sitemap_urls WHERE sitemap_config_id = v_sitemap_config_id AND is_active = true),
      total_urls_stored
    ),
    updated_at = NOW()
  WHERE id = v_sitemap_config_id;
END;
$$;


ALTER FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb" DEFAULT '{}'::"jsonb", "p_error_message" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_sitemap_config_id uuid;
  v_started_at timestamptz;
  v_new_urls_added integer;
BEGIN
  -- Get job details
  SELECT sitemap_config_id, started_at, new_urls_added
  INTO v_sitemap_config_id, v_started_at, v_new_urls_added
  FROM sitemap_sync_jobs
  WHERE id = p_job_id;

  -- Update job status
  UPDATE sitemap_sync_jobs
  SET 
    status = p_status,
    completed_at = now(),
    duration_seconds = EXTRACT(EPOCH FROM (now() - v_started_at))::integer,
    error_message = p_error_message,
    total_sitemaps_found = COALESCE((p_stats->>'total_sitemaps_found')::integer, total_sitemaps_found),
    total_sitemaps_processed = COALESCE((p_stats->>'total_sitemaps_processed')::integer, total_sitemaps_processed),
    total_urls_found = COALESCE((p_stats->>'total_urls_found')::integer, total_urls_found),
    total_urls_processed = COALESCE((p_stats->>'total_urls_processed')::integer, total_urls_processed),
    new_urls_added = COALESCE((p_stats->>'new_urls_added')::integer, new_urls_added),
    urls_updated = COALESCE((p_stats->>'urls_updated')::integer, urls_updated),
    metadata_extracted_count = COALESCE((p_stats->>'metadata_extracted_count')::integer, metadata_extracted_count)
  WHERE id = p_job_id;

  -- Update sitemap config based on job status
  IF p_status = 'completed' THEN
    UPDATE sitemap_configs
    SET 
      status = 'active',
      last_synced_at = now(),
      next_sync_at = CASE 
        WHEN sync_frequency = 'weekly' THEN now() + interval '7 days'
        WHEN sync_frequency = 'monthly' THEN now() + interval '30 days'
        ELSE NULL
      END,
      total_urls_found = COALESCE((p_stats->>'total_urls_found')::integer, total_urls_found),
      total_urls_stored = (SELECT COUNT(*) FROM sitemap_urls WHERE sitemap_config_id = v_sitemap_config_id AND is_active = true),
      consecutive_failures = 0,
      error_message = NULL
    WHERE id = v_sitemap_config_id;
  ELSIF p_status = 'failed' THEN
    UPDATE sitemap_configs
    SET 
      status = 'failed',
      consecutive_failures = consecutive_failures + 1,
      error_message = p_error_message
    WHERE id = v_sitemap_config_id;
  END IF;
END;
$$;


ALTER FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb", "p_error_message" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb", "p_error_message" "text") IS 'Completes sitemap sync jobs - called by Inngest processor function';



CREATE OR REPLACE FUNCTION "public"."complete_sl_snapshot"("p_snapshot_id" "text", "p_threads_created" integer DEFAULT 0, "p_error_message" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  UPDATE social_listening_pending_snapshots
  SET
    status = CASE WHEN p_error_message IS NULL THEN 'completed' ELSE 'failed' END,
    completed_at = NOW(),
    threads_created = p_threads_created,
    error_message = p_error_message
  WHERE snapshot_id = p_snapshot_id;
END;
$$;


ALTER FUNCTION "public"."complete_sl_snapshot"("p_snapshot_id" "text", "p_threads_created" integer, "p_error_message" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."configure_seeded_agent_columns"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  writer uuid; refresher uuid;
begin
  select id into writer from agents where slug = 'article-writer';
  select id into refresher from agents where slug = 'article-refresher';
  if writer is null then return; end if;

  update grid_columns p
  set config = jsonb_build_object(
        'agent_id', writer,
        'agents',
          jsonb_build_object(writer::text, jsonb_build_object(
            'inputs',  jsonb_build_object('primary_keyword', 'primary_keyword'),
            'outputs', jsonb_build_object('documentId', 'document_url')))
          || case when refresher is null then '{}'::jsonb
             else jsonb_build_object(refresher::text, jsonb_build_object(
               'inputs',  jsonb_build_object('page_url', 'target_page'),
               'outputs', jsonb_build_object('documentId', 'document_url'))) end,
        'triggers', jsonb_build_object('manual', true))
  from grids d
  where d.id = p.grid_id
    and d.key = 'content'
    and p.key = 'agent'
    and p.type = 'agent'
    -- Never overwrite a column somebody has configured themselves.
    and coalesce(p.config->>'agent_id', '') = '';
end;
$$;


ALTER FUNCTION "public"."configure_seeded_agent_columns"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."consume_credits"("p_org_id" "uuid", "p_credits" numeric, "p_entry" "text", "p_key" "text", "p_workspace_id" "uuid" DEFAULT NULL::"uuid", "p_user_id" "uuid" DEFAULT NULL::"uuid", "p_feature" "text" DEFAULT NULL::"text", "p_run_id" "uuid" DEFAULT NULL::"uuid", "p_context" "jsonb" DEFAULT '{}'::"jsonb") RETURNS numeric
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_left numeric := p_credits;
  v_take numeric;
  v_grant RECORD;
BEGIN
  IF p_credits <= 0 THEN RETURN 0; END IF;

  -- Idempotency first: a retry with the same key is a no-op, not a second charge.
  IF EXISTS (SELECT 1 FROM credit_ledger WHERE idempotency_key = p_key) THEN
    RETURN 0;
  END IF;

  -- FIFO by expiry so credits that are about to lapse are spent before ones that are not.
  FOR v_grant IN
    SELECT id, credits - credits_used AS remaining
    FROM credit_grants
    WHERE organization_id = p_org_id
      AND (expires_at IS NULL OR expires_at > now())
      AND credits_used < credits
    ORDER BY expires_at NULLS LAST, granted_at
    FOR UPDATE
  LOOP
    EXIT WHEN v_left <= 0;
    v_take := LEAST(v_left, v_grant.remaining);
    UPDATE credit_grants SET credits_used = credits_used + v_take WHERE id = v_grant.id;
    v_left := v_left - v_take;
  END LOOP;

  INSERT INTO credit_ledger (organization_id, workspace_id, user_id, entry, credits,
                             feature, run_id, idempotency_key, context)
  VALUES (p_org_id, p_workspace_id, p_user_id, p_entry, -(p_credits - v_left),
          p_feature, p_run_id, p_key, p_context);

  RETURN v_left;
END;
$$;


ALTER FUNCTION "public"."consume_credits"("p_org_id" "uuid", "p_credits" numeric, "p_entry" "text", "p_key" "text", "p_workspace_id" "uuid", "p_user_id" "uuid", "p_feature" "text", "p_run_id" "uuid", "p_context" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."content_graph_workspaces"() RETURNS TABLE("workspace_id" "uuid", "pages" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select cp.workspace_id, count(*)::bigint
  from content_pages cp
  group by cp.workspace_id
  order by count(*) desc;
$$;


ALTER FUNCTION "public"."content_graph_workspaces"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."content_graph_workspaces"() IS 'Distinct workspaces with pages, aggregated server-side. Selecting workspace_id through PostgREST and de-duplicating client-side silently truncates at the max-rows cap: on 93,858 rows it returned 3 workspaces instead of 32, so every fan-out built maps for a handful of customers.';



CREATE OR REPLACE FUNCTION "public"."content_ideas_nearest_pages"("p_workspace_id" "uuid", "p_vectors" "text"[], "p_k" integer DEFAULT 3) RETURNS TABLE("idx" integer, "url" "text", "title" "text", "similarity" double precision)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    SET "enable_indexscan" TO 'off'
    AS $$
  select q.idx::int, p.url, p.title, p.similarity
  from unnest(p_vectors) with ordinality as q(v, idx)
  cross join lateral (
    select c.url, c.title, 1 - (c.embedding <=> q.v::extensions.vector) as similarity
    from public.content_pages c
    where c.workspace_id = p_workspace_id and c.embedding is not null
    order by c.embedding <=> q.v::extensions.vector
    limit p_k
  ) p;
$$;


ALTER FUNCTION "public"."content_ideas_nearest_pages"("p_workspace_id" "uuid", "p_vectors" "text"[], "p_k" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."content_pages_claim_for_embedding"("p_workspace_id" "uuid", "p_limit" integer DEFAULT 500) RETURNS TABLE("id" "uuid", "normalized_url" "text", "title" "text", "description" "text", "depth" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select p.id, p.normalized_url, p.title, p.description, p.depth from content_pages p
  where p.workspace_id = p_workspace_id
    and (p.embedding is null or p.embedding_depth is null
      or array_position(array['listed','titled','crawled'], p.depth) > array_position(array['listed','titled','crawled'], p.embedding_depth))
  order by array_position(array['listed','titled','crawled'], p.depth) desc, p.embedded_at nulls first
  limit greatest(1, least(coalesce(p_limit,500), 5000));
$$;


ALTER FUNCTION "public"."content_pages_claim_for_embedding"("p_workspace_id" "uuid", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."content_pages_claim_titles"("p_workspace_id" "uuid", "p_limit" integer DEFAULT 200, "p_backoff_hours" integer DEFAULT 24) RETURNS TABLE("id" "uuid", "url" "text", "normalized_url" "text")
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with claimed as (
    select p.id from content_pages p
    where p.workspace_id = p_workspace_id and p.depth = 'listed'
      and (p.harvest_after is null or p.harvest_after <= now()) and p.harvest_attempts < 5
    order by length(p.normalized_url) - length(replace(p.normalized_url, '/', '')) asc, p.first_seen_at asc
    limit greatest(1, least(coalesce(p_limit,200), 2000))
    for update skip locked
  ), stamped as (
    update content_pages p
    set harvest_attempts = p.harvest_attempts + 1,
        harvest_after = now() + make_interval(hours => least(coalesce(p_backoff_hours,24) * power(2, p.harvest_attempts)::int, 24*30))
    from claimed c where p.id = c.id
    returning p.id, p.url, p.normalized_url
  ) select * from stamped;
$$;


ALTER FUNCTION "public"."content_pages_claim_titles"("p_workspace_id" "uuid", "p_limit" integer, "p_backoff_hours" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."content_pages_set_embeddings"("p_workspace_id" "uuid", "p_rows" "jsonb") RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
  with input as (
    select r->>'normalized_url' as normalized_url, (r->>'embedding')::vector(1536) as embedding,
           coalesce(nullif(r->>'depth',''),'titled') as embedding_depth
    from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) r
    where nullif(r->>'normalized_url','') is not null and nullif(r->>'embedding','') is not null
  ), upd as (
    update content_pages p set embedding = i.embedding, embedding_depth = i.embedding_depth,
      embedded_at = now(), updated_at = now()
    from input i where p.workspace_id = p_workspace_id and p.normalized_url = i.normalized_url
    returning 1
  ) select count(*)::int from upd;
$$;


ALTER FUNCTION "public"."content_pages_set_embeddings"("p_workspace_id" "uuid", "p_rows" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."content_pages_set_titles"("p_workspace_id" "uuid", "p_rows" "jsonb") RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with input as (
    select (r->>'id')::uuid as id, nullif(r->>'title','') as title, nullif(r->>'description','') as description
    from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) r
    where (r->>'id') is not null and (nullif(r->>'title','') is not null or nullif(r->>'description','') is not null)
  ), upd as (
    update content_pages p
    set title = coalesce(i.title, p.title), description = coalesce(i.description, p.description),
        depth = case when p.depth = 'listed' then 'titled' else p.depth end,
        harvest_after = null, updated_at = now()
    from input i where p.id = i.id and p.workspace_id = p_workspace_id
    returning 1
  ) select count(*)::int from upd;
$$;


ALTER FUNCTION "public"."content_pages_set_titles"("p_workspace_id" "uuid", "p_rows" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."content_pages_upsert"("p_workspace_id" "uuid", "p_rows" "jsonb") RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with input as (
    select r->>'normalized_url' as normalized_url, r->>'url' as url,
           nullif(r->>'title','') as title, nullif(r->>'description','') as description,
           coalesce(nullif(r->>'depth',''),'listed') as depth,
           nullif(r->>'word_count','')::integer as word_count,
           nullif(r->>'content_hash','') as content_hash,
           nullif(r->>'published_at','')::timestamptz as published_at,
           nullif(r->>'last_modified','')::timestamptz as last_modified,
           coalesce(array(select jsonb_array_elements_text(r->'sources')), '{}'::text[]) as sources
    from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) r
    where nullif(r->>'normalized_url','') is not null and nullif(r->>'url','') is not null
  ), deduped as (
    select distinct on (normalized_url) * from input
    order by normalized_url, array_position(array['listed','titled','crawled'], depth) desc
  ), ins as (
    insert into content_pages as p (workspace_id, normalized_url, url, title, description, depth,
      word_count, content_hash, published_at, last_modified, sources, updated_at)
    select p_workspace_id, normalized_url, url, title, description, depth, word_count,
           content_hash, published_at, last_modified, sources, now() from deduped
    on conflict (workspace_id, normalized_url) do update set
      url = excluded.url,
      title = coalesce(excluded.title, p.title),
      description = coalesce(excluded.description, p.description),
      depth = case when array_position(array['listed','titled','crawled'], excluded.depth)
                     > array_position(array['listed','titled','crawled'], p.depth)
                   then excluded.depth else p.depth end,
      word_count = coalesce(excluded.word_count, p.word_count),
      content_hash = coalesce(excluded.content_hash, p.content_hash),
      published_at = coalesce(excluded.published_at, p.published_at),
      last_modified = coalesce(excluded.last_modified, p.last_modified),
      sources = array(select distinct unnest(p.sources || excluded.sources)),
      updated_at = now()
    returning 1
  ) select count(*)::int from ins;
$$;


ALTER FUNCTION "public"."content_pages_upsert"("p_workspace_id" "uuid", "p_rows" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_email_preference_on_signup"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
DECLARE
  v_token TEXT;
BEGIN
  -- Generate token using explicit schema reference
  v_token := replace(replace(replace(
    encode(extensions.gen_random_bytes(32), 'base64'),
    '+', '-'), '/', '_'), '=', '');

  -- Create default email preference for new user
  BEGIN
    INSERT INTO public.email_preferences (
      email,
      user_id,
      snapshot_emails_enabled,
      daily_snapshot_enabled,
      monthly_snapshot_enabled,
      unsubscribe_token
    )
    VALUES (
      NEW.email,
      NEW.id,
      true,
      true,
      true,
      v_token
    )
    ON CONFLICT (email) DO NOTHING;
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'Failed to create email preference for %: %', NEW.email, SQLERRM;
  END;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."create_email_preference_on_signup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_profile_for_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, avatar_url, email)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'avatar_url',
    NEW.email
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."create_profile_for_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."custom_access_token_hook"("event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_user uuid := nullif(event ->> 'user_id', '')::uuid;
  v_claims jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_ws jsonb;
  v_ws_admin jsonb;
  v_orgs jsonb;
begin
  select coalesce(jsonb_agg(m.workspace_id order by m.workspace_id), '[]'::jsonb),
         coalesce(jsonb_agg(m.workspace_id order by m.workspace_id) filter (where m.role = 'admin'), '[]'::jsonb)
    into v_ws, v_ws_admin
    from (
      select wm.workspace_id, wm.role
        from public.workspace_members wm
       where wm.user_id = v_user and wm.workspace_id is not null
       order by wm.workspace_id
       limit 50
    ) m;

  select coalesce(jsonb_agg(o.organization_id order by o.organization_id), '[]'::jsonb)
    into v_orgs
    from (
      select om.organization_id
        from public.organization_members om
       where om.user_id = v_user and om.status = 'active' and om.organization_id is not null
       order by om.organization_id
       limit 50
    ) o;

  v_claims := v_claims
    || jsonb_build_object('workspace_ids', v_ws, 'workspace_admin_ids', v_ws_admin, 'org_ids', v_orgs);
  return jsonb_set(event, '{claims}', v_claims);
end;
$$;


ALTER FUNCTION "public"."custom_access_token_hook"("event" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") IS 'Supabase custom access token hook: adds workspace_ids, workspace_admin_ids and org_ids claims. Enabled in the dashboard (Authentication > Hooks). Read by src/lib/auth/membership-claims.ts.';



CREATE OR REPLACE FUNCTION "public"."dataforseo_cache_lookup"("p_kind" "text", "p_keys" "text"[]) RETURNS TABLE("cache_key" "text", "payload" "jsonb")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select c.cache_key, c.payload
  from dataforseo_cache c
  where c.kind = p_kind
    and c.cache_key = any(p_keys)
    and c.expires_at > now();
$$;


ALTER FUNCTION "public"."dataforseo_cache_lookup"("p_kind" "text", "p_keys" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."deactivate_expired_trials"() RETURNS TABLE("deactivated_count" integer, "org_ids" "uuid"[])
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_deactivated_count INTEGER;
  v_org_ids UUID[];
BEGIN
  WITH deactivated AS (
    UPDATE organization_trials
    SET
      is_active = false,
      updated_at = NOW()
    WHERE
      is_active = true
      AND trial_ends_at <= NOW()
    RETURNING org_id
  )
  SELECT
    COUNT(*)::INTEGER,
    ARRAY_AGG(org_id)
  INTO v_deactivated_count, v_org_ids
  FROM deactivated;

  IF v_deactivated_count > 0 THEN
    RAISE LOG 'deactivate_expired_trials: deactivated % trial(s): %', v_deactivated_count, v_org_ids;
  END IF;

  RETURN QUERY SELECT v_deactivated_count, v_org_ids;
END;
$$;


ALTER FUNCTION "public"."deactivate_expired_trials"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."deactivate_expired_trials"() IS 'Automatically deactivates trials that have expired (trial_ends_at <= NOW()). 
Runs hourly via pg_cron. Returns count of deactivated trials and their org_ids.';



CREATE OR REPLACE FUNCTION "public"."demote_competitor_brand"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_dom text := brand_normalize_domain(p_domain);
  v_id uuid;
begin
  select a.brand_id into v_id
  from workspace_brand_aliases a
  where a.workspace_id = p_workspace_id
    and ((v_dom is not null and a.alias_type = 'domain' and a.alias = v_dom)
      or (a.alias_type = 'name' and a.alias = brand_normalize_name(p_name)))
  limit 1;
  if v_id is null then return; end if;

  if exists (
    select 1 from ai_competitors c
    where c.workspace_id = p_workspace_id and c.is_active
      and (brand_normalize_domain(coalesce(c.domain, c.website)) = v_dom
        or brand_normalize_name(c.name) = brand_normalize_name(p_name))
  ) then return; end if;

  update workspace_brands set kind = 'discovered', updated_at = now()
  where id = v_id and kind = 'competitor';
end $$;


ALTER FUNCTION "public"."demote_competitor_brand"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."domain_authority" (
    "domain" "text" NOT NULL,
    "dr" integer NOT NULL,
    "source" "text" NOT NULL,
    "fetched_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."domain_authority" OWNER TO "postgres";


COMMENT ON TABLE "public"."domain_authority" IS 'GLOBAL (no workspace_id). Domain rating per host. `source` distinguishes Ahrefs DR (0-100) from the DataForSEO rank fallback (0-1000); they are not interchangeable. Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE OR REPLACE FUNCTION "public"."domain_authority_lookup"("p_domains" "text"[]) RETURNS SETOF "public"."domain_authority"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select d.* from domain_authority d
  where d.domain = any(select domain_norm(x) from unnest(p_domains) x) and d.expires_at > now();
$$;


ALTER FUNCTION "public"."domain_authority_lookup"("p_domains" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."domain_authority_upsert"("p_rows" "jsonb", "p_ttl_days" integer DEFAULT 60) RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
  with input as (
    select domain_norm(r->>'domain') as domain, round((r->>'dr')::numeric)::integer as dr,
           coalesce(nullif(r->>'source',''),'ahrefs') as source
    from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) r
    where domain_norm(r->>'domain') is not null and (r->>'dr') ~ '^-?[0-9.]+$'
  ), deduped as (select distinct on (domain) * from input order by domain, dr desc),
  ins as (
    insert into domain_authority as d (domain, dr, source, fetched_at, expires_at)
    select domain, dr, source, now(), now() + make_interval(days => greatest(1, coalesce(p_ttl_days,60))) from deduped
    on conflict (domain) do update set dr = excluded.dr, source = excluded.source,
      fetched_at = excluded.fetched_at, expires_at = excluded.expires_at
    returning 1
  ) select count(*)::int from ins;
$_$;


ALTER FUNCTION "public"."domain_authority_upsert"("p_rows" "jsonb", "p_ttl_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."domain_norm"("p_url" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    SET "search_path" TO 'public'
    AS $_$
  select nullif(
    regexp_replace(
      split_part(
        regexp_replace(
          regexp_replace(lower(btrim(coalesce(p_url, ''))), '^[a-z][a-z0-9+.-]*://', ''),
          '^www\.', ''
        ),
      '/', 1),
    ':[0-9]+$', ''),
  '');
$_$;


ALTER FUNCTION "public"."domain_norm"("p_url" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."drop_personal_connections_on_leave"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  delete from public.connections
   where workspace_id = old.workspace_id
     and owner_user_id = old.user_id;
  return old;
end;
$$;


ALTER FUNCTION "public"."drop_personal_connections_on_leave"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enable_prompts_within_limit"("p_workspace_id" "uuid", "p_ids" "uuid"[], "p_partial" boolean DEFAULT false) RETURNS "uuid"[]
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_remaining integer;
  v_paused uuid[];
  v_take uuid[];
begin
  v_remaining := lock_org_prompt_limit(p_workspace_id);
  select coalesce(array_agg(i order by ord), '{}') into v_paused
    from unnest(p_ids) with ordinality as u(i, ord)
    join ai_prompts p on p.id = u.i and p.workspace_id = p_workspace_id and p.enabled = false;
  if v_remaining is not null and cardinality(v_paused) > v_remaining and not p_partial then
    raise exception 'limit_reached:% to resume, % left', cardinality(v_paused), v_remaining using errcode = 'P0001';
  end if;
  v_take := case when v_remaining is null then v_paused else v_paused[1:greatest(v_remaining, 0)] end;
  if cardinality(v_take) > 0 then
    update ai_prompts set enabled = true where workspace_id = p_workspace_id and id = any (v_take);
  end if;
  return coalesce(v_take, '{}');
end;
$$;


ALTER FUNCTION "public"."enable_prompts_within_limit"("p_workspace_id" "uuid", "p_ids" "uuid"[], "p_partial" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_instance_signup"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  s public.instance_settings;
begin
  select * into s from public.instance_settings limit 1;
  if not found or s.owner_user_id is null or s.open_signup then
    return new;
  end if;
  if exists (
    select 1 from public.organization_members m
    where m.status = 'pending'
      and lower(m.email) = lower(new.email)
      and (m.expires_at is null or m.expires_at > now())
  ) then
    return new;
  end if;
  raise exception 'Signups on this Orchly install are by invitation. Ask its owner to invite you.'
    using errcode = 'P0001';
end;
$$;


ALTER FUNCTION "public"."enforce_instance_signup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_website_limit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_count integer; v_limit integer;
begin
  if auth.uid() is null or new.organization_id is null then
    return new;
  end if;

  -- A user with no workspace in this org yet is getting their first one (onboarding's self-heal when
  -- the signup trigger's workspace is not visible to them). That is never "another website".
  if not exists (
    select 1 from workspaces w
    join workspace_members wm on wm.workspace_id = w.id
    where w.organization_id = new.organization_id and wm.user_id = auth.uid()
  ) then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('website_limit:' || new.organization_id::text));

  select count(*) into v_count from workspaces where organization_id = new.organization_id;
  select l.website_limit into v_limit from org_limits_internal(new.organization_id) l;

  if v_limit is not null and v_count >= v_limit then
    raise exception 'Your plan allows % website%. Add more websites from Billing to create another.',
      v_limit, case when v_limit = 1 then '' else 's' end
      using errcode = 'P0001', hint = 'website_limit_reached';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_website_limit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ensure_plan_credits"("p_org_id" "uuid", "p_at" timestamp with time zone DEFAULT "now"()) RETURNS numeric
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  e          record;
  c          record;
  v_ref      text;
  v_expires  timestamptz;
  v_have     numeric;
  v_amount   numeric;
  v_grant_ref text;
  v_id       uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('plan_credits:' || p_org_id::text));

  SELECT * INTO e FROM plan_credit_entitlements
  WHERE organization_id = p_org_id
  ORDER BY (status IN ('active', 'trialing')) DESC
  LIMIT 1;

  IF e IS NULL OR e.access_end IS NULL OR e.access_end <= p_at OR e.anchor > p_at THEN
    RETURN 0;
  END IF;

  SELECT * INTO c FROM plan_credit_cycle(e.anchor, p_at);
  v_ref     := to_char(c.cycle_start AT TIME ZONE 'UTC', 'YYYY-MM-DD');
  v_expires := LEAST(c.cycle_end, e.access_end);

  UPDATE credit_grants
     SET expires_at = c.cycle_start
   WHERE organization_id = p_org_id
     AND kind = 'plan'
     AND plan_grant_cycle_ref(source_ref) <> v_ref
     AND (expires_at IS NULL OR expires_at > c.cycle_start);

  SELECT COALESCE(sum(credits), 0) INTO v_have
    FROM credit_grants
   WHERE organization_id = p_org_id AND kind = 'plan' AND plan_grant_cycle_ref(source_ref) = v_ref;

  IF v_have >= e.monthly_credits THEN
    RETURN 0;
  END IF;

  v_amount    := e.monthly_credits - v_have;
  v_grant_ref := CASE WHEN v_have = 0 THEN v_ref ELSE v_ref || ':' || e.monthly_credits::bigint END;

  INSERT INTO credit_grants (organization_id, kind, credits, expires_at, source_ref)
  VALUES (p_org_id, 'plan', v_amount, v_expires, v_grant_ref)
  ON CONFLICT (organization_id, source_ref) WHERE kind = 'plan' DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN 0;
  END IF;

  INSERT INTO credit_ledger (organization_id, entry, credits, grant_id, idempotency_key, context)
  VALUES (p_org_id, 'grant', v_amount, v_id, 'grant:' || p_org_id::text || ':' || v_grant_ref,
          jsonb_build_object(
            'reason', CASE WHEN v_have = 0 THEN 'cycle' ELSE 'upgrade' END,
            'plan', e.plan_name, 'billing_period', e.billing_period,
            'cycle_start', c.cycle_start, 'cycle_end', c.cycle_end, 'allowance', e.monthly_credits))
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN v_amount;
END;
$$;


ALTER FUNCTION "public"."ensure_plan_credits"("p_org_id" "uuid", "p_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."find_stale_ai_prompt_locks"("p_timeout_minutes" integer DEFAULT 10) RETURNS TABLE("prompt_id" "uuid", "prompt_text" "text", "processing_at" timestamp with time zone, "processing_by" "text", "stale_duration_minutes" integer)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  RETURN QUERY
  SELECT 
    id as prompt_id,
    ai_prompts.prompt_text,
    ai_prompts.processing_at,
    ai_prompts.processing_by,
    EXTRACT(EPOCH FROM (NOW() - ai_prompts.processing_at))::INTEGER / 60 as stale_duration_minutes
  FROM ai_prompts
  WHERE processing_at IS NOT NULL
    AND processing_at < NOW() - (p_timeout_minutes || ' minutes')::INTERVAL
  ORDER BY processing_at ASC;
END;
$$;


ALTER FUNCTION "public"."find_stale_ai_prompt_locks"("p_timeout_minutes" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."find_stale_ai_prompt_locks"("p_timeout_minutes" integer) IS 'Find locks held longer than timeout (for monitoring/alerting)';



CREATE OR REPLACE FUNCTION "public"."generate_share_token"() RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  token text;
BEGIN
  -- Generate a random token (32 characters)
  token := encode(gen_random_bytes(16), 'hex');
  RETURN token;
END;
$$;


ALTER FUNCTION "public"."generate_share_token"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_unsubscribe_token"() RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
BEGIN
  RETURN replace(replace(replace(
    encode(extensions.gen_random_bytes(32), 'base64'),
    '+', '-'), '/', '_'), '=', '');
END;
$$;


ALTER FUNCTION "public"."generate_unsubscribe_token"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_url_hash"("url_text" "text") RETURNS "text"
    LANGUAGE "plpgsql" IMMUTABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  RETURN encode(digest(lower(trim(url_text)), 'sha256'), 'hex');
END;
$$;


ALTER FUNCTION "public"."generate_url_hash"("url_text" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."generate_url_hash"("url_text" "text") IS 'Generates SHA256 hash of URL for efficient duplicate detection';



CREATE OR REPLACE FUNCTION "public"."get_ai_usage_by_workspace"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text" DEFAULT NULL::"text") RETURNS TABLE("workspace_id" "uuid", "workspace_name" "text", "organization_id" "uuid", "organization_name" "text", "feature" "text", "calls" bigint, "cost" numeric, "tokens" bigint, "exact_pct" numeric)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    e.workspace_id, w.name::text, e.organization_id, o.name::text, e.feature,
    count(*)::bigint,
    COALESCE(SUM(e.cost_usd), 0)::numeric,
    COALESCE(SUM(e.total_tokens), 0)::bigint,
    ROUND(100.0 * COUNT(*) FILTER (WHERE e.cost_source = 'vendor') / NULLIF(count(*), 0), 1)
  FROM usage_events e
  LEFT JOIN workspaces w ON w.id = e.workspace_id
  LEFT JOIN organizations o ON o.id = e.organization_id
  WHERE e.created_at >= p_start AND e.created_at <= p_end
    AND (p_feature IS NULL OR p_feature = 'all' OR e.feature = p_feature)
  GROUP BY e.workspace_id, w.name, e.organization_id, o.name, e.feature
  ORDER BY SUM(e.cost_usd) DESC NULLS LAST;
$$;


ALTER FUNCTION "public"."get_ai_usage_by_workspace"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_ai_usage_daily"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text" DEFAULT NULL::"text") RETURNS TABLE("day" "date", "calls" bigint, "cost" numeric, "tokens" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT created_at::date, count(*)::bigint,
         COALESCE(SUM(cost_usd), 0)::numeric, COALESCE(SUM(total_tokens), 0)::bigint
  FROM usage_events
  WHERE created_at >= p_start AND created_at <= p_end
    AND (p_feature IS NULL OR p_feature = 'all' OR feature = p_feature)
  GROUP BY 1 ORDER BY 1;
$$;


ALTER FUNCTION "public"."get_ai_usage_daily"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_ai_usage_features"("p_start" timestamp with time zone, "p_end" timestamp with time zone) RETURNS TABLE("feature" "text", "calls" bigint, "cost" numeric, "tokens" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT feature, count(*)::bigint,
         COALESCE(SUM(cost_usd), 0)::numeric, COALESCE(SUM(total_tokens), 0)::bigint
  FROM usage_events
  WHERE created_at >= p_start AND created_at <= p_end
  GROUP BY 1 ORDER BY 3 DESC NULLS LAST;
$$;


ALTER FUNCTION "public"."get_ai_usage_features"("p_start" timestamp with time zone, "p_end" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_ai_usage_summary"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text" DEFAULT NULL::"text") RETURNS TABLE("total_calls" bigint, "total_cost" numeric, "total_tokens" bigint, "unique_workspaces" bigint, "exact_cost" numeric, "unpriced_calls" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    count(*)::bigint,
    COALESCE(SUM(cost_usd), 0)::numeric,
    COALESCE(SUM(total_tokens), 0)::bigint,
    COUNT(DISTINCT workspace_id)::bigint,
    COALESCE(SUM(cost_usd) FILTER (WHERE cost_source = 'vendor'), 0)::numeric,
    COUNT(*) FILTER (WHERE cost_usd IS NULL)::bigint
  FROM usage_events
  WHERE created_at >= p_start AND created_at <= p_end
    AND (p_feature IS NULL OR p_feature = 'all' OR feature = p_feature);
$$;


ALTER FUNCTION "public"."get_ai_usage_summary"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_allowed_ai_models_for_workspace"("p_workspace_id" "uuid") RETURNS "text"[]
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_org_id uuid; v_plan text[]; v_result text[];
  v_base text[] := array['chatgpt', 'google-ai-overview', 'perplexity'];
begin
  select organization_id into v_org_id from workspaces where id = p_workspace_id;
  if v_org_id is null then return v_base; end if;

  select spb.allowed_ai_models into v_plan
  from organization_subscriptions os
  join subscription_plan_base spb on spb.id = os.plan_id
  where os.org_id = v_org_id and os.status in ('active', 'trialing')
  order by spb.monthly_credit_limit desc
  limit 1;

  if v_plan is null or array_length(v_plan, 1) is null then v_plan := v_base; end if;

  select array_agg(distinct x) into v_result
  from (
    select unnest(v_plan) as x
    union
    select g.platform from ai_platform_grants g
    where g.org_id = v_org_id and (g.expires_at is null or g.expires_at > now())
  ) q;

  return coalesce(v_result, v_base);
end;
$$;


ALTER FUNCTION "public"."get_allowed_ai_models_for_workspace"("p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_credit_overview"("p_org_id" "uuid", "p_recent" integer DEFAULT 30) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  e        record;
  v_start  timestamptz;
  v_end    timestamptz;
  v_result jsonb;
BEGIN
  IF NOT public.can_view_org_credits(p_org_id) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO e FROM plan_credit_entitlements
   WHERE organization_id = p_org_id AND access_end > now() AND anchor <= now()
   ORDER BY (status IN ('active', 'trialing')) DESC LIMIT 1;
  IF FOUND THEN
    SELECT c.cycle_start, LEAST(c.cycle_end, e.access_end) INTO v_start, v_end
      FROM plan_credit_cycle(e.anchor, now()) c;
  ELSE
    SELECT min(granted_at), max(expires_at) INTO v_start, v_end
      FROM credit_grants
     WHERE organization_id = p_org_id AND (expires_at IS NULL OR expires_at > now());
  END IF;
  v_start := GREATEST(v_start, (SELECT min(granted_at) FROM credit_grants
                                 WHERE organization_id = p_org_id AND kind = 'plan'
                                   AND (expires_at IS NULL OR expires_at > now())));
  v_start := COALESCE(v_start, date_trunc('month', now()));

  WITH debits AS (
    SELECT
      COALESCE(l.feature, CASE WHEN l.run_id IS NOT NULL THEN 'agent-run' END, 'other') AS feature,
      l.workspace_id, l.run_id, l.id, -l.credits AS credits, l.created_at
    FROM credit_ledger l
    WHERE l.organization_id = p_org_id AND l.entry = 'debit' AND l.credits <> 0 AND l.created_at >= v_start
  ),
  activity AS (
    SELECT min(d.feature) AS feature, min(d.workspace_id::text)::uuid AS workspace_id, d.run_id,
           -sum(d.credits) AS credits, max(d.created_at) AS at, 'debit' AS kind
      FROM debits d
     GROUP BY COALESCE(d.run_id::text, d.id::text), d.run_id
    UNION ALL
    SELECT COALESCE(l.context->>'reason', 'cycle'), NULL::uuid, NULL::uuid, l.credits, l.created_at, 'grant'
      FROM credit_ledger l
     WHERE l.organization_id = p_org_id AND l.entry = 'grant' AND l.created_at >= v_start - interval '1 day'
  )
  SELECT jsonb_build_object(
    'cycle_start', v_start,
    'cycle_end',   v_end,
    'plan',        e.plan_name,
    'billing_period', e.billing_period,
    'status',      e.status,
    'monthly_credits', COALESCE(e.monthly_credits, 0),
    'granted',     COALESCE(b.granted, 0),
    'used',        COALESCE(b.used, 0),
    'held',        COALESCE(b.held, 0),
    'available',   COALESCE(b.available, 0),
    'by_feature', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('feature', feature, 'credits', credits) ORDER BY credits DESC)
        FROM (SELECT feature, sum(credits) AS credits FROM debits GROUP BY feature) f), '[]'::jsonb),
    'by_workspace', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('workspace_id', ws.workspace_id, 'name', w.name, 'credits', ws.credits) ORDER BY ws.credits DESC)
        FROM (SELECT workspace_id, sum(credits) AS credits FROM debits GROUP BY workspace_id) ws
        LEFT JOIN workspaces w ON w.id = ws.workspace_id), '[]'::jsonb),
    'recent', COALESCE((
      SELECT jsonb_agg(r ORDER BY (r->>'at') DESC)
        FROM (
          SELECT jsonb_build_object(
                   'kind', a.kind, 'feature', a.feature, 'credits', a.credits, 'at', a.at,
                   'workspace', w.name, 'title', t.title, 'run_id', a.run_id) AS r
            FROM activity a
            LEFT JOIN workspaces w ON w.id = a.workspace_id
            LEFT JOIN agent_threads t ON t.id = a.run_id
           ORDER BY a.at DESC
           LIMIT GREATEST(1, LEAST(p_recent, 100))
        ) x), '[]'::jsonb)
  )
  INTO v_result
  FROM (SELECT 1) one
  LEFT JOIN credit_balance b ON b.organization_id = p_org_id;

  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."get_credit_overview"("p_org_id" "uuid", "p_recent" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_credit_status"("p_org_id" "uuid") RETURNS TABLE("granted" numeric, "used" numeric, "held" numeric, "available" numeric, "monthly_credits" integer, "pct_used" numeric, "has_grants" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    b.granted, b.used, b.held, b.available,
    COALESCE(spb.monthly_credit_limit, 0),
    ROUND(100.0 * b.used / NULLIF(b.granted, 0), 1),
    b.has_grants
  FROM credit_balance b
  LEFT JOIN organization_subscriptions os
    ON os.org_id = b.organization_id AND os.status IN ('active','trialing')
  LEFT JOIN subscription_plan_base spb ON spb.id = os.plan_id
  WHERE b.organization_id = p_org_id
    AND public.can_view_org_credits(p_org_id)
  LIMIT 1;
$$;


ALTER FUNCTION "public"."get_credit_status"("p_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_invitation_details"("invitation_token_param" "text") RETURNS json
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  invitation_record organization_members%ROWTYPE;
  org_record organizations%ROWTYPE;
  result json;
BEGIN
  -- Get the invitation from organization_members
  SELECT * INTO invitation_record
  FROM organization_members
  WHERE invitation_token = invitation_token_param;
  
  IF NOT FOUND THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Invitation not found'
    );
  END IF;
  
  -- Check if invitation is expired
  IF invitation_record.expires_at IS NOT NULL AND invitation_record.expires_at <= now() THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Invitation has expired'
    );
  END IF;
  
  -- Check if invitation is already accepted
  IF invitation_record.status = 'active' THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Invitation has already been accepted'
    );
  END IF;
  
  -- Check if invitation is cancelled
  IF invitation_record.status = 'inactive' THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Invitation has been cancelled'
    );
  END IF;
  
  -- Get organization details
  SELECT * INTO org_record
  FROM organizations
  WHERE id = invitation_record.organization_id;
  
  IF NOT FOUND THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Organization not found'
    );
  END IF;
  
  RETURN json_build_object(
    'success', true,
    'invitation', json_build_object(
      'id', invitation_record.id,
      'email', invitation_record.email,
      'role', invitation_record.role,
      'invited_by', invitation_record.invited_by_name,
      'expires_at', invitation_record.expires_at
    ),
    'organization', json_build_object(
      'id', org_record.id,
      'name', org_record.name
    )
  );
END;
$$;


ALTER FUNCTION "public"."get_invitation_details"("invitation_token_param" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_org_limits"("p_org_id" "uuid") RETURNS TABLE("plan_name" "text", "prompts_included" integer, "prompts_added" integer, "prompts_override" integer, "prompt_limit" integer, "websites_included" integer, "websites_added" integer, "websites_override" integer, "website_limit" integer)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if auth.uid() is not null
     and not exists (
       select 1 from organization_members om
       where om.organization_id = p_org_id and om.user_id = auth.uid() and om.status = 'active'
     )
     and not exists (
       select 1 from workspaces w
       join workspace_members wm on wm.workspace_id = w.id
       where w.organization_id = p_org_id and wm.user_id = auth.uid()
     ) then
    raise exception 'not a member of this organization' using errcode = '42501';
  end if;
  return query select * from org_limits_internal(p_org_id);
end;
$$;


ALTER FUNCTION "public"."get_org_limits"("p_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_organization_subscription_data"("p_organization_id" "uuid") RETURNS TABLE("subscription_status" "text", "subscription_plan_id" "uuid", "subscription_current_period_end" timestamp with time zone, "plan_name" "text", "plan_monthly_credit_limit" integer, "plan_ai_visibility_prompt_limit" integer, "plan_max_workspaces" integer, "plan_max_team_members" integer, "plan_max_brand_kits" integer, "plan_max_keywords" integer, "plan_can_configure_ai" boolean, "trial_is_active" boolean, "trial_ends_at" timestamp with time zone, "trial_days_remaining" integer, "credits_used_this_month" numeric, "prompts_used_total" integer, "current_workspaces_count" integer, "current_team_members_count" integer, "current_brand_kits_count" integer)
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
declare
  v_subscription record; v_trial record; v_limits record;
  v_prompts integer; v_workspaces_count integer; v_team_members_count integer;
  v_trial_days integer; v_trial_is_active boolean; v_trial_ends_at timestamptz; v_now timestamptz;
begin
  v_now := now();
  v_trial_is_active := false;
  v_trial_ends_at := null;
  v_trial_days := 0;

  select
    os.status, os.plan_id, os.current_period_end, spb.name,
    spb.monthly_credit_limit, spb.ai_visibility_prompt_limit,
    coalesce(spb.website_limit, 1) as max_workspaces,
    coalesce(spb.user_limit, 1) as max_team_members,
    coalesce(spb.brand_kit_limit, 1) as max_brand_kits,
    coalesce(spb.max_keywords, 10) as max_keywords,
    true as can_configure_ai
  into v_subscription
  from organization_subscriptions os
  left join subscription_plan_base spb on os.plan_id = spb.id
  where os.org_id = p_organization_id
    and os.status in ('active', 'trialing')
  order by os.created_at desc
  limit 1;

  if v_subscription is null then
    select ot.is_active, ot.trial_ends_at into v_trial
    from organization_trials ot where ot.org_id = p_organization_id limit 1;

    if v_trial is not null and v_trial.is_active and v_trial.trial_ends_at > v_now then
      v_trial_is_active := true;
      v_trial_ends_at := v_trial.trial_ends_at;
      v_trial_days := greatest(0, ceil(extract(epoch from (v_trial.trial_ends_at - v_now)) / 86400));
    end if;
  else
    if v_subscription.status = 'trialing' and v_subscription.current_period_end is not null then
      v_trial_is_active := true;
      v_trial_ends_at := v_subscription.current_period_end;
      v_trial_days := greatest(0, ceil(extract(epoch from (v_subscription.current_period_end - v_now)) / 86400));
    else
      v_trial_days := 999;
    end if;
  end if;

  select * into v_limits from get_org_limits(p_organization_id);

  select count(*) into v_prompts
  from ai_prompts ap
  join workspaces w on w.id = ap.workspace_id
  where w.organization_id = p_organization_id and ap.enabled = true;

  select count(*) into v_workspaces_count
  from workspaces w where w.organization_id = p_organization_id;

  select count(*) into v_team_members_count
  from organization_members om
  where om.organization_id = p_organization_id and om.status in ('active', 'pending');

  return query select
    coalesce(v_subscription.status, null)::text,
    v_subscription.plan_id,
    v_subscription.current_period_end,
    coalesce(v_subscription.name,
      case when v_trial_is_active then 'Free Trial' else 'No Plan' end)::text,
    coalesce(v_subscription.monthly_credit_limit, 1000)::integer,
    v_limits.prompt_limit::integer,
    v_limits.website_limit::integer,
    coalesce(v_subscription.max_team_members, 1)::integer,
    coalesce(v_subscription.max_brand_kits, 1)::integer,
    coalesce(v_subscription.max_keywords, 10)::integer,
    coalesce(v_subscription.can_configure_ai, false)::boolean,
    v_trial_is_active::boolean,
    v_trial_ends_at,
    v_trial_days::integer,
    0::numeric,
    coalesce(v_prompts, 0)::integer,
    v_workspaces_count::integer,
    v_team_members_count::integer,
    0::integer;
end;
$$;


ALTER FUNCTION "public"."get_organization_subscription_data"("p_organization_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_task_status_counts"("p_workspace_id" "uuid") RETURNS TABLE("domain" "text", "status" "text", "n" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select 'content'::text as domain, r.properties->>'status' as status, count(*) as n
  from records r
  join grids t on t.id = r.grid_id and t.key = 'content' and t.is_system
  where r.workspace_id = p_workspace_id
  group by 2
$$;


ALTER FUNCTION "public"."get_task_status_counts"("p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_workspaces"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT workspace_id 
  FROM workspace_members 
  WHERE user_id = auth.uid();
$$;


ALTER FUNCTION "public"."get_user_workspaces"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."grant_due_plan_credits"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  r        record;
  v_orgs   int := 0;
  v_grants int := 0;
  v_amount numeric;
  v_failed jsonb := '[]'::jsonb;
BEGIN
  FOR r IN
    SELECT DISTINCT organization_id FROM plan_credit_entitlements
    WHERE access_end > now() AND anchor <= now()
  LOOP
    v_orgs := v_orgs + 1;
    BEGIN
      v_amount := ensure_plan_credits(r.organization_id);
      IF v_amount > 0 THEN v_grants := v_grants + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed || jsonb_build_object('organization_id', r.organization_id, 'error', SQLERRM);
      RAISE WARNING 'ensure_plan_credits failed for %: %', r.organization_id, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('organizations', v_orgs, 'granted', v_grants, 'failed', v_failed);
END;
$$;


ALTER FUNCTION "public"."grant_due_plan_credits"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."grant_plan_credits"("p_org_id" "uuid", "p_credits" numeric, "p_period_ref" "text", "p_expires_at" timestamp with time zone) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM ensure_plan_credits(p_org_id);
  SELECT id INTO v_id FROM credit_grants
   WHERE organization_id = p_org_id AND kind = 'plan' AND (expires_at IS NULL OR expires_at > now())
   ORDER BY granted_at DESC LIMIT 1;
  RETURN v_id;
END;
$$;


ALTER FUNCTION "public"."grant_plan_credits"("p_org_id" "uuid", "p_credits" numeric, "p_period_ref" "text", "p_expires_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."grant_topup_credits"("p_org_id" "uuid", "p_credits" integer, "p_order_ref" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_id uuid;
begin
  if p_credits is null or p_credits <= 0 then
    raise exception 'credits must be positive';
  end if;

  insert into credit_grants (organization_id, kind, credits, credits_used, granted_at, expires_at, source_ref)
  values (p_org_id, 'topup', p_credits, 0, now(), now() + interval '12 months', p_order_ref)
  on conflict (organization_id, source_ref) where kind = 'topup' do nothing
  returning id into v_id;

  if v_id is not null then
    insert into credit_ledger (organization_id, entry, credits, grant_id, idempotency_key, context)
    values (p_org_id, 'grant', p_credits, v_id, 'topup:' || p_org_id::text || ':' || p_order_ref,
            jsonb_build_object('reason', 'credit_pack', 'order', p_order_ref))
    on conflict (idempotency_key) do nothing;
  end if;

  return v_id;
end;
$$;


ALTER FUNCTION "public"."grant_topup_credits"("p_org_id" "uuid", "p_credits" integer, "p_order_ref" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."grid_column_delete"("p_property_id" "uuid") RETURNS TABLE("deleted_key" "text", "records_touched" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_db   uuid;
  v_key  text;
  v_sys  boolean;
  v_prim boolean;
  v_n    bigint;
begin
  select grid_id, key, is_system, is_primary into v_db, v_key, v_sys, v_prim
  from grid_columns where id = p_property_id;
  if v_key is null then raise exception 'property % not found', p_property_id; end if;
  if v_sys then raise exception 'property % is a system property and cannot be deleted', v_key; end if;
  if v_prim then raise exception 'property % is the title column and cannot be deleted', v_key; end if;

  update records set properties = properties - v_key, updated_at = now()
  where grid_id = v_db and properties ? v_key;
  get diagnostics v_n = row_count;

  update grid_views v
  set visible = coalesce((
        select jsonb_agg(x) from jsonb_array_elements_text(v.visible) x where x <> v_key
      ), '[]'::jsonb),
      filters = coalesce((
        select jsonb_agg(f) from jsonb_array_elements(v.filters) f where f->>'property' <> v_key
      ), '[]'::jsonb),
      sorts = coalesce((
        select jsonb_agg(sr) from jsonb_array_elements(v.sorts) sr where sr->>'property' <> v_key
      ), '[]'::jsonb),
      group_by = case when v.group_by = v_key then null else v.group_by end,
      date_property = case when v.date_property = v_key then null else v.date_property end
  where v.grid_id = v_db;

  -- Unhook the departing column from every agent BINDING that reads or writes it. Mappings are
  -- {name: column_key} per agent, so it is the VALUE that identifies the departing column.
  update grid_columns p
  set config = jsonb_set(p.config, '{agents}', coalesce((
        select jsonb_object_agg(b.aid, jsonb_build_object(
          'inputs',  coalesce((select jsonb_object_agg(e.k, e.v)
                               from jsonb_each_text(coalesce(b.bind->'inputs', '{}'::jsonb)) e(k, v)
                               where e.v <> v_key), '{}'::jsonb),
          'outputs', coalesce((select jsonb_object_agg(e.k, e.v)
                               from jsonb_each_text(coalesce(b.bind->'outputs', '{}'::jsonb)) e(k, v)
                               where e.v <> v_key), '{}'::jsonb)))
        from jsonb_each(coalesce(p.config->'agents', '{}'::jsonb)) b(aid, bind)
      ), '{}'::jsonb))
  where p.grid_id = v_db
    and p.type = 'agent'
    and p.id <> p_property_id
    and exists (
      select 1
      from jsonb_each(coalesce(p.config->'agents', '{}'::jsonb)) b(aid, bind),
           lateral jsonb_each_text(coalesce(b.bind->'inputs', '{}'::jsonb) || coalesce(b.bind->'outputs', '{}'::jsonb)) e(k, v)
      where e.v = v_key
    );

  delete from grid_columns where id = p_property_id;

  return query select v_key, v_n;
end;
$$;


ALTER FUNCTION "public"."grid_column_delete"("p_property_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."grid_column_retype"("p_property_id" "uuid", "p_new_type" "text", "p_new_config" "jsonb" DEFAULT '{}'::"jsonb") RETURNS TABLE("converted" bigint, "cleared" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare
  v_db   uuid;
  v_key  text;
  v_old  text;
  v_conv bigint := 0;
  v_clr  bigint := 0;
  v_opts jsonb;
  v_scalar boolean;
begin
  select grid_id, key, type into v_db, v_key, v_old
  from grid_columns where id = p_property_id;
  if v_key is null then raise exception 'property % not found', p_property_id; end if;

  if v_old is distinct from p_new_type
     and (v_old in ('person', 'files', 'document') or p_new_type in ('person', 'files', 'document')) then
    update records r set properties = r.properties - v_key, updated_at = now()
    where r.grid_id = v_db and r.properties ? v_key;
    get diagnostics v_clr = row_count;

  elsif p_new_type = 'number' then
    update records r set properties = jsonb_set(r.properties, array[v_key],
             to_jsonb((regexp_replace(r.properties->>v_key, '[^0-9.\-]', '', 'g'))::numeric)),
           updated_at = now()
    where r.grid_id = v_db and r.properties ? v_key
      and regexp_replace(r.properties->>v_key, '[^0-9.\-]', '', 'g') ~ '^-?[0-9]+(\.[0-9]+)?$';
    get diagnostics v_conv = row_count;

    update records r set properties = r.properties - v_key, updated_at = now()
    where r.grid_id = v_db and r.properties ? v_key
      and jsonb_typeof(r.properties->v_key) <> 'number';
    get diagnostics v_clr = row_count;

  elsif p_new_type in ('multi_select', 'status') then
    if p_new_type = 'status' then
      select coalesce(jsonb_agg(o), '[]'::jsonb) into v_opts
      from jsonb_array_elements(coalesce(p_new_config->'groups', '[]'::jsonb)) g,
           jsonb_array_elements(coalesce(g->'options', '[]'::jsonb)) o;
    else
      v_opts := coalesce(p_new_config->'options', '[]'::jsonb);
    end if;

    v_scalar := (p_new_type = 'status') or ((p_new_config->>'max') = '1');

    update records r
    set properties = jsonb_set(r.properties, array[v_key],
          case when v_scalar then to_jsonb(m.opt_id) else jsonb_build_array(m.opt_id) end),
        updated_at = now()
    from (
      select r2.id,
             (select o->>'id' from jsonb_array_elements(v_opts) o
              where lower(o->>'id') = lower(r2.properties->>v_key)
                 or lower(o->>'label') = lower(r2.properties->>v_key)
              limit 1) as opt_id
      from records r2
      where r2.grid_id = v_db and r2.properties ? v_key
        and jsonb_typeof(r2.properties->v_key) <> 'array'
    ) m
    where r.id = m.id and m.opt_id is not null;
    get diagnostics v_conv = row_count;

    update records r set properties = r.properties - v_key, updated_at = now()
    where r.grid_id = v_db and r.properties ? v_key
      and not exists (
        select 1 from jsonb_array_elements(v_opts) o
        where to_jsonb(o->>'id') = r.properties->v_key
           or r.properties->v_key @> to_jsonb(o->>'id')
      );
    get diagnostics v_clr = row_count;

  else
    select count(*) into v_conv from records
    where grid_id = v_db and properties ? v_key;
  end if;

  update grid_columns
  set type = p_new_type, config = coalesce(p_new_config, '{}'::jsonb)
  where id = p_property_id;

  return query select v_conv, v_clr;
end;
$_$;


ALTER FUNCTION "public"."grid_column_retype"("p_property_id" "uuid", "p_new_type" "text", "p_new_config" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."grid_columns_reorder"("p_grid_id" "uuid", "p_keys" "text"[]) RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  update grid_columns p
  set position = k.ord
  from unnest(p_keys) with ordinality as k(key, ord)
  where p.grid_id = p_grid_id and p.key = k.key;
$$;


ALTER FUNCTION "public"."grid_columns_reorder"("p_grid_id" "uuid", "p_keys" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."gsc_coverage_state_counts"("p_workspace_id" "uuid", "p_site_url" "text") RETURNS TABLE("coverage_state" "text", "url_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    coalesce(p.coverage_state, 'URL is unknown to Google') as coverage_state,
    count(*)::bigint as url_count
  from gsc_pages p
  where p.workspace_id = p_workspace_id
    and p.site_url = p_site_url
  group by 1
  order by 2 desc;
$$;


ALTER FUNCTION "public"."gsc_coverage_state_counts"("p_workspace_id" "uuid", "p_site_url" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."gsc_create_sync_status"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  -- Create a sync status record for the new site configuration
  INSERT INTO gsc_sync_status (
    workspace_id,
    site_url,
    connection_id,
    sync_status,
    auto_sync_enabled,
    sync_frequency,
    retention_days,
    pages_processed,
    queries_processed,
    api_calls_used,
    data_completeness_score,
    consecutive_failures,
    created_at,
    updated_at
  ) VALUES (
    NEW.workspace_id,
    NEW.site_url,
    NEW.connection_id,
    'pending',                    -- Initial status
    true,                        -- Enable auto-sync by default
    'daily',                     -- Daily sync frequency
    90,                          -- 90 days retention
    0,                           -- Initialize counters
    0,
    0,
    1.0,                         -- 100% data completeness initially
    0,                           -- No failures initially
    now(),
    now()
  )
  ON CONFLICT (workspace_id, site_url) DO UPDATE SET
    connection_id = NEW.connection_id,
    updated_at = now();
  
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."gsc_create_sync_status"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."gsc_indexing_sections"("p_workspace_id" "uuid", "p_site_url" "text") RETURNS TABLE("section" "text", "total" bigint, "indexed" bigint, "not_indexed" bigint, "states" "jsonb")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with per_state as (
    select
      -- strip scheme+host, drop any #fragment and ?query, then take the first path segment ('' -> home).
      -- Dropping the query string matters: without it every '/?post_type=x&p=1' URL became its own
      -- one-row "section" in the table (the JS version this replaced had that bug too).
      coalesce(
        nullif(
          split_part(
            split_part(split_part(regexp_replace(p.page_url, '^https?://[^/]+', ''), '#', 1), '?', 1),
            '/', 2
          ),
          ''
        ),
        '(home)'
      ) as segment,
      coalesce(p.coverage_state, 'Unknown') as state,
      count(*)::bigint as n
    from gsc_pages p
    where p.workspace_id = p_workspace_id
      and p.site_url = p_site_url
    group by 1, 2
  )
  select
    case when s.segment = '(home)' then '/(home)' else '/' || s.segment end as section,
    sum(s.n)::bigint as total,
    coalesce(sum(s.n) filter (
      where position('indexed' in lower(s.state)) > 0
        and position('not indexed' in lower(s.state)) = 0
    ), 0)::bigint as indexed,
    coalesce(sum(s.n) filter (
      where position('indexed' in lower(s.state)) = 0
         or position('not indexed' in lower(s.state)) > 0
    ), 0)::bigint as not_indexed,
    jsonb_object_agg(s.state, s.n) as states
  from per_state s
  group by s.segment
  order by not_indexed desc, total desc;
$$;


ALTER FUNCTION "public"."gsc_indexing_sections"("p_workspace_id" "uuid", "p_site_url" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  new_org_id UUID;
  org_slug TEXT;
  user_full_name TEXT;
  profile_exists BOOLEAN;
  pending_invitation RECORD;
  new_workspace_id UUID;
  ws_slug_base TEXT;
  ws_slug TEXT;
  ws_attempts INT := 0;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = NEW.id
  ) INTO profile_exists;

  IF NOT profile_exists THEN
    RAISE LOG 'handle_new_user: profile_not_ready user=% email=%', NEW.id, NEW.email;
    RETURN NEW;
  END IF;

  SELECT * INTO pending_invitation
  FROM public.organization_members
  WHERE LOWER(email) = LOWER(NEW.email)
  AND status = 'pending'
  AND (expires_at IS NULL OR expires_at > now())
  LIMIT 1;

  IF pending_invitation.id IS NOT NULL THEN
    RAISE LOG 'handle_new_user: invitation_pending user=% email=% member=% org=% role=%',
      NEW.id, NEW.email, pending_invitation.id, pending_invitation.organization_id, pending_invitation.role;

  ELSIF NOT EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE user_id = NEW.id AND status = 'active'
  ) THEN
    user_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', SPLIT_PART(NEW.email, '@', 1));

    org_slug := LOWER(REGEXP_REPLACE(
      SPLIT_PART(NEW.email, '@', 1) || '-' ||
      SUBSTRING(md5(random()::text || clock_timestamp()::text) FOR 6),
      '[^a-z0-9]', '-', 'g'
    ));

    INSERT INTO public.organizations (name, slug, created_by)
    VALUES (
      user_full_name || '''s Organization',
      org_slug,
      NEW.id
    )
    RETURNING id INTO new_org_id;

    INSERT INTO public.organization_members (organization_id, user_id, role, status, accepted_at)
    VALUES (new_org_id, NEW.id, 'admin', 'active', now());

    ws_slug_base := TRIM(BOTH '-' FROM LOWER(REGEXP_REPLACE(
      COALESCE(NULLIF(user_full_name, ''), SPLIT_PART(NEW.email, '@', 1)),
      '[^a-z0-9]+', '-', 'g'
    )));
    IF ws_slug_base IS NULL OR ws_slug_base = '' THEN
      ws_slug_base := 'workspace';
    END IF;

    LOOP
      ws_attempts := ws_attempts + 1;
      ws_slug := ws_slug_base || '-' ||
        SUBSTRING(md5(random()::text || clock_timestamp()::text || ws_attempts::text) FOR 6);
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.workspaces WHERE slug = ws_slug);
      IF ws_attempts >= 10 THEN
        ws_slug := ws_slug_base || '-' || REPLACE(new_org_id::text, '-', '');
        EXIT;
      END IF;
    END LOOP;

    INSERT INTO public.workspaces (name, slug, organization_id, created_by)
    VALUES (
      user_full_name || '''s Workspace',
      ws_slug,
      new_org_id,
      NEW.id
    )
    RETURNING id INTO new_workspace_id;

    INSERT INTO public.workspace_members (workspace_id, user_id, role)
    VALUES (new_workspace_id, NEW.id, 'admin');

    INSERT INTO public.brand_profiles (workspace_id)
    VALUES (new_workspace_id);

    RAISE LOG 'handle_new_user: new_organization_created user=% email=% org=% workspace=% slug=%',
      NEW.id, NEW.email, new_org_id, new_workspace_id, ws_slug;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'handle_new_user failed for user=% email=%: % (%)', NEW.id, NEW.email, SQLERRM, SQLSTATE;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."increment_shared_report_views"("p_report_id" "uuid") RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  update shared_reports set view_count = coalesce(view_count, 0) + 1 where id = p_report_id;
$$;


ALTER FUNCTION "public"."increment_shared_report_views"("p_report_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ai_prompts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "topic_id" "uuid" NOT NULL,
    "prompt_text" "text" NOT NULL,
    "priority" integer DEFAULT 5,
    "enabled" boolean DEFAULT true,
    "total_executions" integer DEFAULT 0,
    "last_executed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "frequency" "text" DEFAULT 'daily'::"text",
    "next_run_at" timestamp with time zone DEFAULT "now"(),
    "last_run_at" timestamp with time zone,
    "target_models" "text"[] DEFAULT ARRAY['chatgpt'::"text", 'gemini'::"text", 'perplexity'::"text", 'google-ai-overview'::"text", 'claude'::"text"] NOT NULL,
    "country" "text" DEFAULT 'US'::"text" NOT NULL,
    "countries" "text"[] DEFAULT ARRAY[]::"text"[],
    "consecutive_failures" integer DEFAULT 0,
    "last_failure_at" timestamp with time zone,
    "retry_count" integer DEFAULT 0,
    "processing_at" timestamp with time zone,
    "processing_by" "text",
    "auto_paused" boolean DEFAULT false,
    "pause_reason" "text",
    "last_checked_at" timestamp with time zone,
    "schedule_config" "jsonb" DEFAULT '{}'::"jsonb",
    "tag_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "branding" "text",
    "branding_source" "text" DEFAULT 'auto'::"text" NOT NULL,
    "intent" "text",
    "intent_source" "text" DEFAULT 'auto'::"text" NOT NULL,
    CONSTRAINT "ai_prompts_branding_check" CHECK (("branding" = ANY (ARRAY['branded'::"text", 'non_branded'::"text"]))),
    CONSTRAINT "ai_prompts_branding_source_check" CHECK (("branding_source" = ANY (ARRAY['auto'::"text", 'user'::"text"]))),
    CONSTRAINT "ai_prompts_frequency_check" CHECK (("frequency" = ANY (ARRAY['hourly'::"text", 'daily'::"text", 'weekly'::"text"]))),
    CONSTRAINT "ai_prompts_intent_check" CHECK (("intent" = ANY (ARRAY['informational'::"text", 'commercial'::"text", 'transactional'::"text"]))),
    CONSTRAINT "ai_prompts_intent_source_check" CHECK (("intent_source" = ANY (ARRAY['auto'::"text", 'user'::"text"]))),
    CONSTRAINT "ai_prompts_priority_check" CHECK ((("priority" >= 1) AND ("priority" <= 10))),
    CONSTRAINT "check_valid_country" CHECK (("country" ~ '^[A-Z]{2}$'::"text")),
    CONSTRAINT "check_valid_models" CHECK ((("target_models" <@ ARRAY['chatgpt'::"text", 'perplexity'::"text", 'gemini'::"text", 'google-ai-overview'::"text", 'google-ai-mode'::"text", 'claude'::"text"]) AND ("array_length"("target_models", 1) > 0)))
);


ALTER TABLE "public"."ai_prompts" OWNER TO "postgres";


COMMENT ON TABLE "public"."ai_prompts" IS 'Individual prompts/questions to track across AI platforms';



COMMENT ON COLUMN "public"."ai_prompts"."next_run_at" IS 'When this prompt should run next (defaults to NOW for immediate execution on first creation)';



COMMENT ON COLUMN "public"."ai_prompts"."target_models" IS 'Whitelisted models for this prompt. All prompts must have at least one model. Default: all supported models.';



COMMENT ON COLUMN "public"."ai_prompts"."country" IS 'ISO 3166-1 alpha-2 country code (e.g., US, GB, KR, IN). Accepts any valid 2-letter country code.';



COMMENT ON COLUMN "public"."ai_prompts"."countries" IS 'Array of countries/regions this prompt targets (ISO 3166-1 alpha-2, e.g., [''US'', ''GB'', ''CA'']). Empty array means use topic default.';



COMMENT ON COLUMN "public"."ai_prompts"."consecutive_failures" IS 'Track consecutive failure streaks for circuit breaker logic';



COMMENT ON COLUMN "public"."ai_prompts"."processing_at" IS 'Pessimistic lock timestamp - prevents race conditions';



COMMENT ON COLUMN "public"."ai_prompts"."auto_paused" IS 'Auto-paused after 5 consecutive failures';



CREATE OR REPLACE FUNCTION "public"."insert_prompts_within_limit"("p_workspace_id" "uuid", "p_rows" "jsonb") RETURNS SETOF "public"."ai_prompts"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_remaining integer;
  v_enabled integer;
begin
  v_remaining := lock_org_prompt_limit(p_workspace_id);
  select count(*) into v_enabled from jsonb_array_elements(p_rows) r where coalesce((r->>'enabled')::boolean, true);
  if v_remaining is not null and v_enabled > v_remaining then
    raise exception 'limit_reached:% requested, % left', v_enabled, v_remaining using errcode = 'P0001';
  end if;
  return query
  insert into ai_prompts (workspace_id, topic_id, prompt_text, priority, enabled, country, target_models)
  select p_workspace_id, r.topic_id, r.prompt_text, coalesce(r.priority, 5), coalesce(r.enabled, true),
         coalesce(r.country, 'US'), r.target_models
    from jsonb_to_recordset(p_rows) as r(topic_id uuid, prompt_text text, priority integer, enabled boolean, country text, target_models text[])
  returning *;
end;
$$;


ALTER FUNCTION "public"."insert_prompts_within_limit"("p_workspace_id" "uuid", "p_rows" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_primary_domain"("workspace_uuid" "uuid", "domain_text" "text") RETURNS boolean
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  primary_domain TEXT;
  v_alias_domains TEXT[];
  normalized_input TEXT;
BEGIN
  SELECT brand_url, COALESCE(alias_domains, '{}')
  INTO primary_domain, v_alias_domains
  FROM brand_profiles
  WHERE workspace_id = workspace_uuid;

  IF domain_text IS NULL THEN
    RETURN false;
  END IF;

  normalized_input := LOWER(regexp_replace(domain_text, '^www\.', '', 'i'));

  -- Check primary domain
  IF primary_domain IS NOT NULL THEN
    primary_domain := LOWER(regexp_replace(primary_domain, '^www\.', '', 'i'));
    IF primary_domain = normalized_input THEN
      RETURN true;
    END IF;
  END IF;

  -- Check alias domains
  IF array_length(v_alias_domains, 1) > 0 THEN
    RETURN normalized_input = ANY(
      SELECT LOWER(regexp_replace(unnest, '^www\.', '', 'i'))
      FROM unnest(v_alias_domains)
    );
  END IF;

  RETURN false;
END;
$$;


ALTER FUNCTION "public"."is_primary_domain"("workspace_uuid" "uuid", "domain_text" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_user_org_admin"("p_org_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members
    WHERE organization_id = p_org_id
      AND user_id = p_user_id
      AND role = 'admin'
      AND status = 'active'
  );
$$;


ALTER FUNCTION "public"."is_user_org_admin"("p_org_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_user_org_member"("p_org_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members
    WHERE organization_id = p_org_id
      AND user_id = p_user_id
      AND status = 'active'
  );
$$;


ALTER FUNCTION "public"."is_user_org_member"("p_org_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."keyword_facts" (
    "keyword_norm" "text" NOT NULL,
    "country" "text" NOT NULL,
    "language" "text" NOT NULL,
    "keyword" "text" NOT NULL,
    "volume" integer,
    "volume_history" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "difficulty" integer,
    "cpc" numeric,
    "competition" numeric,
    "intent" "text",
    "word_count" integer GENERATED ALWAYS AS ("array_length"("regexp_split_to_array"("keyword_norm", ' '::"text"), 1)) STORED,
    "is_question" boolean GENERATED ALWAYS AS (("keyword_norm" ~ '^(what|why|how|when|where|which|who|is|are|can|do|does|should)\s'::"text")) STORED,
    "source" "text" DEFAULT 'dataforseo'::"text" NOT NULL,
    "fetched_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."keyword_facts" OWNER TO "postgres";


COMMENT ON TABLE "public"."keyword_facts" IS 'GLOBAL (no workspace_id). Vendor facts about a search query, fetched once and shared by every workspace. Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE OR REPLACE FUNCTION "public"."keyword_facts_lookup"("p_keywords" "text"[], "p_country" "text", "p_language" "text") RETURNS SETOF "public"."keyword_facts"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select f.* from keyword_facts f
  where f.country = p_country and f.language = p_language
    and f.keyword_norm = any(select kw_norm(k) from unnest(p_keywords) k)
    and f.expires_at > now();
$$;


ALTER FUNCTION "public"."keyword_facts_lookup"("p_keywords" "text"[], "p_country" "text", "p_language" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."keyword_facts_upsert"("p_rows" "jsonb", "p_ttl_days" integer DEFAULT 30) RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with input as (
    select kw_norm(r->>'keyword') as keyword_norm, r->>'keyword' as keyword,
           r->>'country' as country, r->>'language' as language,
           nullif(r->>'volume','')::integer as volume,
           coalesce(r->'volume_history','[]'::jsonb) as volume_history,
           nullif(r->>'difficulty','')::integer as difficulty,
           nullif(r->>'cpc','')::numeric as cpc,
           nullif(r->>'competition','')::numeric as competition,
           nullif(r->>'intent','') as intent,
           coalesce(nullif(r->>'source',''),'dataforseo') as source
    from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) r
    where kw_norm(r->>'keyword') is not null
      and nullif(r->>'country','') is not null and nullif(r->>'language','') is not null
  ), deduped as (
    select distinct on (keyword_norm, country, language) * from input
    order by keyword_norm, country, language, volume desc nulls last
  ), ins as (
    insert into keyword_facts as f (keyword_norm, country, language, keyword, volume, volume_history,
      difficulty, cpc, competition, intent, source, fetched_at, expires_at)
    select keyword_norm, country, language, keyword, volume, volume_history, difficulty, cpc,
           competition, intent, source, now(), now() + make_interval(days => greatest(1, coalesce(p_ttl_days,30)))
    from deduped
    on conflict (keyword_norm, country, language) do update set
      keyword = excluded.keyword, volume = excluded.volume,
      volume_history = case when excluded.volume_history = '[]'::jsonb then f.volume_history else excluded.volume_history end,
      difficulty = excluded.difficulty, cpc = excluded.cpc, competition = excluded.competition,
      intent = coalesce(excluded.intent, f.intent), source = excluded.source,
      fetched_at = excluded.fetched_at, expires_at = excluded.expires_at
    returning 1
  ) select count(*)::int from ins;
$$;


ALTER FUNCTION "public"."keyword_facts_upsert"("p_rows" "jsonb", "p_ttl_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."kw_norm"("p_keyword" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    SET "search_path" TO 'public'
    AS $$
  select nullif(regexp_replace(lower(btrim(coalesce(p_keyword, ''))), '\s+', ' ', 'g'), '');
$$;


ALTER FUNCTION "public"."kw_norm"("p_keyword" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."link_prospect_counts"("p_workspace_id" "uuid") RETURNS TABLE("status" "text", "n" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  select p.status, count(*)
  from link_prospects p
  where p.workspace_id = p_workspace_id
  group by p.status;
$$;


ALTER FUNCTION "public"."link_prospect_counts"("p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."link_prospects_queue"("p_workspace_id" "uuid", "p_status" "text", "p_search" "text" DEFAULT NULL::"text", "p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0) RETURNS TABLE("id" "uuid", "url" "text", "domain" "text", "page_title" "text", "page_author" "text", "page_type" "text", "evidence" "jsonb", "source" "text", "angle" "text", "dr" integer, "dr_source" "text", "score" integer, "status" "text", "contact" "jsonb", "link_live_at" timestamp with time zone, "link_anchor" "text", "discovered_at" timestamp with time zone, "total_count" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  with filtered as (
    select p.*
    from link_prospects p
    where p.workspace_id = p_workspace_id
      and p.status = p_status
      and (
        p_search is null
        or p_search = ''
        or p.domain ilike '%' || p_search || '%'
        or p.page_title ilike '%' || p_search || '%'
      )
  )
  select
    f.id, f.url, f.domain, f.page_title, f.page_author, f.page_type, f.evidence, f.source, f.angle,
    f.dr, f.dr_source, f.score, f.status, f.contact, f.link_live_at, f.link_anchor, f.discovered_at,
    count(*) over () as total_count
  from filtered f
  order by f.score desc, f.discovered_at desc
  limit p_limit
  offset p_offset;
$$;


ALTER FUNCTION "public"."link_prospects_queue"("p_workspace_id" "uuid", "p_status" "text", "p_search" "text", "p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."list_prompt_tags"("p_workspace_id" "uuid") RETURNS TABLE("id" "uuid", "name" "text", "color" "text", "created_at" timestamp with time zone, "prompt_count" integer)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT t.id, t.name, t.color, t.created_at, coalesce(c.n, 0)::int
    FROM prompt_tags t
    LEFT JOIN (
      SELECT tag, count(*) AS n
        FROM ai_prompts, unnest(tag_ids) AS tag
       WHERE workspace_id = p_workspace_id
       GROUP BY tag
    ) c ON c.tag = t.id
   WHERE t.workspace_id = p_workspace_id
   ORDER BY lower(t.name);
$$;


ALTER FUNCTION "public"."list_prompt_tags"("p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."list_workspace_images"("p_workspace_id" "uuid", "p_query" "text" DEFAULT NULL::"text", "p_limit" integer DEFAULT 24, "p_offset" integer DEFAULT 0) RETURNS TABLE("name" "text", "created_at" timestamp with time zone, "size" bigint, "total" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with matched as (
    select o.name, o.created_at, (o.metadata->>'size')::bigint as size
    from storage.objects o
    where o.bucket_id = 'attachments'
      and o.name like 'grid-attachments/' || p_workspace_id::text || '/%'
      and coalesce((o.metadata->>'size')::bigint, 0) > 0
      and (p_query is null or p_query = '' or o.name ilike '%' || p_query || '%')
  )
  select m.name, m.created_at, m.size, (select count(*) from matched) as total
  from matched m
  order by m.created_at desc
  limit p_limit offset p_offset;
$$;


ALTER FUNCTION "public"."list_workspace_images"("p_workspace_id" "uuid", "p_query" "text", "p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."lock_org_prompt_limit"("p_workspace_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_org uuid;
  v_remaining integer;
  v_found boolean := false;
begin
  select organization_id into v_org from workspaces where id = p_workspace_id;
  perform pg_advisory_xact_lock(hashtextextended('prompt-limit:' || coalesce(v_org::text, p_workspace_id::text), 0));
  select remaining_prompts, true into v_remaining, v_found from can_create_ai_visibility_prompt(p_workspace_id);
  if not v_found then
    return 0;
  end if;
  return v_remaining;
end;
$$;


ALTER FUNCTION "public"."lock_org_prompt_limit"("p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."match_page_content"("p_workspace_id" "uuid", "p_embedding" "extensions"."vector", "p_match_count" integer DEFAULT 8) RETURNS TABLE("url" "text", "title" "text", "description" "text", "word_count" integer, "similarity" double precision)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  SELECT url, title, description, word_count, 1 - (embedding <=> p_embedding) AS similarity
  FROM public.page_content
  WHERE workspace_id = p_workspace_id AND embedding IS NOT NULL
  ORDER BY embedding <=> p_embedding
  LIMIT greatest(1, least(p_match_count, 50));
$$;


ALTER FUNCTION "public"."match_page_content"("p_workspace_id" "uuid", "p_embedding" "extensions"."vector", "p_match_count" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."merchant_normalize_name"("n" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  SELECT NULLIF(btrim(regexp_replace(lower(btrim(n)), '\s+', ' ', 'g')), '')
$$;


ALTER FUNCTION "public"."merchant_normalize_name"("n" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."monitoring_job_health"("p_overdue" interval DEFAULT '03:00:00'::interval) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object(
    'failed_cron_jobs', coalesce((
      select jsonb_agg(j.jobname order by j.jobname)
        from cron.job j
        join lateral (
          select d.status from cron.job_run_details d
           where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
           order by d.start_time desc limit 1
        ) last on true
       where j.active and last.status = 'failed'
    ), '[]'::jsonb),
    'cron_idle', not exists (
      select 1 from cron.job_run_details d where d.start_time > pg_catalog.now() - interval '2 hours'
    ),
    'overdue_prompts', (
      select pg_catalog.count(*)
        from public.ai_prompts s
        join public.ai_topics st on st.id = s.topic_id
        join public.workspaces w on w.id = st.workspace_id and w.tracking_mode = 'live'
       where s.enabled and st.enabled and not coalesce(s.auto_paused, false)
         and s.next_run_at < pg_catalog.now() - p_overdue
    )
  );
$$;


ALTER FUNCTION "public"."monitoring_job_health"("p_overdue" interval) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."org_limits_internal"("p_org_id" "uuid") RETURNS TABLE("plan_name" "text", "prompts_included" integer, "prompts_added" integer, "prompts_override" integer, "prompt_limit" integer, "websites_included" integer, "websites_added" integer, "websites_override" integer, "website_limit" integer)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_plan_name text; v_prompts int; v_websites int;
  v_prompts_added int; v_websites_added int; v_prompts_override int; v_websites_override int;
  v_instance record;
begin
  select s.edition, s.prompt_limit, s.website_limit into v_instance
  from instance_settings s where s.id;

  if v_instance.edition = 'community' then
    return query select
      'Community'::text,
      v_instance.prompt_limit, 0, 0, v_instance.prompt_limit,
      v_instance.website_limit, 0, 0, v_instance.website_limit;
    return;
  end if;

  select spb.name, spb.ai_visibility_prompt_limit, spb.website_limit
  into v_plan_name, v_prompts, v_websites
  from organization_subscriptions os
  join subscription_plan_base spb on spb.id = os.plan_id
  where os.org_id = p_org_id and os.status in ('active', 'trialing')
  order by os.created_at desc
  limit 1;

  select
    coalesce(sum(s.quantity * p.units_per_quantity) filter (where s.addon = 'prompts'), 0),
    coalesce(sum(s.quantity * p.units_per_quantity) filter (where s.addon = 'websites'), 0)
  into v_prompts_added, v_websites_added
  from org_addon_subscriptions s
  join billing_addon_products p on p.polar_product_id = s.polar_product_id
  where s.org_id = p_org_id and s.status in ('active', 'trialing', 'past_due');

  select
    coalesce(sum(o.extra) filter (where o.limit_key = 'prompts'), 0),
    coalesce(sum(o.extra) filter (where o.limit_key = 'websites'), 0)
  into v_prompts_override, v_websites_override
  from org_limit_overrides o
  where o.org_id = p_org_id and (o.expires_at is null or o.expires_at > now());

  v_prompts := coalesce(v_prompts, 15);
  v_websites := coalesce(v_websites, 1);

  return query select
    coalesce(v_plan_name, 'Free Trial'),
    v_prompts, v_prompts_added, v_prompts_override,
    greatest(v_prompts + v_prompts_added + v_prompts_override, 0),
    v_websites, v_websites_added, v_websites_override,
    greatest(v_websites + v_websites_added + v_websites_override, 0);
end;
$$;


ALTER FUNCTION "public"."org_limits_internal"("p_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."perception_nearest_groups"("p_workspace_id" "uuid", "p_kind" "text", "p_embedding" "extensions"."vector", "p_limit" integer DEFAULT 3) RETURNS TABLE("group_id" "uuid", "similarity" double precision)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  SELECT g.id, 1 - (g.embedding <=> p_embedding)
    FROM perception_groups g
   WHERE g.workspace_id = p_workspace_id AND g.kind = p_kind AND g.embedding IS NOT NULL
   ORDER BY g.embedding <=> p_embedding
   LIMIT p_limit
$$;


ALTER FUNCTION "public"."perception_nearest_groups"("p_workspace_id" "uuid", "p_kind" "text", "p_embedding" "extensions"."vector", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."perception_nearest_terms"("p_workspace_id" "uuid", "p_kind" "text", "p_embedding" "extensions"."vector", "p_limit" integer DEFAULT 3) RETURNS TABLE("term_id" "uuid", "group_id" "uuid", "similarity" double precision)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  SELECT t.id, t.group_id, 1 - (t.embedding <=> p_embedding)
    FROM perception_terms t
   WHERE t.workspace_id = p_workspace_id AND t.kind = p_kind
     AND t.group_id IS NOT NULL AND t.embedding IS NOT NULL
   ORDER BY t.embedding <=> p_embedding
   LIMIT p_limit
$$;


ALTER FUNCTION "public"."perception_nearest_terms"("p_workspace_id" "uuid", "p_kind" "text", "p_embedding" "extensions"."vector", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."perception_prompts_cap"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.enabled AND (TG_OP = 'INSERT' OR NOT OLD.enabled) THEN
    PERFORM pg_advisory_xact_lock(hashtext('perception_prompts:' || NEW.workspace_id::text));
    IF (SELECT count(*) FROM perception_prompts WHERE workspace_id = NEW.workspace_id AND enabled AND id <> NEW.id) >= 60 THEN
      RAISE EXCEPTION 'perception_prompt_limit: at most 60 perception prompts per workspace';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;


ALTER FUNCTION "public"."perception_prompts_cap"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."plan_credit_cycle"("p_anchor" timestamp with time zone, "p_at" timestamp with time zone DEFAULT "now"()) RETURNS TABLE("cycle_start" timestamp with time zone, "cycle_end" timestamp with time zone)
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
DECLARE n int;
BEGIN
  n := ((extract(year from p_at) - extract(year from p_anchor)) * 12
        + (extract(month from p_at) - extract(month from p_anchor)))::int;
  WHILE p_anchor + make_interval(months => n) > p_at LOOP n := n - 1; END LOOP;
  WHILE p_anchor + make_interval(months => n + 1) <= p_at LOOP n := n + 1; END LOOP;
  cycle_start := p_anchor + make_interval(months => n);
  cycle_end   := p_anchor + make_interval(months => n + 1);
  RETURN NEXT;
END;
$$;


ALTER FUNCTION "public"."plan_credit_cycle"("p_anchor" timestamp with time zone, "p_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."plan_grant_cycle_ref"("p_source_ref" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$ SELECT split_part(p_source_ref, ':', 1) $$;


ALTER FUNCTION "public"."plan_grant_cycle_ref"("p_source_ref" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_role_self_change"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  IF (NEW.user_id = auth.uid() AND OLD.role != NEW.role) THEN
    RAISE EXCEPTION 'Users cannot change their own role';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."prevent_role_self_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prompt_names_own_brand"("p_workspace_id" "uuid", "p_text" "text") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $_$
  WITH raw AS (
    SELECT lower(btrim(regexp_replace(n, '[™®©]', '', 'g'))) AS n
      FROM workspace_brands b
      CROSS JOIN LATERAL (
        SELECT b.canonical_name AS n
        UNION
        SELECT a.alias FROM workspace_brand_aliases a WHERE a.brand_id = b.id
      ) names
     WHERE b.workspace_id = p_workspace_id AND b.kind = 'own' AND b.is_active
  ), forms AS (
    SELECT n FROM raw
    UNION
    SELECT split_part(n, '.', 1) FROM raw WHERE n ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$'
  )
  SELECT EXISTS (
    SELECT 1 FROM forms
     WHERE length(n) >= 3
       AND lower(p_text) ~ ('\m' || regexp_replace(n, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '\M')
  );
$_$;


ALTER FUNCTION "public"."prompt_names_own_brand"("p_workspace_id" "uuid", "p_text" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prompt_tags_detach"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  UPDATE ai_prompts
     SET tag_ids = array_remove(tag_ids, OLD.id)
   WHERE workspace_id = OLD.workspace_id
     AND OLD.id = ANY (tag_ids);
  RETURN OLD;
END;
$$;


ALTER FUNCTION "public"."prompt_tags_detach"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prune_agent_input_mappings"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_in text[]; v_out text[];
begin
  if new.input_schema is not distinct from old.input_schema
     and new.output_schema is not distinct from old.output_schema then
    return new;
  end if;

  select coalesce(array_agg(i->>'key'), '{}') into v_in
  from jsonb_array_elements(coalesce(new.input_schema, '[]'::jsonb)) i;
  select coalesce(array_agg(o->>'key'), '{}') into v_out
  from jsonb_array_elements(coalesce(new.output_schema, '[]'::jsonb)) o;

  update grid_columns p
  set config = jsonb_set(p.config, array['agents', new.id::text], jsonb_build_object(
        'inputs',  coalesce((select jsonb_object_agg(e.k, e.v)
                             from jsonb_each_text(coalesce(p.config->'agents'->(new.id::text)->'inputs', '{}'::jsonb)) e(k, v)
                             where e.k = any(v_in)), '{}'::jsonb),
        'outputs', coalesce((select jsonb_object_agg(e.k, e.v)
                             from jsonb_each_text(coalesce(p.config->'agents'->(new.id::text)->'outputs', '{}'::jsonb)) e(k, v)
                             where e.k = any(v_out)), '{}'::jsonb)))
  where p.type = 'agent'
    and p.config->'agents' ? new.id::text
    and (
      exists (select 1 from jsonb_each_text(coalesce(p.config->'agents'->(new.id::text)->'inputs', '{}'::jsonb)) e(k, v)
              where not (e.k = any(v_in)))
      or exists (select 1 from jsonb_each_text(coalesce(p.config->'agents'->(new.id::text)->'outputs', '{}'::jsonb)) e(k, v)
                 where not (e.k = any(v_out)))
    );

  return new;
end;
$$;


ALTER FUNCTION "public"."prune_agent_input_mappings"() OWNER TO "postgres";


CREATE PROCEDURE "public"."prune_by_age"(IN "p_table" "regclass", IN "p_column" "text", IN "p_keep" interval, IN "p_batch" integer DEFAULT 5000, IN "p_max_batches" integer DEFAULT 200)
    LANGUAGE "plpgsql"
    AS $_$
declare
  v_rel text;
  v_deleted integer;
  v_batches integer := 0;
begin
  select format('%I.%I', n.nspname, c.relname) into v_rel
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where c.oid = p_table;

  loop
    execute format(
      'delete from %s where id in (select id from %s where %I < pg_catalog.now() - $1 limit $2)',
      v_rel, v_rel, p_column)
      using p_keep, p_batch;
    get diagnostics v_deleted = row_count;
    v_batches := v_batches + 1;
    commit;
    exit when v_deleted < p_batch or v_batches >= p_max_batches;
  end loop;
end;
$_$;


ALTER PROCEDURE "public"."prune_by_age"(IN "p_table" "regclass", IN "p_column" "text", IN "p_keep" interval, IN "p_batch" integer, IN "p_max_batches" integer) OWNER TO "postgres";


COMMENT ON PROCEDURE "public"."prune_by_age"(IN "p_table" "regclass", IN "p_column" "text", IN "p_keep" interval, IN "p_batch" integer, IN "p_max_batches" integer) IS 'Batched retention purge: deletes rows whose p_column is older than p_keep, p_batch ids per committed batch. Scheduled by pg_cron (prune-* jobs). Service role only.';



CREATE OR REPLACE FUNCTION "public"."prune_global_knowledge"("p_grace_days" integer DEFAULT 30) RETURNS TABLE("keyword_facts_deleted" bigint, "serp_snapshots_deleted" bigint, "domain_authority_deleted" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_cutoff timestamptz := now() - make_interval(days => greatest(0, coalesce(p_grace_days, 30)));
  v_kf bigint; v_da bigint;
begin
  delete from keyword_facts where expires_at < v_cutoff; get diagnostics v_kf = row_count;
  delete from domain_authority where expires_at < v_cutoff; get diagnostics v_da = row_count;
  return query select v_kf, 0::bigint, v_da;
end;
$$;


ALTER FUNCTION "public"."prune_global_knowledge"("p_grace_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."queue_sitemap_sync_job"("p_sitemap_config_id" "uuid", "p_job_type" "text" DEFAULT 'full_sync'::"text", "p_priority" integer DEFAULT 5) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_job_id UUID;
  v_workspace_id UUID;
BEGIN
  -- Get workspace_id from config
  SELECT workspace_id INTO v_workspace_id
  FROM sitemap_configs
  WHERE id = p_sitemap_config_id;

  -- Insert sync job
  INSERT INTO sitemap_sync_jobs (
    sitemap_config_id,
    workspace_id,
    job_type,
    status,
    priority
  ) VALUES (
    p_sitemap_config_id,
    v_workspace_id,
    p_job_type,
    'pending',
    p_priority
  )
  RETURNING id INTO v_job_id;

  -- Update sitemap config status
  UPDATE sitemap_configs
  SET 
    status = 'syncing',
    updated_at = NOW()
  WHERE id = p_sitemap_config_id;

  RETURN v_job_id;
END;
$$;


ALTER FUNCTION "public"."queue_sitemap_sync_job"("p_sitemap_config_id" "uuid", "p_job_type" "text", "p_priority" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."queue_sitemap_sync_job"("p_sitemap_config_id" "uuid", "p_job_type" "text", "p_priority" integer) IS 'Creates sitemap sync jobs - called by frontend and Inngest scheduler';



CREATE OR REPLACE FUNCTION "public"."record_patch"("p_record_id" "uuid", "p_values" "jsonb" DEFAULT '{}'::"jsonb", "p_clear" "text"[] DEFAULT '{}'::"text"[]) RETURNS TABLE("id" "uuid", "grid_id" "uuid", "workspace_id" "uuid", "properties" "jsonb", "recommendation" "jsonb", "detail" "jsonb", "created_at" timestamp with time zone, "updated_at" timestamp with time zone)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  update records r
  set properties = (coalesce(r.properties, '{}'::jsonb) || coalesce(p_values, '{}'::jsonb))
                   - coalesce(p_clear, '{}'::text[]),
      updated_at = now()
  where r.id = p_record_id
  returning r.id, r.grid_id, r.workspace_id, r.properties,
            r.recommendation, r.detail, r.created_at, r.updated_at;
$$;


ALTER FUNCTION "public"."record_patch"("p_record_id" "uuid", "p_values" "jsonb", "p_clear" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_decide"("p_record_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text") RETURNS TABLE("affected" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_n bigint := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not exists (select 1 from workspace_members wm where wm.workspace_id = p_workspace_id and wm.user_id = auth.uid()) then
    raise exception 'records_decide: not a member of this workspace' using errcode = '42501';
  end if;

  if p_action = 'approve' then
    update records r
    set properties = case when r.properties->>'status' = 'suggested'
                          then jsonb_set(r.properties, '{status}', '"backlog"'::jsonb)
                          else r.properties end,
        detail = r.detail - 'approval',
        updated_at = now()
    where r.id = any(p_record_ids)
      and r.workspace_id = p_workspace_id
      and (r.detail->>'approval' = 'pending' or r.properties->>'status' = 'suggested');
    get diagnostics v_n = row_count;

  elsif p_action = 'reject' then
    update content_ideas i set decision = 'rejected_by_user', reason = 'Rejected on the board'
    where i.record_id = any(p_record_ids) and i.workspace_id = p_workspace_id;

    delete from records r
    where r.id = any(p_record_ids) and r.workspace_id = p_workspace_id;
    get diagnostics v_n = row_count;

  else
    raise exception 'records_decide: unknown action %', p_action;
  end if;

  return query select v_n;
end;
$$;


ALTER FUNCTION "public"."records_decide"("p_record_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_enrich_bulk"("p_rows" "jsonb") RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with input as (
    select (r->>'id')::uuid                                   as id,
           coalesce(r->'values', '{}'::jsonb)                 as vals,
           coalesce(r->'enrichment', '{}'::jsonb)             as enr,
           array(select jsonb_array_elements_text(r->'clear')) as clr
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
  ), upd as (
    update records rec
    set properties = (coalesce(rec.properties, '{}'::jsonb) || i.vals) - i.clr,
        enrichment = coalesce(rec.enrichment, '{}'::jsonb) || i.enr,
        updated_at = now()
    from input i
    where rec.id = i.id
    returning 1
  )
  select count(*)::int from upd;
$$;


ALTER FUNCTION "public"."records_enrich_bulk"("p_rows" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_pending_for_column"("p_grid_id" "uuid", "p_key" "text", "p_limit" integer DEFAULT 1, "p_order_key" "text" DEFAULT NULL::"text", "p_order_type" "text" DEFAULT NULL::"text", "p_order_dir" "text" DEFAULT 'asc'::"text", "p_agent_id" "uuid" DEFAULT NULL::"uuid", "p_required" "text"[] DEFAULT '{}'::"text"[], "p_max_failures" integer DEFAULT 3) RETURNS TABLE("id" "uuid")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
  with candidates as (
    select
      r.id,
      r.created_at,
      case
        when p_order_type = 'number' and (r.properties ->> p_order_key) ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'
          then (r.properties ->> p_order_key)::numeric
        when p_order_type = 'date' and coalesce(r.properties -> p_order_key ->> 'start', r.properties ->> p_order_key) ~ '^\d{4}-\d{2}-\d{2}'
          then extract(epoch from coalesce(r.properties -> p_order_key ->> 'start', r.properties ->> p_order_key)::timestamptz)::numeric
      end as n,
      case when p_order_type = 'text' then nullif(trim(r.properties ->> p_order_key), '') end as t
    from records r
    where r.grid_id = p_grid_id
      and coalesce(r.properties -> p_key ->> 'state', 'idle') not in ('done', 'queued', 'running')
      and coalesce(r.properties ->> 'status', '') <> 'suggested'
      and coalesce(r.detail ->> 'approval', '') <> 'pending'
      -- Required inputs apply to rows the default agent runs; a row naming another agent has its own.
      and (
        p_agent_id is null
        or coalesce(r.properties -> p_key ->> 'agent_id', p_agent_id::text) <> p_agent_id::text
        or not exists (
          select 1 from unnest(p_required) k
          where nullif(trim(coalesce(r.properties ->> k, '')), '') is null
        )
      )
      and (
        select count(*) from agent_threads th
        where th.record_id = r.id and th.record_property_key = p_key and th.status = 'failed'
      ) < greatest(1, coalesce(p_max_failures, 3))
  )
  select c.id
  from candidates c
  order by
    case when p_order_dir = 'desc' then null else c.n end asc nulls last,
    case when p_order_dir = 'desc' then c.n end desc nulls last,
    case when p_order_dir = 'desc' then null else c.t end asc nulls last,
    case when p_order_dir = 'desc' then c.t end desc nulls last,
    c.created_at, c.id
  limit greatest(1, least(coalesce(p_limit, 1), 50));
$_$;


ALTER FUNCTION "public"."records_pending_for_column"("p_grid_id" "uuid", "p_key" "text", "p_limit" integer, "p_order_key" "text", "p_order_type" "text", "p_order_dir" "text", "p_agent_id" "uuid", "p_required" "text"[], "p_max_failures" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_query"("p_grid_id" "uuid", "p_filters" "jsonb", "p_sorts" "jsonb", "p_search" "text", "p_limit" integer, "p_offset" integer, "p_match" "text", "p_scope" "jsonb" DEFAULT '[]'::"jsonb") RETURNS TABLE("id" "uuid", "grid_id" "uuid", "workspace_id" "uuid", "properties" "jsonb", "recommendation" "jsonb", "detail" "jsonb", "enrichment" "jsonb", "created_at" timestamp with time zone, "updated_at" timestamp with time zone, "total_count" bigint)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_types jsonb; v_where text := 'r.grid_id = ' || quote_literal(p_grid_id);
  v_order text := ''; v_f jsonb; v_s jsonb; v_key text; v_op text; v_type text;
  v_expr text; v_val text; v_sql text;
  v_preds text[] := '{}';
  v_join text;
begin
  select coalesce(jsonb_object_agg(dp.key, dp.type), '{}'::jsonb) into v_types
  from grid_columns dp where dp.grid_id = p_grid_id;

  for v_f in select * from jsonb_array_elements(coalesce(p_filters, '[]'::jsonb)) loop
    v_key := v_f->>'property'; v_op := v_f->>'op'; v_type := v_types->>v_key;
    continue when v_type is null;
    v_val := v_f->>'value';
    continue when v_op not in ('is_empty','is_not_empty') and (v_val is null or v_val = '');

    v_expr := case v_type
      when 'number' then '(r.properties->>' || quote_literal(v_key) || ')::numeric'
      when 'date'   then '(r.properties->>' || quote_literal(v_key) || ')::timestamptz'
      else 'r.properties->>' || quote_literal(v_key) end;

    v_preds := v_preds || (case v_op
      when 'is'  then v_expr || ' = ' || case when v_type = 'number' then quote_literal(v_val) || '::numeric'
                                              when v_type = 'date' then quote_literal(v_val) || '::timestamptz'
                                              else quote_literal(v_val) end
      when 'is_not' then '(' || v_expr || ' IS DISTINCT FROM ' || quote_literal(v_val) || ')'
      when 'contains' then 'r.properties->>' || quote_literal(v_key) || ' ILIKE ' || quote_literal('%' || coalesce(v_val,'') || '%')
      when 'not_contains' then 'coalesce(r.properties->>' || quote_literal(v_key) || ' ILIKE ' || quote_literal('%' || coalesce(v_val,'') || '%') || ', false) = false'
      when 'gt' then v_expr || ' > ' || case when v_type = 'date' then quote_literal(v_val) || '::timestamptz' else quote_literal(v_val) || '::numeric' end
      when 'lt' then v_expr || ' < ' || case when v_type = 'date' then quote_literal(v_val) || '::timestamptz' else quote_literal(v_val) || '::numeric' end
      when 'is_empty' then '(r.properties->' || quote_literal(v_key) || ' IS NULL OR r.properties->>' || quote_literal(v_key) || ' = '''')'
      when 'is_not_empty' then '(r.properties->' || quote_literal(v_key) || ' IS NOT NULL AND r.properties->>' || quote_literal(v_key) || ' <> '''')'
      else 'true' end);
  end loop;

  if array_length(v_preds, 1) > 0 then
    v_join := case when lower(coalesce(p_match, 'all')) = 'any' then ' OR ' else ' AND ' end;
    v_where := v_where || ' AND (' || array_to_string(v_preds, v_join) || ')';
  end if;

  for v_f in select * from jsonb_array_elements(coalesce(p_scope, '[]'::jsonb)) loop
    v_key := v_f->>'property'; v_val := v_f->>'value';
    continue when v_types->>v_key is null or v_val is null or v_val = '';
    v_where := v_where || ' AND r.properties->>' || quote_literal(v_key) || ' = ' || quote_literal(v_val);
  end loop;

  if p_search is not null and p_search <> '' then
    v_where := v_where || ' AND r.properties->>''title'' ILIKE ' || quote_literal('%' || p_search || '%');
  end if;

  for v_s in select * from jsonb_array_elements(coalesce(p_sorts, '[]'::jsonb)) loop
    v_key := v_s->>'property'; v_type := v_types->>v_key;
    continue when v_type is null;
    v_expr := case v_type
      when 'number' then '(r.properties->>' || quote_literal(v_key) || ')::numeric'
      when 'date'   then '(r.properties->>' || quote_literal(v_key) || ')::timestamptz'
      else 'r.properties->>' || quote_literal(v_key) end;
    v_order := v_order || case when v_order = '' then '' else ', ' end
            || v_expr || case when lower(coalesce(v_s->>'dir','asc')) = 'desc' then ' DESC' else ' ASC' end || ' NULLS LAST';
  end loop;

  if v_order = '' then v_order := 'r.created_at DESC'; end if;
  v_order := v_order || ', r.id DESC';

  v_sql := 'SELECT r.id, r.grid_id, r.workspace_id, r.properties, r.recommendation, r.detail,'
        || ' r.enrichment, r.created_at, r.updated_at, count(*) OVER ()::bigint AS total_count'
        || ' FROM records r WHERE ' || v_where || ' ORDER BY ' || v_order
        || ' LIMIT ' || greatest(1, least(coalesce(p_limit,100), 500))
        || ' OFFSET ' || greatest(0, coalesce(p_offset,0));
  return query execute v_sql;
end;
$$;


ALTER FUNCTION "public"."records_query"("p_grid_id" "uuid", "p_filters" "jsonb", "p_sorts" "jsonb", "p_search" "text", "p_limit" integer, "p_offset" integer, "p_match" "text", "p_scope" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."relabel_prompt_branding"("p_workspace_id" "uuid") RETURNS integer
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  WITH changed AS (
    UPDATE ai_prompts p
       SET branding = CASE WHEN prompt_names_own_brand(p.workspace_id, p.prompt_text) THEN 'branded' ELSE 'non_branded' END
     WHERE p.workspace_id = p_workspace_id
       AND p.branding_source = 'auto'
       AND p.branding IS DISTINCT FROM
           CASE WHEN prompt_names_own_brand(p.workspace_id, p.prompt_text) THEN 'branded' ELSE 'non_branded' END
    RETURNING 1
  )
  SELECT count(*)::int FROM changed;
$$;


ALTER FUNCTION "public"."relabel_prompt_branding"("p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."release_ai_prompt_lock"("p_prompt_id" "uuid", "p_success" boolean, "p_error_message" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_frequency TEXT;
  v_next_run TIMESTAMPTZ;
BEGIN
  SELECT frequency INTO v_frequency
  FROM ai_prompts
  WHERE id = p_prompt_id;

  IF p_success THEN
    CASE v_frequency
      WHEN 'hourly' THEN
        v_next_run := NOW() + INTERVAL '1 hour';
      WHEN 'daily' THEN
        v_next_run := NOW() + INTERVAL '1 day';
      WHEN 'weekly' THEN
        v_next_run := NOW() + INTERVAL '1 week';
      ELSE
        v_next_run := NOW() + INTERVAL '1 day';
    END CASE;

    UPDATE ai_prompts
    SET 
      processing_at = NULL,
      processing_by = NULL,
      last_run_at = NOW(),
      next_run_at = v_next_run,
      updated_at = NOW()
    WHERE id = p_prompt_id;
  ELSE
    UPDATE ai_prompts
    SET 
      processing_at = NULL,
      processing_by = NULL,
      updated_at = NOW()
    WHERE id = p_prompt_id;
  END IF;
END;
$$;


ALTER FUNCTION "public"."release_ai_prompt_lock"("p_prompt_id" "uuid", "p_success" boolean, "p_error_message" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."release_ai_prompt_lock"("p_prompt_id" "uuid", "p_success" boolean, "p_error_message" "text") IS 'Release prompt lock after execution and update scheduling (next_run_at, last_run_at)';



CREATE OR REPLACE FUNCTION "public"."release_ai_prompt_locks"("p_prompt_ids" "uuid"[], "p_success" boolean DEFAULT true) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_count integer;
begin
  if p_prompt_ids is null or array_length(p_prompt_ids, 1) is null then
    return 0;
  end if;

  if p_success then
    update ai_prompts p
    set processing_at = null,
        processing_by = null,
        last_run_at   = now(),
        next_run_at   = now() + case p.frequency
                                  when 'hourly' then interval '1 hour'
                                  when 'weekly' then interval '1 week'
                                  else interval '1 day'
                                end,
        updated_at    = now()
    where p.id = any(p_prompt_ids);
  else
    update ai_prompts p
    set processing_at = null,
        processing_by = null,
        updated_at    = now()
    where p.id = any(p_prompt_ids);
  end if;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


ALTER FUNCTION "public"."release_ai_prompt_locks"("p_prompt_ids" "uuid"[], "p_success" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."review_pending"("p_workspace_id" "uuid", "p_limit" integer DEFAULT 5, "p_offset" integer DEFAULT 0) RETURNS TABLE("id" "uuid", "board" "text", "board_name" "text", "title" "text", "priority" "text", "priority_score" numeric, "action" "text", "target_page" "text", "primary_keyword" "text", "detector" "text", "why" "text", "agent_name" "text", "created_at" timestamp with time zone, "total_count" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  select r.id,
         coalesce(d.key, 'content') as board,
         d.name as board_name,
         coalesce(r.properties->>'title', 'Untitled') as title,
         r.properties->>'priority' as priority,
         coalesce((r.detail->>'priority_score')::numeric, 0) as priority_score,
         r.properties->>'action' as action,
         r.properties->>'target_page' as target_page,
         r.properties->>'primary_keyword' as primary_keyword,
         r.detail->>'detector' as detector,
         coalesce(r.recommendation->'why'->>0, r.recommendation->>'what') as why,
         a.name as agent_name,
         r.created_at,
         count(*) over () as total_count
    from public.records r
    join public.grids d on d.id = r.grid_id
    left join public.agents a on a.id::text = r.properties->'agent'->>'agent_id'
   where r.workspace_id = p_workspace_id
     and (r.detail->>'approval' = 'pending' or r.properties->>'status' = 'suggested')
   order by coalesce((r.detail->>'priority_score')::numeric, 0) desc, r.created_at desc
   limit greatest(1, least(coalesce(p_limit, 5), 100))
  offset greatest(0, coalesce(p_offset, 0))
$$;


ALTER FUNCTION "public"."review_pending"("p_workspace_id" "uuid", "p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."schema_health"() RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_catalog'
    AS $$
with fns as (
  select p.oid, p.proname, p.prosrc, p.prosecdef, p.proacl
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
),
called as (
  select distinct f.proname as caller, lower(m[1]) as callee
  from fns f,
       lateral regexp_matches(f.prosrc, '(?:perform|select|:=)\s+([a-z_][a-z0-9_]*)\s*\(', 'gi') m
),
missing as (
  select c.caller, c.callee
  from called c
  where not exists (select 1 from pg_proc p where lower(p.proname) = c.callee)
    and not exists (select 1 from pg_get_keywords() k where k.word = c.callee)
),
null_blind as (
  select h.tablename, h.policyname, h.cmd, h.col
  from (
    select p.tablename, p.policyname, p.cmd, m[1] as col
    from pg_policies p,
         lateral regexp_matches(
           coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
           '([a-z_][a-z0-9_]*)\s*(?:<>|!=)\s*auth\.uid\(\)', 'g') m
    where p.schemaname = 'public'
  ) h
  join information_schema.columns c
    on c.table_schema = 'public'
   and c.table_name = h.tablename
   and c.column_name = h.col
  where c.is_nullable = 'YES'
)
select jsonb_build_object(
  'generated_at', now(),
  'all_functions', coalesce((select jsonb_agg(distinct proname order by proname) from fns), '[]'::jsonb),
  'missing_callees', coalesce((
    select jsonb_agg(jsonb_build_object('function', caller, 'calls_missing', callee) order by caller)
    from missing), '[]'::jsonb),
  'definer_anon', coalesce((
    select jsonb_agg(proname order by proname) from fns
    where prosecdef and array_to_string(proacl::text[], ' ') like '%anon=X%'), '[]'::jsonb),
  'open_policies', coalesce((
    select jsonb_agg(jsonb_build_object('table', tablename, 'policy', policyname) order by tablename)
    from pg_policies
    where schemaname = 'public' and qual = 'true' and cmd in ('SELECT','ALL')
      and roles::text ~ '(anon|authenticated)'), '[]'::jsonb),
  'null_blind_policies', coalesce((
    select jsonb_agg(jsonb_build_object('table', tablename, 'policy', policyname, 'column', col)
                     order by tablename, policyname)
    from null_blind), '[]'::jsonb),
  'uncalled_defs', coalesce((
    select jsonb_agg(f.proname order by f.proname) from fns f
    where f.oid not in (select tgfoid from pg_trigger where not tgisinternal)
      and not exists (select 1 from fns g where g.oid <> f.oid and g.prosrc ~ ('\y' || f.proname || '\y'))
      and not exists (select 1 from pg_policies p
                      where p.schemaname='public'
                        and coalesce(p.qual,'') || coalesce(p.with_check,'') ~ ('\y' || f.proname || '\y'))
      and not exists (select 1 from cron.job j where j.command ~ ('\y' || f.proname || '\y'))
      and not exists (select 1 from pg_class c join pg_namespace n2 on n2.oid = c.relnamespace
                      where n2.nspname='public' and c.relkind in ('v','m')
                        and pg_get_viewdef(c.oid) ~ ('\y' || f.proname || '\y'))
    ), '[]'::jsonb)
);
$$;


ALTER FUNCTION "public"."schema_health"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_brand_brain"("p_workspace_id" "uuid", "p_embedding" "extensions"."vector", "p_query" "text" DEFAULT NULL::"text", "p_user_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 12, "p_min_similarity" double precision DEFAULT 0.3) RETURNS TABLE("kind" "text", "id" "uuid", "section" "text", "content" "text", "source" "text", "similarity" double precision, "score" double precision, "file_name" "text", "heading" "text")
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
  with q as (
    select case when coalesce(btrim(p_query), '') = '' then null else websearch_to_tsquery('simple', p_query) end as ts
  ),
  live as (
    select i.id, i.section, i.content, i.source, i.embedding, i.fts
      from public.brain_items i
     where i.workspace_id = p_workspace_id and i.superseded_by is null and i.status = 'active'
       and (i.scope = 'workspace' or i.user_id = p_user_id)
  ),
  item_vec as (
    select id, row_number() over () as r from (
      select l.id from live l
       where l.embedding is not null and 1 - (l.embedding <=> p_embedding) >= p_min_similarity
       order by l.embedding <=> p_embedding limit p_limit * 3) x
  ),
  item_kw as (
    select id, row_number() over () as r from (
      select l.id from live l, q
       where q.ts is not null and l.fts @@ q.ts
       order by ts_rank_cd(l.fts, q.ts) desc limit p_limit * 3) x
  ),
  chunk_vec as (
    select id, row_number() over () as r from (
      select c.id from public.brain_file_chunks c
       where c.workspace_id = p_workspace_id and c.embedding is not null
         and 1 - (c.embedding <=> p_embedding) >= p_min_similarity
       order by c.embedding <=> p_embedding limit p_limit * 3) x
  ),
  chunk_kw as (
    select id, row_number() over () as r from (
      select c.id from public.brain_file_chunks c, q
       where c.workspace_id = p_workspace_id and q.ts is not null and c.fts @@ q.ts
       order by ts_rank_cd(c.fts, q.ts) desc limit p_limit * 3) x
  ),
  fused as (
    select 'item'::text as kind, id, sum(1.0 / (60 + r)) as score
      from (select * from item_vec union all select * from item_kw) x group by id
    union all
    select 'passage'::text, id, sum(1.0 / (60 + r))
      from (select * from chunk_vec union all select * from chunk_kw) x group by id
  )
  select f.kind, f.id,
         i.section, coalesce(i.content, c.content), coalesce(i.source, 'file'),
         case when f.kind = 'item' then 1 - (i.embedding <=> p_embedding) else 1 - (c.embedding <=> p_embedding) end,
         f.score::double precision, bf.name, c.heading
    from fused f
    left join public.brain_items i on f.kind = 'item' and i.id = f.id
    left join public.brain_file_chunks c on f.kind = 'passage' and c.id = f.id
    left join public.brain_files bf on bf.id = c.file_id
   order by f.score desc
   limit p_limit
$$;


ALTER FUNCTION "public"."search_brand_brain"("p_workspace_id" "uuid", "p_embedding" "extensions"."vector", "p_query" "text", "p_user_id" "uuid", "p_limit" integer, "p_min_similarity" double precision) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."secrets_maintain_lookup"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
begin
  if new.secret_value is null then
    new.secret_hash := null;
    new.issued_key := false;
  elsif new.secret_value !~ '^v[12]\.' then
    new.secret_hash := encode(extensions.digest(new.secret_value, 'sha256'), 'hex');
    new.issued_key := new.secret_value like 'orchly\_%';
  elsif tg_op = 'UPDATE' then
    new.secret_hash := coalesce(new.secret_hash, old.secret_hash);
    new.issued_key := coalesce(new.issued_key, old.issued_key, false);
  elsif new.secret_hash is null then
    raise exception 'secrets: an encrypted secret_value needs secret_hash set by the writer';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."secrets_maintain_lookup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."seed_workspace_grids"("p_workspace_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare
  v_db uuid; v_spec jsonb; v_prop jsonb; v_pos int;
  v_catalog jsonb := $catalog$[
    {
        "key": "content",
        "icon": "PenLine",
        "name": "Content",
        "status": {
            "groups": [
                {
                    "name": "To-do",
                    "options": [
                        {
                            "id": "backlog",
                            "color": "gray",
                            "label": "Ideas"
                        },
                        {
                            "id": "scheduled",
                            "color": "purple",
                            "label": "Scheduled"
                        }
                    ]
                },
                {
                    "name": "In progress",
                    "options": [
                        {
                            "id": "in_progress",
                            "color": "amber",
                            "label": "Drafting"
                        },
                        {
                            "id": "review",
                            "color": "blue",
                            "label": "Review"
                        }
                    ]
                },
                {
                    "name": "Complete",
                    "options": [
                        {
                            "id": "done",
                            "color": "green",
                            "label": "Done"
                        },
                        {
                            "id": "published",
                            "color": "teal",
                            "label": "Published"
                        }
                    ]
                }
            ]
        },
        "properties": [
            {
                "key": "title",
                "type": "text",
                "label": "Task",
                "primary": true
            },
            {
                "key": "priority",
                "icon": "Flag",
                "type": "multi_select",
                "label": "Priority",
                "config": {
                    "max": 1,
                    "options": [
                        {
                            "id": "urgent",
                            "color": "red",
                            "label": "Urgent"
                        },
                        {
                            "id": "high",
                            "color": "amber",
                            "label": "High"
                        },
                        {
                            "id": "normal",
                            "color": "gray",
                            "label": "Normal"
                        },
                        {
                            "id": "low",
                            "color": "slate",
                            "label": "Low"
                        }
                    ]
                }
            },
            {
                "key": "action",
                "type": "multi_select",
                "label": "Action",
                "config": {
                    "max": 1,
                    "options": [
                        {
                            "id": "write",
                            "color": "green",
                            "label": "Write new"
                        },
                        {
                            "id": "refresh",
                            "color": "blue",
                            "label": "Refresh existing"
                        },
                        {
                            "id": "advisory",
                            "color": "gray",
                            "label": "Advisory"
                        }
                    ]
                }
            },
            {
                "key": "primary_keyword",
                "type": "text",
                "label": "Primary keyword"
            },
            {
                "key": "target_page",
                "type": "url",
                "label": "Target page"
            },
            {
                "key": "search_volume",
                "type": "number",
                "label": "Search volume",
                "config": {
                    "source": {
                        "input": {
                            "keyword": "primary_keyword"
                        },
                        "metric": "dfs.keyword.search_volume",
                        "params": {
                            "market": "auto"
                        }
                    },
                    "display": "compact"
                }
            },
            {
                "key": "keyword_difficulty",
                "type": "number",
                "label": "Difficulty",
                "config": {
                    "source": {
                        "input": {
                            "keyword": "primary_keyword"
                        },
                        "metric": "dfs.keyword.difficulty",
                        "params": {
                            "market": "auto"
                        }
                    },
                    "display": "score"
                }
            },
            {
                "key": "detected_at",
                "type": "date",
                "label": "Detected"
            },
            {
                "key": "scheduled_for",
                "type": "date",
                "label": "Scheduled"
            },
            {
                "key": "published_at",
                "type": "date",
                "label": "Published"
            },
            {
                "key": "document_url",
                "type": "document",
                "label": "Article"
            },
            {
                "key": "agent",
                "type": "agent",
                "label": "Agent"
            }
        ],
        "description": "Topics to write or refresh, with the evidence behind each one."
    }
]$catalog$::jsonb;
begin
  for v_spec in select * from jsonb_array_elements(v_catalog) loop
    insert into grids (workspace_id, key, name, icon, description, is_system)
    values (p_workspace_id, v_spec->>'key', v_spec->>'name', v_spec->>'icon', v_spec->>'description', true)
    on conflict (workspace_id, key) do update set name = excluded.name
    returning id into v_db;

    insert into grid_columns (grid_id, key, label, type, config, is_system, position)
    values (v_db, 'status', 'Status', 'status', v_spec->'status', true, 0)
    on conflict (grid_id, key) do update set config = excluded.config;

    v_pos := 1;
    for v_prop in select * from jsonb_array_elements(v_spec->'properties') loop
      insert into grid_columns (grid_id, key, label, type, config, icon, is_system, is_primary, position)
      values (v_db, v_prop->>'key', v_prop->>'label', v_prop->>'type',
              coalesce(v_prop->'config', '{}'::jsonb), v_prop->>'icon', true,
              coalesce((v_prop->>'primary')::boolean, false), v_pos)
      on conflict (grid_id, key) do update
        set label = excluded.label, type = excluded.type,
            -- Shape converges on the catalog; WIRING is not the catalog's to state. An agent column
            -- somebody (or configure_seeded_agent_columns) has already wired keeps what it has.
            config = case
                       when (excluded.type = 'agent'
                             and coalesce(grid_columns.config->>'agent_id', '') <> '')
                         or grid_columns.config ? 'source'
                       then grid_columns.config
                       else excluded.config
                     end,
            icon = excluded.icon, position = excluded.position;
      v_pos := v_pos + 1;
    end loop;

    insert into grid_views (grid_id, name, layout, group_by, visible, is_default, position)
    select v_db, 'Board', 'board', 'status', jsonb_build_array('priority', 'action', 'search_volume', 'keyword_difficulty', 'agent'), true, 0
    where not exists (select 1 from grid_views where grid_id = v_db and layout = 'board');

    insert into grid_views (grid_id, name, layout, sorts, visible, position)
    select v_db, 'Table', 'table', '[{"property":"detected_at","dir":"desc"}]'::jsonb,
           (select jsonb_agg(key order by position) from grid_columns where grid_id = v_db), 1
    where not exists (select 1 from grid_views where grid_id = v_db and layout = 'table');
  end loop;

  -- Seeding a collection that has an agent column means seeding a column that can run. Leaving this
  -- to the caller is what let a backfill produce a shell column nobody could add a row through.
  perform configure_seeded_agent_columns();
end;
$_$;


ALTER FUNCTION "public"."seed_workspace_grids"("p_workspace_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."seed_workspace_grids_on_create"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  perform seed_workspace_grids(new.id);
  perform configure_seeded_agent_columns();
  perform apply_content_column_order();
  return new;
exception when others then
  raise warning 'seed_workspace_grids failed for %: %', new.id, sqlerrm;
  return new;
end;
$$;


ALTER FUNCTION "public"."seed_workspace_grids_on_create"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."seo_coverage_claim"("p_kind" "text", "p_subject" "text", "p_market" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.seo_coverage (kind, subject, market, status, claimed_at)
  values (p_kind, p_subject, p_market, 'fetching', now())
  on conflict (kind, subject, market) do update
    set status = 'fetching', claimed_at = now()
    where public.seo_coverage.status <> 'fetching'
       or public.seo_coverage.claimed_at < now() - interval '2 minutes';
  return found;
end;
$$;


ALTER FUNCTION "public"."seo_coverage_claim"("p_kind" "text", "p_subject" "text", "p_market" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_created_by"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
begin
  new.created_by := auth.uid();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_created_by"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_share_token"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  IF NEW.share_token IS NULL OR NEW.share_token = '' THEN
    NEW.share_token := generate_share_token();
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_share_token"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."shopping_catalog_overview"("p_workspace_id" "uuid") RETURNS json
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with recursive
  prods as (
    select p.id, coalesce(p.category_ids, '{}'::uuid[]) as category_ids
    from public.shopping_catalog_products p
    where p.workspace_id = p_workspace_id and p.is_active
  ),
  cats as (
    select c.id, c.parent_id, c.name, c.path
    from public.shopping_catalog_categories c
    where c.workspace_id = p_workspace_id
  ),
  -- Every category paired with itself and each of its ancestors. UNION (not UNION ALL) also stops a
  -- malformed parent cycle from recursing forever.
  anc (category_id, ancestor_id) as (
    select id, id from cats
    union
    select a.category_id, c.parent_id
    from anc a
    join cats c on c.id = a.ancestor_id
    where c.parent_id is not null
  ),
  -- A product counts once in each category on its paths, ancestors included.
  counts as (
    select a.ancestor_id as category_id, count(distinct p.id) as n
    from prods p
    cross join lateral unnest(p.category_ids) as leaf(id)
    join anc a on a.category_id = leaf.id
    group by a.ancestor_id
  )
  select json_build_object(
    'productCount', (select count(*) from prods),
    'uncategorized', (select count(*) from prods where cardinality(category_ids) = 0),
    'categories', coalesce((
      select json_agg(json_build_object(
        'id', c.id, 'name', c.name, 'path', c.path, 'parent_id', c.parent_id, 'count', n.n
      ) order by c.path)
      from cats c
      join counts n on n.category_id = c.id
    ), '[]'::json)
  );
$$;


ALTER FUNCTION "public"."shopping_catalog_overview"("p_workspace_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."shopping_catalog_overview"("p_workspace_id" "uuid") IS 'Catalog category rail for a workspace: product counts per category subtree, in one call. Invoker rights.';



CREATE OR REPLACE FUNCTION "public"."should_send_snapshot_email"("p_email" "text", "p_email_type" "text" DEFAULT 'daily'::"text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_pref RECORD;
BEGIN
  -- Get email preferences
  SELECT * INTO v_pref
  FROM public.email_preferences
  WHERE email = p_email
  ORDER BY updated_at DESC
  LIMIT 1;
  
  -- If no preference record exists, default to enabled
  IF NOT FOUND THEN
    RETURN true;
  END IF;
  
  -- If unsubscribed, never send
  IF v_pref.unsubscribed_at IS NOT NULL THEN
    RETURN false;
  END IF;
  
  -- Check specific email type preference
  IF p_email_type = 'daily' THEN
    RETURN COALESCE(v_pref.daily_snapshot_enabled, true) AND COALESCE(v_pref.snapshot_emails_enabled, true);
  ELSIF p_email_type = 'monthly' THEN
    RETURN COALESCE(v_pref.monthly_snapshot_enabled, true) AND COALESCE(v_pref.snapshot_emails_enabled, true);
  END IF;
  
  -- Default to enabled
  RETURN COALESCE(v_pref.snapshot_emails_enabled, true);
END;
$$;


ALTER FUNCTION "public"."should_send_snapshot_email"("p_email" "text", "p_email_type" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."should_send_snapshot_email"("p_email" "text", "p_email_type" "text") IS 'Check if email should receive snapshot emails based on preferences';



CREATE OR REPLACE FUNCTION "public"."site_health_issues"("p_workspace_id" "uuid", "p_site_id" "uuid" DEFAULT NULL::"uuid", "p_check_id" "text" DEFAULT NULL::"text", "p_limit" integer DEFAULT 500) RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with site as (
    select s.id
    from public.site_health_sites s
    where s.workspace_id = p_workspace_id
      and (p_site_id is null or s.id = p_site_id)
    order by s.created_at asc
    limit 1
  ),
  picked as (
    select i.id, i.check_id, i.signature, i.pillar, i.category, i.scope, i.kind, i.severity, i.surface,
           i.state, i.confidence, i.url_count, i.impact, i.reach, i.stage, i.evidence,
           i.clicks_at_risk, i.citations_at_risk, i.first_seen_crawl, i.last_seen_crawl, i.resolved_at, i.origin
    from public.site_health_issues i
    join site on i.site_id = site.id
    where p_check_id is null or i.check_id = p_check_id
    order by i.impact desc nulls last
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  )
  select case when not exists (select 1 from site) then null else jsonb_build_object(
    'site_id', (select id from site),
    'counts', (
      select jsonb_build_object(
        'open', count(*) filter (where i.state = 'open'),
        'fixed', count(*) filter (where i.state = 'fixed'),
        'ignored', count(*) filter (where i.state = 'ignored')
      )
      from public.site_health_issues i
      join site on i.site_id = site.id
    ),
    'issues', coalesce((select jsonb_agg(to_jsonb(p) order by p.impact desc nulls last) from picked p), '[]'::jsonb)
  ) end
$$;


ALTER FUNCTION "public"."site_health_issues"("p_workspace_id" "uuid", "p_site_id" "uuid", "p_check_id" "text", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."site_health_overview"("p_workspace_id" "uuid", "p_site_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with site as (
    select s.id, s.workspace_id, s.root_url, s.cadence, s.layers, s.edge_overrides, s.write_mode, s.max_urls, s.schedule_slot
    from public.site_health_sites s
    where s.workspace_id = p_workspace_id
      and (p_site_id is null or s.id = p_site_id)
    order by s.created_at asc
    limit 1
  ),
  latest as (
    select c.id, c.state, c.started_at, c.finished_at, c.urls_discovered, c.urls_fetched, c.urls_rendered,
           c.pages_analysed, c.pages_reused, c.pages_deferred, c.pages_truncated,
           c.scores, c.funnel, c.stopped_reason
    from public.site_health_crawls c
    join site on c.site_id = site.id
    where c.state in ('done', 'partial')
    order by c.id desc
    limit 1
  ),
  active as (
    select c.id, c.state, c.started_at
    from public.site_health_crawls c
    join site on c.site_id = site.id
    where c.state in ('queued', 'crawling', 'checking', 'reconciling', 'scoring')
      and c.started_at >= now() - interval '90 minutes'
    order by c.id desc
    limit 1
  ),
  top_issues as (
    select i.id, i.check_id, i.signature, i.pillar, i.category, i.scope, i.kind, i.severity, i.surface,
           i.state, i.confidence, i.url_count, i.impact, i.reach, i.stage, i.evidence,
           i.clicks_at_risk, i.citations_at_risk, i.first_seen_crawl, i.last_seen_crawl, i.resolved_at, i.origin
    from public.site_health_issues i
    join site on i.site_id = site.id
    where i.state = 'open'
    order by i.impact desc nulls last
    limit 10
  )
  select case when not exists (select 1 from site) then null else jsonb_build_object(
    'site', (select to_jsonb(s) from site s),
    'latest_crawl', (select to_jsonb(l) from latest l),
    'active_crawl', (select to_jsonb(a) from active a),
    'top_issues', coalesce((select jsonb_agg(to_jsonb(t) order by t.impact desc nulls last) from top_issues t), '[]'::jsonb),
    'open_count', (select count(*) from public.site_health_issues i join site on i.site_id = site.id where i.state = 'open'),
    'tracking_mode', (select w.tracking_mode from public.workspaces w where w.id = p_workspace_id)
  ) end
$$;


ALTER FUNCTION "public"."site_health_overview"("p_workspace_id" "uuid", "p_site_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."site_health_sites_assign_slot"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
begin
  if new.schedule_slot = 0 then
    new.schedule_slot :=
      mod(abs(('x' || substr(md5(new.id::text), 1, 8))::bit(32)::bigint), 672)::smallint;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."site_health_sites_assign_slot"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."site_health_status"("p_workspace_id" "uuid", "p_site_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with site as (
    select s.id
    from public.site_health_sites s
    where s.workspace_id = p_workspace_id
      and (p_site_id is null or s.id = p_site_id)
    order by s.created_at asc
    limit 1
  ),
  latest as (
    select c.id, c.finished_at
    from public.site_health_crawls c
    join site on c.site_id = site.id
    where c.state in ('done', 'partial')
    order by c.id desc
    limit 1
  ),
  active as (
    select c.id, c.state, c.started_at
    from public.site_health_crawls c
    join site on c.site_id = site.id
    where c.state in ('queued', 'crawling', 'checking', 'reconciling', 'scoring')
      and c.started_at >= now() - interval '90 minutes'
    order by c.id desc
    limit 1
  )
  select case when not exists (select 1 from site) then null else jsonb_build_object(
    'site_id', (select id from site),
    'crawl_id', (select id from latest),
    'finished_at', (select finished_at from latest),
    'active_crawl', (select to_jsonb(a) from active a)
  ) end
$$;


ALTER FUNCTION "public"."site_health_status"("p_workspace_id" "uuid", "p_site_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."stamp_enrichment_provenance"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_add jsonb;
begin
  select coalesce(jsonb_object_agg(p.key, jsonb_build_object(
           'fetched_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'metric',     p.config->'source'->>'metric',
           'subject',    lower(trim(new.properties ->> (p.config->'source'->'input'->>'keyword'))),
           'params_hash','detector')), '{}'::jsonb)
    into v_add
  from grid_columns p
  where p.grid_id = new.grid_id
    and p.config ? 'source'
    and new.properties ? p.key
    and jsonb_typeof(new.properties -> p.key) <> 'null'
    and not (coalesce(new.enrichment, '{}'::jsonb) ? p.key);

  if v_add <> '{}'::jsonb then
    new.enrichment := coalesce(new.enrichment, '{}'::jsonb) || v_add;
  end if;
  return new;
exception when others then
  raise warning 'stamp_enrichment_provenance failed for %: %', new.id, sqlerrm;
  return new;
end;
$$;


ALTER FUNCTION "public"."stamp_enrichment_provenance"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_onboarding_to_jwt"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id uuid;
BEGIN
  -- Only proceed if ai_onboarding_complete changed to true
  IF NEW.ai_onboarding_complete = true AND 
     (OLD.ai_onboarding_complete IS NULL OR OLD.ai_onboarding_complete = false) THEN
    
    -- Get the user_id for this organization (first member)
    SELECT user_id INTO v_user_id
    FROM organization_members
    WHERE organization_id = NEW.id
    LIMIT 1;
    
    IF v_user_id IS NOT NULL THEN
      -- Update the user's JWT metadata
      UPDATE auth.users
      SET raw_app_meta_data = 
        COALESCE(raw_app_meta_data, '{}'::jsonb) || 
        jsonb_build_object('onboarding_complete', true)
      WHERE id = v_user_id;
      
      RAISE NOTICE 'Auto-synced onboarding completion to JWT for user %', v_user_id;
    END IF;
  END IF;
  
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."sync_onboarding_to_jwt"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."sync_onboarding_to_jwt"() IS 'Automatically syncs onboarding completion status to user JWT metadata for instant checks';



CREATE OR REPLACE FUNCTION "public"."sync_prompt_models_for_org"("p_org_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_allowed_models text[];
  v_workspace_ids uuid[];
  v_updated_count int := 0;
BEGIN
  -- Get allowed models for this org's plan
  SELECT get_allowed_ai_models_for_workspace(w.id) INTO v_allowed_models
  FROM workspaces w WHERE w.organization_id = p_org_id LIMIT 1;

  -- Get all workspace IDs for this org
  SELECT array_agg(id) INTO v_workspace_ids
  FROM workspaces WHERE organization_id = p_org_id;

  IF v_workspace_ids IS NULL THEN
    RETURN jsonb_build_object('success', true, 'updated', 0, 'models', to_jsonb(v_allowed_models));
  END IF;

  -- UPGRADE: Add newly available models that aren't already on the prompt
  -- This does NOT touch models the user intentionally deselected within their plan
  -- e.g., if plan allows [chatgpt, gemini, perplexity, claude] and prompt has [chatgpt, gemini],
  -- we add perplexity and claude (new plan models), but don't know if user removed them intentionally
  -- So on upgrade: we add ALL new plan models to every prompt
  UPDATE ai_prompts
  SET target_models = (
    -- Union of current models + newly allowed models, filtered to only allowed
    SELECT array_agg(DISTINCT m ORDER BY m)
    FROM (
      SELECT unnest(target_models) AS m  -- keep existing
      UNION
      SELECT unnest(v_allowed_models) AS m  -- add new plan models
    ) combined
    WHERE m = ANY(v_allowed_models)  -- but remove any that are no longer in plan (downgrade)
  ),
  updated_at = now()
  WHERE workspace_id = ANY(v_workspace_ids)
    -- Only update prompts that actually need changes
    AND (
      -- Has models not in plan (downgrade case)
      NOT (target_models <@ v_allowed_models)
      -- Or is missing models that are in plan (upgrade case)
      OR NOT (v_allowed_models <@ target_models)
    );

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'updated', v_updated_count,
    'allowed_models', to_jsonb(v_allowed_models),
    'org_id', p_org_id
  );
END;
$$;


ALTER FUNCTION "public"."sync_prompt_models_for_org"("p_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_workspace_tracking_for_billing"("p_grace_days" integer DEFAULT 15) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_paused integer := 0;
  v_resumed integer := 0;
begin
  if exists (select 1 from instance_settings where edition = 'community') then
    return jsonb_build_object('paused', 0, 'resumed', 0, 'grace_days', p_grace_days, 'skipped', 'self-hosted');
  end if;

  -- Resume first, so a re-subscribing customer is live in the same run. Only 'unpaid' is touched:
  -- a workspace paused by hand or for another reason is never resumed by billing.
  update workspaces w
  set tracking_mode = 'live', tracking_paused_reason = null, updated_at = now()
  where w.tracking_mode = 'paused'
    and w.tracking_paused_reason = 'unpaid'
    and exists (
      select 1 from organization_subscriptions s
      where s.org_id = w.organization_id and s.status in ('active', 'trialing')
    );
  get diagnostics v_resumed = row_count;

  update workspaces w
  set tracking_mode = 'paused', tracking_paused_reason = 'unpaid', updated_at = now()
  where w.tracking_mode = 'live'
    and w.organization_id is not null
    and not exists (
      select 1 from organization_subscriptions s
      where s.org_id = w.organization_id and s.status in ('active', 'trialing')
    )
    and (
      exists (select 1 from organization_subscriptions s where s.org_id = w.organization_id)
      or w.created_at < now() - make_interval(days => p_grace_days)
    );
  get diagnostics v_paused = row_count;

  return jsonb_build_object('paused', v_paused, 'resumed', v_resumed, 'grace_days', p_grace_days);
end;
$$;


ALTER FUNCTION "public"."sync_workspace_tracking_for_billing"("p_grace_days" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."thread_save_draft"("p_thread_id" "uuid", "p_workspace_id" "uuid", "p_draft" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (
    select 1 from workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid()
  ) then
    raise exception 'not a member of this workspace';
  end if;

  update social_listening_threads
  set draft_reply = p_draft
  where id = p_thread_id and workspace_id = p_workspace_id;
end;
$$;


ALTER FUNCTION "public"."thread_save_draft"("p_thread_id" "uuid", "p_workspace_id" "uuid", "p_draft" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."threads_decide"("p_thread_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text", "p_reply_url" "text" DEFAULT NULL::"text") RETURNS TABLE("affected" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_n bigint := 0; v_status text;
begin
  if not exists (
    select 1 from workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid()
  ) then
    raise exception 'not a member of this workspace';
  end if;

  v_status := case p_action
                when 'approve' then 'queued'
                when 'reject'  then 'rejected'
                when 'replied' then 'replied'
                when 'reset'   then 'suggested'
                else null
              end;
  if v_status is null then raise exception 'threads_decide: unknown action %', p_action; end if;

  update social_listening_threads t
  set status     = v_status,
      decided_at = case when v_status = 'suggested' then null else now() end,
      decided_by = case when v_status = 'suggested' then null else auth.uid() end,
      replied_at = case when v_status = 'replied' then now()
                        when v_status = 'suggested' then null
                        else t.replied_at end,
      reply_url  = case when v_status = 'replied' then coalesce(p_reply_url, t.reply_url)
                        when v_status = 'suggested' then null
                        else t.reply_url end
  where t.id = any(p_thread_ids)
    and t.workspace_id = p_workspace_id;
  get diagnostics v_n = row_count;

  return query select v_n;
end;
$$;


ALTER FUNCTION "public"."threads_decide"("p_thread_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text", "p_reply_url" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."threads_queue"("p_workspace_id" "uuid", "p_statuses" "text"[] DEFAULT ARRAY['suggested'::"text"], "p_search" "text" DEFAULT NULL::"text", "p_mention_types" "text"[] DEFAULT NULL::"text"[], "p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0, "p_sort" "text" DEFAULT 'priority'::"text", "p_dir" "text" DEFAULT 'desc'::"text") RETURNS TABLE("id" "uuid", "external_id" "text", "url" "text", "title" "text", "body" "text", "author" "text", "subreddit" "text", "score" integer, "num_comments" integer, "created_at_source" timestamp with time zone, "status" "text", "priority_score" integer, "draft_reply" "text", "reply_url" "text", "decided_at" timestamp with time zone, "mention_type" "text", "sentiment" "text", "term" "text", "total_count" bigint)
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $_$
declare
  v_col text;
  v_dir text;
begin
  /*
   * Sorting happens HERE, not in the browser.
   *
   * The queue is server-paginated over 12k rows, so a client-side sort would reorder the fifty rows
   * on screen and quietly leave the other 12,500 where they were. Every column header would then be
   * a small lie: "newest first" showing the newest of page 3.
   *
   * The column is whitelisted rather than interpolated, so p_sort can never carry SQL in.
   */
  v_col := case p_sort
             when 'posted'    then 'b.created_at_source'
             when 'comments'  then 'b.num_comments'
             when 'score'     then 'b.score'
             when 'subreddit' then 'b.subreddit'
             when 'title'     then 'b.title'
             when 'type'      then 'b.mention_type'
             when 'sentiment' then 'b.sentiment'
             when 'term'      then 'b.term'
             else 'b.priority_score'
           end;
  v_dir := case when lower(coalesce(p_dir, 'desc')) = 'asc' then 'asc' else 'desc' end;

  return query execute format($q$
    with base as (
      select t.*, m.mention_type, m.sentiment,
             coalesce(k.keyword, c.name, c.domain, s.keyword) as term
      from social_listening_threads t
      cross join lateral (
        select mm.mention_type, mm.sentiment, mm.tracked_keyword_id, mm.competitor_id, mm.serp_keyword_id
        from social_listening_thread_mentions mm
        where mm.thread_id = t.id
        order by case mm.mention_type
                   when 'brand_mention'      then 1
                   when 'competitor_mention' then 2
                   when 'google_ranked'      then 3
                   else 4
                 end
        limit 1
      ) m
      left join social_listening_tracked_keywords k on k.id = m.tracked_keyword_id
      left join ai_competitors                    c on c.id = m.competitor_id
      left join social_listening_serp_keywords    s on s.id = m.serp_keyword_id
      where t.workspace_id = $1
        and t.status = any($2)
        and ($4 is null or m.mention_type = any($4))
        and ($3 is null or $3 = '' or t.title ilike '%%' || $3 || '%%'
             or t.subreddit ilike '%%' || $3 || '%%')
    )
    select b.id, b.external_id, b.url, b.title, b.body, b.author, b.subreddit,
           b.score, b.num_comments, b.created_at_source,
           b.status, b.priority_score, b.draft_reply, b.reply_url, b.decided_at,
           b.mention_type, b.sentiment, b.term,
           count(*) over () as total_count
    from base b
    -- b.id last so a page boundary can never show the same row twice or skip one on ties.
    order by %s %s nulls last, b.id
    limit $5 offset $6
  $q$, v_col, v_dir)
  using p_workspace_id, p_statuses, p_search, p_mention_types,
        greatest(p_limit, 0), greatest(p_offset, 0);
end;
$_$;


ALTER FUNCTION "public"."threads_queue"("p_workspace_id" "uuid", "p_statuses" "text"[], "p_search" "text", "p_mention_types" "text"[], "p_limit" integer, "p_offset" integer, "p_sort" "text", "p_dir" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."trg_sync_brand_profile"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  PERFORM upsert_workspace_brand(
    NEW.workspace_id, 'own', NEW.brand_name, NEW.brand_url,
    COALESCE(NEW.aliases, '{}'), COALESCE(NEW.alias_domains, '{}'));
  RETURN NEW;
END $$;


ALTER FUNCTION "public"."trg_sync_brand_profile"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."trg_sync_competitor"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if tg_op = 'DELETE' then
    perform demote_competitor_brand(old.workspace_id, old.name, coalesce(old.domain, old.website));
    return old;
  end if;
  if new.is_active then
    perform upsert_workspace_brand(
      new.workspace_id, 'competitor', new.name, coalesce(new.domain, new.website),
      coalesce(new.aliases, '{}'),
      array_remove(coalesce(new.alias_domains, '{}') || array[new.website], null));
  elsif tg_op = 'UPDATE' and old.is_active then
    perform demote_competitor_brand(new.workspace_id, new.name, coalesce(new.domain, new.website));
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."trg_sync_competitor"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_organization_subscription_polar"("p_org_id" "uuid", "p_user_id" "uuid", "p_plan_id" "uuid", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_polar_subscription_id" "text", "p_billing_period" "text", "p_checkout_email" "text" DEFAULT NULL::"text", "p_polar_customer_id" "text" DEFAULT NULL::"text", "p_polar_checkout_id" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
DECLARE
  v_subscription_id UUID;
  v_existing_subscription UUID;
BEGIN
  -- Check if subscription already exists for this organization
  SELECT id INTO v_existing_subscription
  FROM organization_subscriptions
  WHERE org_id = p_org_id
    AND status IN ('active', 'trialing', 'past_due')
  ORDER BY updated_at DESC
  LIMIT 1;

  IF v_existing_subscription IS NOT NULL THEN
    -- Update existing subscription
    UPDATE organization_subscriptions
    SET
      plan_id = p_plan_id,
      status = p_status,
      current_period_start = p_current_period_start,
      current_period_end = p_current_period_end,
      polar_subscription_id = p_polar_subscription_id,
      billing_period = p_billing_period,
      checkout_email = COALESCE(p_checkout_email, checkout_email),
      polar_customer_id = COALESCE(p_polar_customer_id, polar_customer_id),
      polar_checkout_id = COALESCE(p_polar_checkout_id, polar_checkout_id),
      user_id = p_user_id,
      payment_failure_count = CASE WHEN p_status = 'active' THEN 0 ELSE payment_failure_count END,
      updated_at = NOW()
    WHERE id = v_existing_subscription
    RETURNING id INTO v_subscription_id;
  ELSE
    -- Create new subscription
    INSERT INTO organization_subscriptions (
      org_id,
      user_id,
      plan_id,
      status,
      current_period_start,
      current_period_end,
      polar_subscription_id,
      polar_checkout_id,
      polar_customer_id,
      checkout_email,
      billing_period,
      created_at,
      updated_at
    ) VALUES (
      p_org_id,
      p_user_id,
      p_plan_id,
      p_status,
      p_current_period_start,
      p_current_period_end,
      p_polar_subscription_id,
      p_polar_checkout_id,
      p_polar_customer_id,
      p_checkout_email,
      p_billing_period,
      NOW(),
      NOW()
    )
    RETURNING id INTO v_subscription_id;
  END IF;

  RETURN v_subscription_id;
END;
$$;


ALTER FUNCTION "public"."update_organization_subscription_polar"("p_org_id" "uuid", "p_user_id" "uuid", "p_plan_id" "uuid", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_polar_subscription_id" "text", "p_billing_period" "text", "p_checkout_email" "text", "p_polar_customer_id" "text", "p_polar_checkout_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_prompt_execution_count"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'extensions'
    AS $$
BEGIN
  UPDATE ai_prompts
  SET 
    total_executions = total_executions + 1,
    last_executed_at = NEW.executed_at
  WHERE id = NEW.prompt_id;
  
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_prompt_execution_count"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."update_prompt_execution_count"() IS 'Automatically updates prompt execution counts on insert';



CREATE OR REPLACE FUNCTION "public"."update_prompt_tags"("p_workspace_id" "uuid", "p_prompt_ids" "uuid"[], "p_add" "uuid"[] DEFAULT '{}'::"uuid"[], "p_remove" "uuid"[] DEFAULT '{}'::"uuid"[]) RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  WITH changed AS (
    UPDATE ai_prompts p
       SET tag_ids = ARRAY(
             SELECT t FROM unnest(p.tag_ids || coalesce(p_add, '{}')) WITH ORDINALITY AS u(t, ord)
              WHERE NOT (t = ANY (coalesce(p_remove, '{}')))
              GROUP BY t ORDER BY min(ord)
           )
     WHERE p.workspace_id = p_workspace_id
       AND p.id = ANY (p_prompt_ids)
    RETURNING 1
  )
  SELECT count(*)::int FROM changed;
$$;


ALTER FUNCTION "public"."update_prompt_tags"("p_workspace_id" "uuid", "p_prompt_ids" "uuid"[], "p_add" "uuid"[], "p_remove" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at_column"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."update_updated_at_column"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_user_onboarding_metadata"("p_user_id" "uuid", "p_onboarding_complete" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if p_user_id is distinct from auth.uid() then
    raise exception 'can only update your own onboarding status' using errcode = '42501';
  end if;
  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('onboarding_complete', p_onboarding_complete)
   where id = p_user_id;
end;
$$;


ALTER FUNCTION "public"."update_user_onboarding_metadata"("p_user_id" "uuid", "p_onboarding_complete" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."update_user_onboarding_metadata"("p_user_id" "uuid", "p_onboarding_complete" boolean) IS 'Updates user JWT metadata with onboarding completion status for instant checks without DB queries';



CREATE OR REPLACE FUNCTION "public"."upsert_workspace_brand"("p_workspace_id" "uuid", "p_kind" "text", "p_name" "text", "p_domain" "text", "p_aliases" "text"[] DEFAULT '{}'::"text"[], "p_alias_domains" "text"[] DEFAULT '{}'::"text"[]) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_id  uuid;
  v_dom text := brand_normalize_domain(p_domain);
BEGIN
  IF p_kind = 'own' THEN
    SELECT id INTO v_id FROM workspace_brands WHERE workspace_id = p_workspace_id AND kind = 'own' LIMIT 1;
  ELSE
    SELECT a.brand_id INTO v_id FROM workspace_brand_aliases a
      WHERE a.workspace_id = p_workspace_id
        AND ( (v_dom IS NOT NULL AND a.alias_type = 'domain' AND a.alias = v_dom)
           OR (a.alias_type = 'name' AND a.alias = brand_normalize_name(p_name)) )
      LIMIT 1;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO workspace_brands (workspace_id, canonical_name, primary_domain, kind, is_active)
    VALUES (p_workspace_id, COALESCE(NULLIF(btrim(p_name), ''), v_dom, 'unknown'), v_dom, p_kind, true)
    RETURNING id INTO v_id;
  ELSE
    UPDATE workspace_brands SET
      canonical_name = COALESCE(NULLIF(btrim(p_name), ''), canonical_name),
      primary_domain = COALESCE(v_dom, primary_domain),
      kind = CASE WHEN p_kind = 'discovered' THEN kind ELSE p_kind END,
      is_active = true,
      updated_at = now()
    WHERE id = v_id;
  END IF;

  INSERT INTO workspace_brand_aliases (workspace_id, brand_id, alias, alias_type)
  SELECT DISTINCT p_workspace_id, v_id, brand_normalize_name(x), 'name'
  FROM unnest(array_remove(array_append(COALESCE(p_aliases, '{}'), p_name), NULL)) AS x
  WHERE brand_normalize_name(x) IS NOT NULL
  ON CONFLICT (workspace_id, alias, alias_type) DO UPDATE
    SET brand_id = EXCLUDED.brand_id
    WHERE workspace_brand_aliases.brand_id <> EXCLUDED.brand_id
      AND p_kind IN ('own', 'competitor')
      AND EXISTS (SELECT 1 FROM workspace_brands wb
                  WHERE wb.id = workspace_brand_aliases.brand_id AND wb.kind = 'discovered');

  INSERT INTO workspace_brand_aliases (workspace_id, brand_id, alias, alias_type)
  SELECT DISTINCT p_workspace_id, v_id, brand_normalize_domain(x), 'domain'
  FROM unnest(array_remove(array_append(COALESCE(p_alias_domains, '{}'), p_domain), NULL)) AS x
  WHERE brand_normalize_domain(x) IS NOT NULL
  ON CONFLICT (workspace_id, alias, alias_type) DO UPDATE
    SET brand_id = EXCLUDED.brand_id
    WHERE workspace_brand_aliases.brand_id <> EXCLUDED.brand_id
      AND p_kind IN ('own', 'competitor')
      AND EXISTS (SELECT 1 FROM workspace_brands wb
                  WHERE wb.id = workspace_brand_aliases.brand_id AND wb.kind = 'discovered');

  RETURN v_id;
END $$;


ALTER FUNCTION "public"."upsert_workspace_brand"("p_workspace_id" "uuid", "p_kind" "text", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."upsert_workspace_merchant"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text", "p_aliases" "text"[] DEFAULT '{}'::"text"[], "p_alias_domains" "text"[] DEFAULT '{}'::"text"[]) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_id  uuid;
  v_dom text := brand_normalize_domain(p_domain);
BEGIN
  SELECT a.merchant_id INTO v_id FROM workspace_merchant_aliases a
    WHERE a.workspace_id = p_workspace_id
      AND ( (v_dom IS NOT NULL AND a.alias_type = 'domain' AND a.alias = v_dom)
         OR (a.alias_type = 'name' AND a.alias = merchant_normalize_name(p_name)) )
    LIMIT 1;

  IF v_id IS NULL THEN
    INSERT INTO workspace_merchants (workspace_id, canonical_name, primary_domain, is_active)
    VALUES (p_workspace_id, COALESCE(NULLIF(btrim(p_name), ''), v_dom, 'unknown'), v_dom, true)
    RETURNING id INTO v_id;
  ELSE
    UPDATE workspace_merchants SET
      canonical_name = COALESCE(NULLIF(btrim(p_name), ''), canonical_name),
      primary_domain = COALESCE(v_dom, primary_domain),
      is_active = true,
      updated_at = now()
    WHERE id = v_id;
  END IF;

  INSERT INTO workspace_merchant_aliases (workspace_id, merchant_id, alias, alias_type)
  SELECT p_workspace_id, v_id, merchant_normalize_name(x), 'name'
  FROM unnest(array_remove(array_append(COALESCE(p_aliases, '{}'), p_name), NULL)) AS x
  WHERE merchant_normalize_name(x) IS NOT NULL
  ON CONFLICT (workspace_id, alias, alias_type) DO NOTHING;

  INSERT INTO workspace_merchant_aliases (workspace_id, merchant_id, alias, alias_type)
  SELECT p_workspace_id, v_id, brand_normalize_domain(x), 'domain'
  FROM unnest(array_remove(array_append(COALESCE(p_alias_domains, '{}'), p_domain), NULL)) AS x
  WHERE brand_normalize_domain(x) IS NOT NULL
  ON CONFLICT (workspace_id, alias, alias_type) DO NOTHING;

  RETURN v_id;
END $$;


ALTER FUNCTION "public"."upsert_workspace_merchant"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."vendor_spend_since"("p_provider" "text", "p_since" timestamp with time zone) RETURNS numeric
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce(sum(cost_usd), 0)::numeric
  from usage_events
  where provider = p_provider and created_at >= p_since;
$$;


ALTER FUNCTION "public"."vendor_spend_since"("p_provider" "text", "p_since" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."workspace_brand_aliases_relabel_branding"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_workspace uuid;
begin
  if tg_op = 'DELETE' then
    for v_workspace in
      select distinct r.workspace_id
        from changed_old r
        join workspace_brands b on b.id = r.brand_id and b.kind = 'own'
    loop
      perform relabel_prompt_branding(v_workspace);
    end loop;
  else
    for v_workspace in
      select distinct r.workspace_id
        from changed_new r
        join workspace_brands b on b.id = r.brand_id and b.kind = 'own'
    loop
      perform relabel_prompt_branding(v_workspace);
    end loop;
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."workspace_brand_aliases_relabel_branding"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."workspace_brands_relabel_branding"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.kind = 'own')
     OR (TG_OP = 'UPDATE' AND (NEW.kind = 'own' OR OLD.kind = 'own')
         AND (NEW.canonical_name IS DISTINCT FROM OLD.canonical_name
              OR NEW.kind IS DISTINCT FROM OLD.kind
              OR NEW.is_active IS DISTINCT FROM OLD.is_active)) THEN
    PERFORM relabel_prompt_branding(NEW.workspace_id);
  ELSIF TG_OP = 'DELETE' AND OLD.kind = 'own' THEN
    PERFORM relabel_prompt_branding(OLD.workspace_id);
  END IF;
  RETURN NULL;
END;
$$;


ALTER FUNCTION "public"."workspace_brands_relabel_branding"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."workspaces_lock_organization"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  -- current_user is the caller's role here (this function is not SECURITY DEFINER).
  if new.organization_id is distinct from old.organization_id
     and current_user in ('authenticated', 'anon') then
    raise exception 'A workspace cannot be moved to another organization'
      using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."workspaces_lock_organization"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."admin_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "actor_user_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "target_user_id" "uuid",
    "reason" "text" NOT NULL,
    "ip" "text",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "admin_audit_log_reason_check" CHECK (("length"("btrim"("reason")) > 0))
);


ALTER TABLE "public"."admin_audit_log" OWNER TO "postgres";


COMMENT ON TABLE "public"."admin_audit_log" IS 'Append-only audit of app-owner actions on other accounts (impersonation). Service role inserts only. Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."agent_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "thread_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "role" "text" NOT NULL,
    "content" "text" DEFAULT ''::"text" NOT NULL,
    "parts" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "seq" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_messages_role_check" CHECK (("role" = ANY (ARRAY['user'::"text", 'assistant'::"text", 'tool'::"text", 'system'::"text"])))
);


ALTER TABLE "public"."agent_messages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_results" (
    "id" "text" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "organization_id" "uuid",
    "principal" "text" NOT NULL,
    "source" "text" NOT NULL,
    "source_args" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "parent_ids" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "columns" "jsonb" NOT NULL,
    "row_count" bigint NOT NULL,
    "bytes" bigint NOT NULL,
    "storage_key" "text" NOT NULL,
    "summary" "jsonb",
    "notes" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    CONSTRAINT "agent_results_id_check" CHECK (("id" ~ '^r_[a-z2-7]{16}$'::"text"))
);


ALTER TABLE "public"."agent_results" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_run_sources" (
    "run_id" "uuid" NOT NULL,
    "url" "text" NOT NULL,
    "host" "text" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "tool" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."agent_run_sources" OWNER TO "postgres";


COMMENT ON TABLE "public"."agent_run_sources" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."agent_threads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "agent_id" "uuid",
    "source" "text" DEFAULT 'chat'::"text" NOT NULL,
    "task_id" "uuid",
    "trigger_id" "uuid",
    "title" "text" DEFAULT 'New chat'::"text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "state" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "result" "jsonb",
    "error" "jsonb",
    "tokens_used" integer DEFAULT 0 NOT NULL,
    "created_by" "uuid",
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_activity_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "record_id" "uuid",
    "record_property_key" "text",
    "streaming_message_id" "uuid",
    "streaming_started_at" timestamp with time zone,
    "stop_requested_at" timestamp with time zone,
    "external_thread_id" "text",
    "parent_thread_id" "uuid",
    "workflow_run_id" "text",
    CONSTRAINT "agent_threads_source_check" CHECK (("source" = ANY (ARRAY['chat'::"text", 'task'::"text", 'schedule'::"text", 'webhook'::"text", 'api'::"text", 'slack'::"text"]))),
    CONSTRAINT "agent_threads_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'queued'::"text", 'starting'::"text", 'running'::"text", 'review'::"text", 'done'::"text", 'failed'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."agent_threads" OWNER TO "postgres";


COMMENT ON COLUMN "public"."agent_threads"."record_id" IS 'The record this run belongs to.';



COMMENT ON COLUMN "public"."agent_threads"."record_property_key" IS 'Which agent property on that record started the run, so completion writes back into the right cell.';



COMMENT ON COLUMN "public"."agent_threads"."streaming_message_id" IS 'The assistant message a chat turn is currently streaming into. Null when no turn is in flight.';



COMMENT ON COLUMN "public"."agent_threads"."streaming_started_at" IS 'When that turn started. Used to expire the marker if a function dies without clearing it.';



CREATE TABLE IF NOT EXISTS "public"."agent_tool_calls" (
    "idempotency_key" "text" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "run_id" "uuid",
    "tool" "text" NOT NULL,
    "state" "text" DEFAULT 'running'::"text" NOT NULL,
    "result" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "agent_tool_calls_state_check" CHECK (("state" = ANY (ARRAY['running'::"text", 'done'::"text"])))
);


ALTER TABLE "public"."agent_tool_calls" OWNER TO "postgres";


COMMENT ON TABLE "public"."agent_tool_calls" IS 'Idempotency ledger for agent ACT tools. Keyed by run+turn+tool+input hash so an Inngest step retry replays the stored result instead of repeating the side effect. Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."agent_triggers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "type" "text" DEFAULT 'schedule'::"text" NOT NULL,
    "instruction" "text" DEFAULT ''::"text",
    "config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "last_run_at" timestamp with time zone,
    "next_run_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "grid_column_id" "uuid",
    CONSTRAINT "agent_triggers_type_check" CHECK (("type" = ANY (ARRAY['schedule'::"text", 'webhook'::"text"])))
);


ALTER TABLE "public"."agent_triggers" OWNER TO "postgres";


COMMENT ON COLUMN "public"."agent_triggers"."grid_column_id" IS 'When set, this trigger runs an agent COLUMN across rows rather than the agent on its own.';



CREATE TABLE IF NOT EXISTS "public"."agents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid",
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "icon" "text",
    "is_prebuilt" boolean DEFAULT false NOT NULL,
    "instructions" "text" DEFAULT ''::"text" NOT NULL,
    "model" "text" DEFAULT 'anthropic/claude-sonnet-5'::"text" NOT NULL,
    "allowed_skills" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "default_autonomy" "text" DEFAULT 'approve'::"text" NOT NULL,
    "allow_self_updates" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "domain" "text" DEFAULT 'content'::"text" NOT NULL,
    "input_schema" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "title_template" "text",
    "icon_theme" "text",
    "output_schema" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "access" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    CONSTRAINT "agents_default_autonomy_check" CHECK (("default_autonomy" = ANY (ARRAY['approve'::"text", 'auto'::"text"]))),
    CONSTRAINT "agents_domain_check" CHECK (("domain" = ANY (ARRAY['content'::"text", 'links'::"text", 'offsite'::"text", 'site_health'::"text"])))
);


ALTER TABLE "public"."agents" OWNER TO "postgres";


COMMENT ON COLUMN "public"."agents"."output_schema" IS 'What this agent leaves behind: [{key, label}]. `key` matches a key in outcome.output, which an agent column maps onto one of its columns via config.outputs.';



CREATE TABLE IF NOT EXISTS "public"."ai_competitors" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "name" "text",
    "domain" "text" NOT NULL,
    "website" "text",
    "is_active" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "aliases" "text"[] DEFAULT '{}'::"text"[],
    "alias_domains" "text"[] DEFAULT '{}'::"text"[]
);


ALTER TABLE "public"."ai_competitors" OWNER TO "postgres";


COMMENT ON TABLE "public"."ai_competitors" IS 'Workspace-level competitor brands to track across AI responses';



CREATE TABLE IF NOT EXISTS "public"."ai_platform_grants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "platform" "text" NOT NULL,
    "source" "text" DEFAULT 'purchase'::"text" NOT NULL,
    "granted_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ai_platform_grants_platform_check" CHECK (("platform" = ANY (ARRAY['chatgpt'::"text", 'google-ai-overview'::"text", 'perplexity'::"text", 'gemini'::"text", 'google-ai-mode'::"text", 'claude'::"text"]))),
    CONSTRAINT "ai_platform_grants_source_check" CHECK (("source" = ANY (ARRAY['purchase'::"text", 'grandfathered'::"text", 'manual'::"text"])))
);


ALTER TABLE "public"."ai_platform_grants" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ai_prompt_execution_dlq" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "prompt_id" "uuid" NOT NULL,
    "topic_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "model" "text" NOT NULL,
    "prompt_text" "text" NOT NULL,
    "country" "text" DEFAULT 'US'::"text" NOT NULL,
    "failure_reason" "text",
    "failure_category" "text",
    "error_message" "text",
    "stack_trace" "text",
    "retry_attempts" integer DEFAULT 0,
    "last_retry_at" timestamp with time zone,
    "inngest_event_id" "text",
    "inngest_run_id" "text",
    "original_event_data" "jsonb",
    "status" "text" DEFAULT 'pending'::"text",
    "assigned_to" "text",
    "resolution_notes" "text",
    "resolved_at" timestamp with time zone,
    "added_to_dlq_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "ai_dlq_category_check" CHECK (("failure_category" = ANY (ARRAY['network'::"text", 'validation'::"text", 'rate_limit'::"text", 'timeout'::"text", 'unknown'::"text", NULL::"text"]))),
    CONSTRAINT "ai_dlq_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'investigating'::"text", 'resolved'::"text", 'abandoned'::"text"])))
);


ALTER TABLE "public"."ai_prompt_execution_dlq" OWNER TO "postgres";


COMMENT ON TABLE "public"."ai_prompt_execution_dlq" IS 'Dead Letter Queue for failed executions that need manual review';



CREATE TABLE IF NOT EXISTS "public"."ai_prompt_executions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "topic_id" "uuid" NOT NULL,
    "prompt_id" "uuid" NOT NULL,
    "model" "text" NOT NULL,
    "prompt_text" "text" NOT NULL,
    "execution_duration_ms" integer,
    "cost_usd" numeric(10,6) DEFAULT 0,
    "error_message" "text",
    "status" "text" DEFAULT 'completed'::"text",
    "executed_at" timestamp with time zone DEFAULT "now"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "total_brands_detected" integer DEFAULT 0,
    "cost_credits" integer DEFAULT 0,
    "web_search_triggered" boolean DEFAULT false,
    "has_shopping_results" boolean DEFAULT false,
    "has_map_results" boolean DEFAULT false,
    "country" "text" DEFAULT 'US'::"text" NOT NULL,
    "retry_attempt" integer DEFAULT 0,
    "inngest_event_id" "text",
    "inngest_run_id" "text",
    "recovery_attempted" boolean DEFAULT false,
    "failure_category" "text",
    "total_brand_mentions" integer DEFAULT 0,
    "response_preview" "text",
    CONSTRAINT "ai_prompt_executions_model_check" CHECK (("model" = ANY (ARRAY['chatgpt'::"text", 'gemini'::"text", 'perplexity'::"text", 'google-ai-overview'::"text", 'google-ai-mode'::"text", 'claude'::"text"]))),
    CONSTRAINT "ai_prompt_executions_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'completed'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."ai_prompt_executions" OWNER TO "postgres";


COMMENT ON TABLE "public"."ai_prompt_executions" IS 'Stores prompt execution results. Brand-specific metrics (sentiment, rank, mentions) are stored in ai_detected_brands table. Do not add brand-specific columns here.';



COMMENT ON COLUMN "public"."ai_prompt_executions"."web_search_triggered" IS 'Whether web search was triggered by the AI model';



COMMENT ON COLUMN "public"."ai_prompt_executions"."has_shopping_results" IS 'Whether the AI response included shopping results';



COMMENT ON COLUMN "public"."ai_prompt_executions"."has_map_results" IS 'Whether the AI response included map results';



COMMENT ON COLUMN "public"."ai_prompt_executions"."country" IS 'Country/region where this prompt was executed (ISO 3166-1 alpha-2 code, e.g., US, GB, CA)';



COMMENT ON COLUMN "public"."ai_prompt_executions"."failure_category" IS 'Error category: network, validation, rate_limit, timeout, unknown';



COMMENT ON COLUMN "public"."ai_prompt_executions"."total_brand_mentions" IS 'Total number of brand mentions across all brands in this execution response. Used for Share of Voice calculation.';



CREATE TABLE IF NOT EXISTS "public"."ai_shopping_results" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "execution_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "topic_id" "uuid",
    "prompt_id" "uuid",
    "product_id" "uuid",
    "brand_id" "uuid",
    "product_title" "text" NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "price" numeric,
    "price_min" numeric,
    "price_max" numeric,
    "price_string" "text",
    "currency" "text",
    "rating" numeric,
    "reviews" integer,
    "tag" "text",
    "image_url" "text",
    "link" "text",
    "purchasing_options" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "all_images" "jsonb",
    "product_url" "text"
);


ALTER TABLE "public"."ai_shopping_results" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ai_topics" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "enabled" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."ai_topics" OWNER TO "postgres";


COMMENT ON TABLE "public"."ai_topics" IS 'Topics for organizing AI visibility prompts by market or category';



CREATE TABLE IF NOT EXISTS "public"."api_audit_log" (
    "id" bigint NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "workspace_id" "uuid",
    "api_key_id" "uuid",
    "surface" "text" DEFAULT 'rest'::"text" NOT NULL,
    "method" "text",
    "route" "text" NOT NULL,
    "status" integer,
    "ip" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "user_id" "uuid",
    "detail" "jsonb"
);


ALTER TABLE "public"."api_audit_log" OWNER TO "postgres";


ALTER TABLE "public"."api_audit_log" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."api_audit_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."api_keys" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "key_prefix" "text" NOT NULL,
    "key_hash" "text" NOT NULL,
    "scopes" "text"[] DEFAULT '{analytics:read}'::"text"[] NOT NULL,
    "last_used_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "workspace_ids" "uuid"[]
);


ALTER TABLE "public"."api_keys" OWNER TO "postgres";


COMMENT ON COLUMN "public"."api_keys"."workspace_ids" IS 'Workspaces this key may target; null/empty = all workspaces in the org.';



CREATE TABLE IF NOT EXISTS "public"."api_usage_daily" (
    "id" bigint NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "workspace_id" "uuid",
    "api_key_id" "uuid",
    "day" "date" NOT NULL,
    "route" "text" NOT NULL,
    "surface" "text" DEFAULT 'rest'::"text" NOT NULL,
    "request_count" bigint DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."api_usage_daily" OWNER TO "postgres";


ALTER TABLE "public"."api_usage_daily" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."api_usage_daily_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."backlink_scan_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "status" "text" DEFAULT 'ok'::"text" NOT NULL,
    "found" integer DEFAULT 0 NOT NULL,
    "created" integer DEFAULT 0 NOT NULL,
    "cost_usd" numeric(10,4) DEFAULT 0 NOT NULL,
    "detail" "text",
    "ran_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."backlink_scan_runs" OWNER TO "postgres";


COMMENT ON TABLE "public"."backlink_scan_runs" IS 'When each discovery source last ran per workspace, and what it spent. Guards the weekly cadence on paid sources and makes per-workspace API cost answerable.';



CREATE TABLE IF NOT EXISTS "public"."backlink_settings" (
    "workspace_id" "uuid" NOT NULL,
    "discovery_enabled" boolean DEFAULT true NOT NULL,
    "dr_min" integer DEFAULT 0 NOT NULL,
    "dr_max" integer DEFAULT 100 NOT NULL,
    "excluded_domains" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "contact_lookup" "text" DEFAULT 'manual'::"text" NOT NULL,
    "outreach_mode" "text" DEFAULT 'manual'::"text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid"
);


ALTER TABLE "public"."backlink_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."billing_addon_products" (
    "polar_product_id" "text" NOT NULL,
    "addon" "text" NOT NULL,
    "units_per_quantity" integer NOT NULL,
    "is_recurring" boolean NOT NULL,
    "price_cents" integer NOT NULL,
    "label" "text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "billing_addon_products_addon_check" CHECK (("addon" = ANY (ARRAY['websites'::"text", 'prompts'::"text", 'credits'::"text"]))),
    CONSTRAINT "billing_addon_products_price_cents_check" CHECK (("price_cents" >= 0)),
    CONSTRAINT "billing_addon_products_units_per_quantity_check" CHECK (("units_per_quantity" > 0))
);


ALTER TABLE "public"."billing_addon_products" OWNER TO "postgres";


COMMENT ON TABLE "public"."billing_addon_products" IS 'Polar products sold as add-ons. addon=websites|prompts are recurring and quantity-based; credits are one-time packs.';



CREATE TABLE IF NOT EXISTS "public"."bing_crawl_daily" (
    "workspace_id" "uuid" NOT NULL,
    "site_url" "text" NOT NULL,
    "date" "date" NOT NULL,
    "in_index" integer,
    "crawled_pages" integer,
    "code_2xx" integer,
    "code_301" integer,
    "code_302" integer,
    "code_4xx" integer,
    "code_5xx" integer,
    "blocked_robots" integer,
    "crawl_errors" integer,
    "dns_failures" integer,
    "connection_timeout" integer,
    "contains_malware" integer,
    "in_links" integer,
    "all_other_codes" integer,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."bing_crawl_daily" OWNER TO "postgres";


COMMENT ON TABLE "public"."bing_crawl_daily" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."bing_pages" (
    "workspace_id" "uuid" NOT NULL,
    "site_url" "text" NOT NULL,
    "page_url" "text" NOT NULL,
    "is_page" boolean,
    "http_status" integer,
    "last_crawled_at" timestamp with time zone,
    "discovery_date" timestamp with time zone,
    "document_size" integer,
    "anchor_count" integer,
    "total_child_url_count" integer,
    "last_inspected_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."bing_pages" OWNER TO "postgres";


COMMENT ON TABLE "public"."bing_pages" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."bing_site_configs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_url" "text" NOT NULL,
    "connection_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."bing_site_configs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bing_sync_status" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_url" "text" NOT NULL,
    "last_synced_at" timestamp with time zone,
    "last_range_end" "date",
    "status" "text",
    "error" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."bing_sync_status" OWNER TO "postgres";


COMMENT ON TABLE "public"."bing_sync_status" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."brain_file_chunks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "file_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "chunk_index" integer NOT NULL,
    "content" "text" NOT NULL,
    "heading" "text",
    "embedding" "extensions"."vector"(1536),
    "fts" "tsvector" GENERATED ALWAYS AS ("to_tsvector"('"simple"'::"regconfig", ((COALESCE("heading", ''::"text") || ' '::"text") || "content"))) STORED
);


ALTER TABLE "public"."brain_file_chunks" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."brain_files" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "type" "text" NOT NULL,
    "url" "text",
    "storage_path" "text",
    "content" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "error" "text",
    "chunk_count" integer DEFAULT 0 NOT NULL,
    "facts_drafted" integer DEFAULT 0 NOT NULL,
    "file_size" bigint,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "processed_at" timestamp with time zone,
    CONSTRAINT "brain_files_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'processing'::"text", 'completed'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."brain_files" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."brain_groups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "section" "text" NOT NULL,
    "name" "text" NOT NULL,
    "sort" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "brain_groups_name_check" CHECK ((("length"("btrim"("name")) >= 1) AND ("length"("btrim"("name")) <= 80))),
    CONSTRAINT "brain_groups_section_check" CHECK (("section" = ANY (ARRAY['company'::"text", 'products'::"text", 'audience'::"text", 'strategy'::"text", 'voice'::"text"])))
);


ALTER TABLE "public"."brain_groups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."brain_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "scope" "text" DEFAULT 'workspace'::"text" NOT NULL,
    "user_id" "uuid",
    "section" "text",
    "group_id" "uuid",
    "kind" "text" DEFAULT 'fact'::"text" NOT NULL,
    "content" "text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "fact_check" boolean DEFAULT true NOT NULL,
    "source" "text" NOT NULL,
    "source_ref" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "conflicts_with" "uuid",
    "superseded_by" "uuid",
    "sort" integer DEFAULT 0 NOT NULL,
    "steers" "text"[],
    "review_at" "date",
    "embedding" "extensions"."vector"(1536),
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "fts" "tsvector" GENERATED ALWAYS AS ("to_tsvector"('"simple"'::"regconfig", "content")) STORED,
    CONSTRAINT "brain_items_content_check" CHECK ((("length"("btrim"("content")) >= 3) AND ("length"("btrim"("content")) <= 1000))),
    CONSTRAINT "brain_items_kind_check" CHECK (("kind" = ANY (ARRAY['fact'::"text", 'guideline'::"text"]))),
    CONSTRAINT "brain_items_personal_owner" CHECK ((("scope" = 'personal'::"text") = ("user_id" IS NOT NULL))),
    CONSTRAINT "brain_items_scope_check" CHECK (("scope" = ANY (ARRAY['workspace'::"text", 'personal'::"text"]))),
    CONSTRAINT "brain_items_section" CHECK ((("scope" = 'personal'::"text") OR ("section" IS NOT NULL))),
    CONSTRAINT "brain_items_section_check" CHECK (("section" = ANY (ARRAY['company'::"text", 'products'::"text", 'audience'::"text", 'strategy'::"text", 'voice'::"text"]))),
    CONSTRAINT "brain_items_source_check" CHECK (("source" = ANY (ARRAY['website'::"text", 'file'::"text", 'conversation'::"text", 'onboarding'::"text", 'you'::"text", 'profile'::"text"]))),
    CONSTRAINT "brain_items_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'review'::"text", 'off'::"text"])))
);


ALTER TABLE "public"."brain_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."brain_website_pages" (
    "workspace_id" "uuid" NOT NULL,
    "url" "text" NOT NULL,
    "title" "text",
    "pinned" boolean DEFAULT false NOT NULL,
    "content_hash" "text",
    "facts_drafted" integer DEFAULT 0 NOT NULL,
    "read_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."brain_website_pages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."brand_profiles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "brand_name" "text",
    "brand_url" "text",
    "primary_market" "text",
    "primary_language" "text" DEFAULT 'en'::"text",
    "about_the_brand" "text",
    "brand_colors" "jsonb",
    "writing_style" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "aliases" "text"[] DEFAULT '{}'::"text"[],
    "alias_domains" "text"[] DEFAULT '{}'::"text"[],
    "cover_image_refs" "jsonb",
    "image_style_guide" "text",
    "business_profile" "jsonb",
    "business_profile_updated_at" timestamp with time zone,
    "logo_url" "text",
    "icon_url" "text",
    "brand_fonts" "jsonb"
);


ALTER TABLE "public"."brand_profiles" OWNER TO "postgres";


COMMENT ON COLUMN "public"."brand_profiles"."cover_image_refs" IS 'Reference cover images for style-matched generation: [{ url, note, added_at }]. URLs point at the attachments bucket; the bytes are never stored here.';



COMMENT ON COLUMN "public"."brand_profiles"."image_style_guide" IS 'Style descriptor distilled from cover_image_refs by a vision pass. Injected into every cover-image prompt so styling survives a model switch and stays user-editable.';



CREATE TABLE IF NOT EXISTS "public"."canvas_versions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "canvas_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "version" integer NOT NULL,
    "html" "text" NOT NULL,
    "note" "text",
    "author" "text" DEFAULT 'agent'::"text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "canvas_versions_author_check" CHECK (("author" = ANY (ARRAY['agent'::"text", 'person'::"text"])))
);


ALTER TABLE "public"."canvas_versions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."canvases" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "title" "text" DEFAULT ''::"text" NOT NULL,
    "format" "text" DEFAULT 'html'::"text" NOT NULL,
    "html" "text" DEFAULT ''::"text" NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "source_url" "text",
    "thread_id" "uuid",
    "agent_id" "uuid",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "canvases_format_check" CHECK (("format" = 'html'::"text"))
);


ALTER TABLE "public"."canvases" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."chat_state_cache" (
    "key_prefix" "text" NOT NULL,
    "cache_key" "text" NOT NULL,
    "value" "text" NOT NULL,
    "expires_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."chat_state_cache" OWNER TO "postgres";


COMMENT ON TABLE "public"."chat_state_cache" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."chat_state_lists" (
    "key_prefix" "text" NOT NULL,
    "list_key" "text" NOT NULL,
    "seq" bigint NOT NULL,
    "value" "text" NOT NULL,
    "expires_at" timestamp with time zone
);


ALTER TABLE "public"."chat_state_lists" OWNER TO "postgres";


COMMENT ON TABLE "public"."chat_state_lists" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE SEQUENCE IF NOT EXISTS "public"."chat_state_lists_seq_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."chat_state_lists_seq_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."chat_state_lists_seq_seq" OWNED BY "public"."chat_state_lists"."seq";



CREATE TABLE IF NOT EXISTS "public"."chat_state_locks" (
    "key_prefix" "text" NOT NULL,
    "thread_id" "text" NOT NULL,
    "token" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."chat_state_locks" OWNER TO "postgres";


COMMENT ON TABLE "public"."chat_state_locks" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."chat_state_queues" (
    "key_prefix" "text" NOT NULL,
    "thread_id" "text" NOT NULL,
    "seq" bigint NOT NULL,
    "value" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."chat_state_queues" OWNER TO "postgres";


COMMENT ON TABLE "public"."chat_state_queues" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE SEQUENCE IF NOT EXISTS "public"."chat_state_queues_seq_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."chat_state_queues_seq_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."chat_state_queues_seq_seq" OWNED BY "public"."chat_state_queues"."seq";



CREATE TABLE IF NOT EXISTS "public"."chat_state_subscriptions" (
    "key_prefix" "text" NOT NULL,
    "thread_id" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."chat_state_subscriptions" OWNER TO "postgres";


COMMENT ON TABLE "public"."chat_state_subscriptions" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."citation_page_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "page_id" "uuid" NOT NULL,
    "target_url" "text" NOT NULL,
    "target_domain" "text" NOT NULL,
    "anchor_text" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."citation_page_links" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."citation_pages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "normalized_url" "text" NOT NULL,
    "domain" "text" NOT NULL,
    "url" "text",
    "title" "text",
    "author" "text",
    "published_at" timestamp with time zone,
    "word_count" integer,
    "content_hash" "text",
    "markdown_blob_key" "text",
    "scrape_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "scrape_method" "text",
    "scrape_error" "text",
    "scraped_at" timestamp with time zone,
    "fetch_expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."citation_pages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."cms_mappings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "collection_id" "text" NOT NULL,
    "collection_label" "text",
    "site_id" "text",
    "fields" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "name" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."cms_mappings" OWNER TO "postgres";


COMMENT ON TABLE "public"."cms_mappings" IS 'How a document maps onto one CMS collection. Keyed by (connection, collection) so a CMS with several collections can carry a different shape for each, shared by every agent and by manual publish.';



CREATE TABLE IF NOT EXISTS "public"."cms_publish_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "connection_id" "uuid",
    "platform" "text" NOT NULL,
    "platform_item_id" "text",
    "platform_item_type" "text",
    "title" "text" NOT NULL,
    "url" "text",
    "slug" "text",
    "status" "text" DEFAULT 'published'::"text",
    "action" "text" NOT NULL,
    "content_preview" "text",
    "excerpt" "text",
    "featured_image_url" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "error_message" "text",
    "success" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "published_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "cms_publish_logs_action_check" CHECK (("action" = ANY (ARRAY['create'::"text", 'update'::"text", 'delete'::"text"]))),
    CONSTRAINT "cms_publish_logs_platform_check" CHECK (("platform" = ANY (ARRAY['wordpress'::"text", 'webflow'::"text", 'ghost'::"text", 'framer'::"text", 'other'::"text"]))),
    CONSTRAINT "cms_publish_logs_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'published'::"text", 'pending'::"text", 'private'::"text", 'scheduled'::"text"])))
);


ALTER TABLE "public"."cms_publish_logs" OWNER TO "postgres";


COMMENT ON TABLE "public"."cms_publish_logs" IS 'Logs all CMS publishes/updates across all platforms (WordPress, Webflow, Ghost, etc.)';



COMMENT ON COLUMN "public"."cms_publish_logs"."platform" IS 'CMS platform: wordpress, webflow, ghost, framer, other';



COMMENT ON COLUMN "public"."cms_publish_logs"."platform_item_id" IS 'ID of the item in the platform (WordPress post ID, Webflow item ID, etc.)';



COMMENT ON COLUMN "public"."cms_publish_logs"."metadata" IS 'Platform-specific metadata (categories, tags, author, custom fields, etc.)';



CREATE TABLE IF NOT EXISTS "public"."comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "document_id" "uuid",
    "thread_id" "uuid" NOT NULL,
    "body" "text" NOT NULL,
    "anchor_text" "text",
    "mentions" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "resolved_at" timestamp with time zone,
    "resolved_by" "uuid",
    "author_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "edited_at" timestamp with time zone,
    "anchor_prefix" "text",
    "anchor_suffix" "text",
    "anchor_pos" integer,
    "canvas_id" "uuid",
    "anchor_selector" "text",
    CONSTRAINT "comments_body_check" CHECK (("length"(TRIM(BOTH FROM "body")) > 0)),
    CONSTRAINT "comments_one_target" CHECK (("num_nonnulls"("document_id", "canvas_id") = 1)),
    CONSTRAINT "comments_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'resolved'::"text"]))),
    CONSTRAINT "replies_have_no_anchor" CHECK ((("thread_id" = "id") OR (("anchor_text" IS NULL) AND ("anchor_prefix" IS NULL) AND ("anchor_suffix" IS NULL) AND ("anchor_pos" IS NULL))))
);


ALTER TABLE "public"."comments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid",
    "provider" "text" NOT NULL,
    "name" "text" NOT NULL,
    "config" "jsonb" DEFAULT '{}'::"jsonb",
    "is_active" boolean DEFAULT true,
    "oauth_data" "jsonb" DEFAULT '{}'::"jsonb",
    "last_used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "integration_type" "text" DEFAULT 'oauth'::"text" NOT NULL,
    "provider_category" "text",
    "description" "text",
    "features" "jsonb" DEFAULT '[]'::"jsonb",
    "is_default" boolean DEFAULT false,
    "usage_count" integer DEFAULT 0,
    "secret_id" "uuid",
    "owner_user_id" "uuid",
    "owner_key" "uuid" GENERATED ALWAYS AS (COALESCE("owner_user_id", '00000000-0000-0000-0000-000000000000'::"uuid")) STORED,
    "connected_by" "uuid",
    "transport" "text" DEFAULT 'native'::"text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "status_detail" "text",
    "status_changed_at" timestamp with time zone,
    "token_expires_at" timestamp with time zone,
    "account_label" "text",
    "tools_snapshot" "jsonb",
    "tools_synced_at" timestamp with time zone,
    "tool_permissions" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    CONSTRAINT "connections_integration_type_check" CHECK (("integration_type" = ANY (ARRAY['oauth'::"text", 'api_key'::"text", 'service'::"text"]))),
    CONSTRAINT "connections_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'needs_reauth'::"text", 'error'::"text"]))),
    CONSTRAINT "connections_transport_check" CHECK (("transport" = ANY (ARRAY['native'::"text", 'mcp'::"text"])))
);


ALTER TABLE "public"."connections" OWNER TO "postgres";


COMMENT ON TABLE "public"."connections" IS 'Unified table for all integrations - API keys, OAuth, and service integrations';



COMMENT ON COLUMN "public"."connections"."integration_type" IS 'Type of integration: oauth, api_key, or service (for default service keys)';



COMMENT ON COLUMN "public"."connections"."provider_category" IS 'Category of the provider: ai, data, cms, productivity, other';



COMMENT ON COLUMN "public"."connections"."is_default" IS 'Whether this is the default integration for the provider in this workspace';



CREATE TABLE IF NOT EXISTS "public"."content_briefs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "keyword" "text" NOT NULL,
    "normalized_keyword" "text" NOT NULL,
    "language" "text" DEFAULT 'en'::"text" NOT NULL,
    "country" "text" DEFAULT 'us'::"text" NOT NULL,
    "status" "text" DEFAULT 'ready'::"text" NOT NULL,
    "competitors" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "word_count_min" integer,
    "word_count_target" integer,
    "word_count_max" integer,
    "headings_target" integer,
    "images_target" integer,
    "terms" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "questions" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "outline" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "facts" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '21 days'::interval) NOT NULL,
    CONSTRAINT "content_briefs_status_check" CHECK (("status" = ANY (ARRAY['building'::"text", 'ready'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."content_briefs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."content_idea_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "trigger" "text" NOT NULL,
    "requested" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "auto_add" boolean DEFAULT false NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "stages" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "stats" "jsonb",
    "error" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    CONSTRAINT "content_idea_runs_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'running'::"text", 'ready'::"text", 'added'::"text", 'failed'::"text"]))),
    CONSTRAINT "content_idea_runs_trigger_check" CHECK (("trigger" = ANY (ARRAY['schedule'::"text", 'manual'::"text", 'api'::"text", 'onboarding'::"text"])))
);


ALTER TABLE "public"."content_idea_runs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."content_ideas" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "run_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "keyword" "text",
    "keyword_norm" "text",
    "target_url" "text",
    "title" "text",
    "decision" "text" NOT NULL,
    "reason" "text",
    "score" numeric,
    "score_parts" "jsonb",
    "sources" "jsonb",
    "facts" "jsonb",
    "record_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "payload" "jsonb",
    "rank" integer,
    CONSTRAINT "content_ideas_decision_check" CHECK (("decision" = ANY (ARRAY['proposed'::"text", 'added'::"text", 'dismissed'::"text", 'over_cap'::"text", 'dropped_planned'::"text", 'dropped_covered'::"text", 'dropped_rejected'::"text", 'hold'::"text", 'routed_refresh'::"text", 'dropped_fit'::"text", 'dropped_demand'::"text", 'dropped_quality'::"text", 'dropped_winnability'::"text", 'rejected_by_user'::"text", 'expired'::"text"]))),
    CONSTRAINT "content_ideas_kind_check" CHECK (("kind" = ANY (ARRAY['write'::"text", 'refresh'::"text"])))
);


ALTER TABLE "public"."content_ideas" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."content_pages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "normalized_url" "text" NOT NULL,
    "url" "text" NOT NULL,
    "title" "text",
    "description" "text",
    "depth" "text" DEFAULT 'listed'::"text" NOT NULL,
    "embedding" "extensions"."vector"(1536),
    "embedding_depth" "text",
    "embedded_at" timestamp with time zone,
    "word_count" integer,
    "content_hash" "text",
    "published_at" timestamp with time zone,
    "last_modified" timestamp with time zone,
    "first_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_crawled_at" timestamp with time zone,
    "sources" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "harvest_attempts" integer DEFAULT 0 NOT NULL,
    "harvest_after" timestamp with time zone,
    CONSTRAINT "content_pages_depth_check" CHECK (("depth" = ANY (ARRAY['listed'::"text", 'titled'::"text", 'crawled'::"text"])))
);


ALTER TABLE "public"."content_pages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."credit_grants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "credits" numeric NOT NULL,
    "credits_used" numeric DEFAULT 0 NOT NULL,
    "granted_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "source_ref" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "credit_grants_credits_check" CHECK (("credits" > (0)::numeric)),
    CONSTRAINT "credit_grants_credits_used_check" CHECK (("credits_used" >= (0)::numeric)),
    CONSTRAINT "credit_grants_kind_check" CHECK (("kind" = ANY (ARRAY['plan'::"text", 'topup'::"text", 'promo'::"text", 'refund'::"text", 'goodwill'::"text"]))),
    CONSTRAINT "credits_used_within_grant" CHECK (("credits_used" <= "credits"))
);


ALTER TABLE "public"."credit_grants" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."credit_holds" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "workspace_id" "uuid",
    "run_id" "uuid" NOT NULL,
    "credits" numeric NOT NULL,
    "state" "text" DEFAULT 'open'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    CONSTRAINT "credit_holds_credits_check" CHECK (("credits" > (0)::numeric)),
    CONSTRAINT "credit_holds_state_check" CHECK (("state" = ANY (ARRAY['open'::"text", 'settled'::"text", 'released'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."credit_holds" OWNER TO "postgres";


COMMENT ON COLUMN "public"."credit_holds"."workspace_id" IS 'Attribution only; credits belong to organization_id. No FK on purpose, same as credit_ledger.workspace_id.';



CREATE TABLE IF NOT EXISTS "public"."organizations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "description" "text",
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "company_size" "text",
    "created_by" "uuid",
    "user_full_name" "text",
    "company_name" "text",
    "company_url" "text",
    "user_role" "text",
    "ai_onboarding_complete" boolean DEFAULT false,
    "sitemap_url" "text",
    "onboarding_current_step" integer DEFAULT 0,
    "onboarding_state" "jsonb" DEFAULT '{}'::"jsonb",
    "onboarding_updated_at" timestamp with time zone DEFAULT "now"(),
    "white_label_logo_url" "text",
    "white_label_organization_name" "text",
    "custom_domain" "text",
    "agency_name" "text",
    "agency_website" "text",
    "user_type" "text",
    "discovery_source" "text",
    "discovery_platform" "text",
    "discovery_detail" "text",
    CONSTRAINT "organizations_company_size_check" CHECK ((("company_size" IS NULL) OR ("company_size" = ANY (ARRAY['just-me'::"text", '1-10'::"text", '11-50'::"text", '51-200'::"text", '201-1000'::"text", '1000+'::"text"])))),
    CONSTRAINT "organizations_discovery_platform_check" CHECK ((("discovery_platform" IS NULL) OR ("discovery_platform" = ANY (ARRAY['chatgpt'::"text", 'claude'::"text", 'perplexity'::"text", 'gemini'::"text", 'copilot'::"text", 'grok'::"text", 'other'::"text"])))),
    CONSTRAINT "organizations_discovery_source_check" CHECK ((("discovery_source" IS NULL) OR ("discovery_source" = ANY (ARRAY['google_search'::"text", 'ai_chat'::"text", 'linkedin'::"text", 'reddit'::"text", 'youtube'::"text", 'referral'::"text", 'email'::"text", 'other'::"text"])))),
    CONSTRAINT "organizations_user_type_check" CHECK (("user_type" = ANY (ARRAY['brand'::"text", 'agency'::"text"])))
);


ALTER TABLE "public"."organizations" OWNER TO "postgres";


COMMENT ON COLUMN "public"."organizations"."sitemap_url" IS 'Primary sitemap URL for the organization (captured during onboarding)';



COMMENT ON COLUMN "public"."organizations"."onboarding_current_step" IS 'Current step in onboarding flow (1-7). Step mapping: 1=Brand, 2=How You Found Us, 3=Topics & Prompts, 4=Competitors, 5=Brand Kit, 6=Google Search Console, 7=Subscription';



COMMENT ON COLUMN "public"."organizations"."onboarding_state" IS 'JSON state of onboarding form data (company info, personal info, selected topics/prompts/competitors, brand kit)';



COMMENT ON COLUMN "public"."organizations"."onboarding_updated_at" IS 'Last time onboarding state was updated';



COMMENT ON COLUMN "public"."organizations"."agency_name" IS 'Agency name (for agency users). Stored at organization level.';



COMMENT ON COLUMN "public"."organizations"."agency_website" IS 'Agency website (for agency users). Stored at organization level.';



COMMENT ON COLUMN "public"."organizations"."user_type" IS 'User type: brand or agency. Determines if this organization is a brand or an agency managing client brands.';



COMMENT ON COLUMN "public"."organizations"."discovery_source" IS 'Acquisition channel picked in onboarding step 3. One of google_search|ai_chat|linkedin|reddit|youtube|referral|email|other.';



COMMENT ON COLUMN "public"."organizations"."discovery_platform" IS 'Which AI assistant, when discovery_source = ''ai_chat''. Null otherwise.';



COMMENT ON COLUMN "public"."organizations"."discovery_detail" IS 'Optional free-text answer to the channel-specific follow-up (search query, subreddit, referrer name, ...).';



CREATE OR REPLACE VIEW "public"."credit_balance" WITH ("security_invoker"='true') AS
 SELECT "o"."id" AS "organization_id",
    "o"."name" AS "organization",
    COALESCE("g"."granted", (0)::numeric) AS "granted",
    COALESCE("g"."used", (0)::numeric) AS "used",
    COALESCE("h"."held", (0)::numeric) AS "held",
    ((COALESCE("g"."granted", (0)::numeric) - COALESCE("g"."used", (0)::numeric)) - COALESCE("h"."held", (0)::numeric)) AS "available",
    (EXISTS ( SELECT 1
           FROM "public"."credit_grants" "cg"
          WHERE ("cg"."organization_id" = "o"."id"))) AS "has_grants"
   FROM (("public"."organizations" "o"
     LEFT JOIN ( SELECT "credit_grants"."organization_id",
            "sum"("credit_grants"."credits") AS "granted",
            "sum"("credit_grants"."credits_used") AS "used"
           FROM "public"."credit_grants"
          WHERE (("credit_grants"."expires_at" IS NULL) OR ("credit_grants"."expires_at" > "now"()))
          GROUP BY "credit_grants"."organization_id") "g" ON (("g"."organization_id" = "o"."id")))
     LEFT JOIN ( SELECT "credit_holds"."organization_id",
            "sum"("credit_holds"."credits") AS "held"
           FROM "public"."credit_holds"
          WHERE (("credit_holds"."state" = 'open'::"text") AND ("credit_holds"."expires_at" > "now"()))
          GROUP BY "credit_holds"."organization_id") "h" ON (("h"."organization_id" = "o"."id")));


ALTER VIEW "public"."credit_balance" OWNER TO "postgres";


COMMENT ON VIEW "public"."credit_balance" IS 'Org-level credit position, pooled across every workspace. has_grants distinguishes "never provisioned" from "exhausted" — conflating those would lock every org out the moment enforcement ships.';



CREATE TABLE IF NOT EXISTS "public"."credit_ledger" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "workspace_id" "uuid",
    "user_id" "uuid",
    "entry" "text" NOT NULL,
    "credits" numeric NOT NULL,
    "grant_id" "uuid",
    "feature" "text",
    "run_id" "uuid",
    "idempotency_key" "text" NOT NULL,
    "context" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    CONSTRAINT "credit_ledger_entry_check" CHECK (("entry" = ANY (ARRAY['grant'::"text", 'hold'::"text", 'release'::"text", 'debit'::"text", 'refund'::"text"])))
);


ALTER TABLE "public"."credit_ledger" OWNER TO "postgres";


COMMENT ON COLUMN "public"."credit_ledger"."workspace_id" IS 'Attribution only; credits belong to organization_id. No FK on purpose: ledger rows must outlive a deleted workspace and keep its id.';



CREATE TABLE IF NOT EXISTS "public"."dataforseo_cache" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "kind" "text" NOT NULL,
    "cache_key" "text" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "cost_usd" numeric,
    "fetched_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."dataforseo_cache" OWNER TO "postgres";


COMMENT ON TABLE "public"."dataforseo_cache" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "task_id" "uuid",
    "thread_id" "uuid",
    "title" "text" DEFAULT ''::"text" NOT NULL,
    "content_markdown" "text" DEFAULT ''::"text" NOT NULL,
    "content_html" "text",
    "meta_title" "text",
    "meta_description" "text",
    "slug" "text",
    "featured_image_url" "text",
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "word_count" integer DEFAULT 0 NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "brief_id" "uuid",
    "scores" "jsonb",
    "sections" "jsonb",
    "preview" "text" GENERATED ALWAYS AS ("left"("content_markdown", 800)) STORED,
    CONSTRAINT "documents_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'review'::"text", 'approved'::"text", 'published'::"text"])))
);


ALTER TABLE "public"."documents" OWNER TO "postgres";


COMMENT ON COLUMN "public"."documents"."sections" IS 'Named parts the agent produced for structured publishing, e.g. {"faqs":{"type":"qa","value":[...]}}. Optional: content_markdown remains the source of truth, and any part not mapped to a CMS field is folded back into the body at publish time.';



COMMENT ON COLUMN "public"."documents"."preview" IS 'First 800 characters of content_markdown, maintained by Postgres. Read this in list and card queries so the full body is never fetched to render a preview. Truncated mid-markdown by design; the client trims it to the last complete block (src/lib/documents/excerpt.ts).';



CREATE TABLE IF NOT EXISTS "public"."domain_contacts" (
    "domain" "text" NOT NULL,
    "candidates" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'success'::"text" NOT NULL,
    "pages_scraped" integer DEFAULT 0 NOT NULL,
    "scanned_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '90 days'::interval) NOT NULL,
    "provider" "text"
);


ALTER TABLE "public"."domain_contacts" OWNER TO "postgres";


COMMENT ON TABLE "public"."domain_contacts" IS 'Contacts found on a domain''s own public pages. GLOBAL (no workspace_id): the same pages serve every customer, so scraping cost scales with distinct domains rather than customers x prospects. Service role only. Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."edge_rules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_id" "uuid",
    "fix_id" "uuid",
    "host" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "path" "text" NOT NULL,
    "value" "jsonb" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "removed_at" timestamp with time zone,
    CONSTRAINT "edge_rules_kind_check" CHECK (("kind" = ANY (ARRAY['redirect'::"text", 'header'::"text", 'robots_txt'::"text", 'head'::"text", 'https'::"text"])))
);


ALTER TABLE "public"."edge_rules" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."email_preferences" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "user_id" "uuid",
    "workspace_id" "uuid",
    "snapshot_emails_enabled" boolean DEFAULT true,
    "daily_snapshot_enabled" boolean DEFAULT true,
    "monthly_snapshot_enabled" boolean DEFAULT true,
    "unsubscribed_at" timestamp with time zone,
    "unsubscribe_token" "text",
    "unsubscribe_reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."email_preferences" OWNER TO "postgres";


COMMENT ON TABLE "public"."email_preferences" IS 'Email preferences and unsubscribe tracking for snapshot emails';



COMMENT ON COLUMN "public"."email_preferences"."unsubscribed_at" IS 'Timestamp when user unsubscribed (NULL = not unsubscribed)';



COMMENT ON COLUMN "public"."email_preferences"."unsubscribe_token" IS 'Unique token for unsubscribe links (base64url encoded)';



CREATE TABLE IF NOT EXISTS "public"."ga_property_conversion_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "property_id" "text" NOT NULL,
    "connection_id" "uuid",
    "event_name" "text" NOT NULL,
    "event_display_name" "text",
    "is_active" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."ga_property_conversion_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ga_sync_status" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "property_id" "text" NOT NULL,
    "connection_id" "uuid",
    "last_sync_date" "date",
    "last_successful_sync" timestamp with time zone,
    "sync_status" "text" DEFAULT 'pending'::"text",
    "error_message" "text",
    "consecutive_failures" integer DEFAULT 0,
    "auto_sync_enabled" boolean DEFAULT true,
    "sync_frequency" "text" DEFAULT 'daily'::"text",
    "api_calls_used" integer DEFAULT 0,
    "last_sync_duration" interval,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."ga_sync_status" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."grid_columns" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "grid_id" "uuid" NOT NULL,
    "key" "text" NOT NULL,
    "label" "text" NOT NULL,
    "type" "text" NOT NULL,
    "config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "icon" "text",
    "is_system" boolean DEFAULT false NOT NULL,
    "is_primary" boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."grid_columns" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."grid_views" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "grid_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "layout" "text" NOT NULL,
    "filters" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "sorts" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "group_by" "text",
    "date_property" "text",
    "visible" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "grid_views_layout_check" CHECK (("layout" = ANY (ARRAY['table'::"text", 'board'::"text", 'gallery'::"text", 'calendar'::"text"])))
);


ALTER TABLE "public"."grid_views" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."grids" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "key" "text",
    "name" "text" NOT NULL,
    "icon" "text",
    "description" "text",
    "is_system" boolean DEFAULT false NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."grids" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gsc_branded_keywords" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "term" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."gsc_branded_keywords" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gsc_content_groups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "match" "text" DEFAULT 'all'::"text" NOT NULL,
    "rules" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "gsc_content_groups_match_check" CHECK (("match" = ANY (ARRAY['all'::"text", 'any'::"text"])))
);


ALTER TABLE "public"."gsc_content_groups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gsc_indexing_daily" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_url" "text" NOT NULL,
    "date" "date" NOT NULL,
    "coverage_state" "text" NOT NULL,
    "count" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."gsc_indexing_daily" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gsc_pages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid",
    "page_url" "text" NOT NULL,
    "page_title" "text",
    "last_crawled_at" timestamp with time zone,
    "indexing_status" "text",
    "coverage_state" "text",
    "is_mobile_friendly" boolean,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "site_url" "text",
    "verdict" "text",
    "last_inspected_at" timestamp with time zone,
    "google_canonical" "text",
    "user_canonical" "text",
    "robots_state" "text",
    "page_fetch_state" "text",
    "crawled_as" "text",
    "rich_result_types" "text"[],
    "rich_results_verdict" "text",
    "inspection_result_link" "text",
    "sitemaps" "text"[],
    "referring_urls" "text"[]
);


ALTER TABLE "public"."gsc_pages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gsc_site_configs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_url" "text" NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "site_type" "text",
    "permission_level" "text",
    "verified" boolean DEFAULT false,
    "priority_level" "text" DEFAULT 'normal'::"text",
    "custom_sync_schedule" "text",
    "min_impressions_threshold" integer DEFAULT 1,
    "min_clicks_threshold" integer DEFAULT 0,
    "excluded_query_patterns" "text"[],
    "included_page_patterns" "text"[],
    "max_pages_per_sync" integer DEFAULT 1000,
    "max_queries_per_sync" integer DEFAULT 1000,
    "enable_query_level_sync" boolean DEFAULT true,
    "enable_page_level_sync" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "gsc_site_configs_priority_level_check" CHECK (("priority_level" = ANY (ARRAY['high'::"text", 'normal'::"text", 'low'::"text"])))
);


ALTER TABLE "public"."gsc_site_configs" OWNER TO "postgres";


COMMENT ON TABLE "public"."gsc_site_configs" IS 'Site configuration and sync preferences';



CREATE TABLE IF NOT EXISTS "public"."gsc_sync_status" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_url" "text" NOT NULL,
    "connection_id" "uuid",
    "last_sync_date" "date",
    "last_successful_sync" timestamp with time zone,
    "sync_status" "text" DEFAULT 'pending'::"text",
    "error_message" "text",
    "consecutive_failures" integer DEFAULT 0,
    "auto_sync_enabled" boolean DEFAULT true,
    "retention_days" integer DEFAULT 90,
    "sync_frequency" "text" DEFAULT 'daily'::"text",
    "pages_processed" integer DEFAULT 0,
    "queries_processed" integer DEFAULT 0,
    "api_calls_used" integer DEFAULT 0,
    "last_sync_duration" interval,
    "data_completeness_score" double precision DEFAULT 1.0,
    "last_data_quality_check" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "gsc_sync_status_sync_frequency_check" CHECK (("sync_frequency" = ANY (ARRAY['daily'::"text", 'weekly'::"text", 'manual'::"text"]))),
    CONSTRAINT "gsc_sync_status_sync_status_check" CHECK (("sync_status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'completed'::"text", 'failed'::"text", 'paused'::"text"])))
);


ALTER TABLE "public"."gsc_sync_status" OWNER TO "postgres";


COMMENT ON TABLE "public"."gsc_sync_status" IS 'Sync status and health per workspace/site';



CREATE TABLE IF NOT EXISTS "public"."gsc_topic_clusters" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "keywords" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."gsc_topic_clusters" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."install_pings" (
    "install_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "version" "text" NOT NULL,
    "edition" "text" NOT NULL,
    "deploy_path" "text" NOT NULL,
    "workspaces" integer NOT NULL,
    "users" integer NOT NULL,
    "tracked_prompts" integer NOT NULL,
    "first_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "install_pings_deploy_path_check" CHECK (("deploy_path" = ANY (ARRAY['docker'::"text", 'vercel'::"text", 'cloudflare'::"text", 'other'::"text"]))),
    CONSTRAINT "install_pings_edition_check" CHECK (("edition" = ANY (ARRAY['community'::"text", 'enterprise'::"text"]))),
    CONSTRAINT "install_pings_tracked_prompts_check" CHECK (("tracked_prompts" >= 0)),
    CONSTRAINT "install_pings_users_check" CHECK (("users" >= 0)),
    CONSTRAINT "install_pings_workspaces_check" CHECK (("workspaces" >= 0))
);


ALTER TABLE "public"."install_pings" OWNER TO "postgres";


COMMENT ON TABLE "public"."install_pings" IS 'Orchly Cloud only: the latest daily ping from each self-hosted install. Empty on every other install.';



CREATE TABLE IF NOT EXISTS "public"."install_update_contacts" (
    "install_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "company" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."install_update_contacts" OWNER TO "postgres";


COMMENT ON TABLE "public"."install_update_contacts" IS 'Orchly Cloud only: who to email about releases and security fixes, one row per subscribed self-hosted install. Empty on every other install.';



CREATE TABLE IF NOT EXISTS "public"."instance_settings" (
    "id" boolean DEFAULT true NOT NULL,
    "edition" "text" NOT NULL,
    "prompt_limit" integer,
    "website_limit" integer,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "install_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "owner_user_id" "uuid",
    "open_signup" boolean DEFAULT false NOT NULL,
    "updates_email" "text",
    "updates_company" "text",
    CONSTRAINT "instance_settings_edition_check" CHECK (("edition" = ANY (ARRAY['community'::"text", 'cloud'::"text"]))),
    CONSTRAINT "instance_settings_id_check" CHECK ("id"),
    CONSTRAINT "instance_settings_prompt_limit_check" CHECK (("prompt_limit" >= 0)),
    CONSTRAINT "instance_settings_website_limit_check" CHECK (("website_limit" >= 0))
);


ALTER TABLE "public"."instance_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."instance_settings" IS 'One row per self-hosted install: its edition and optional operator caps (NULL = no limit). Orchly Cloud has no row.';



COMMENT ON COLUMN "public"."instance_settings"."install_id" IS 'Random id this install reports in its daily install ping. Identifies nothing but the install.';



COMMENT ON COLUMN "public"."instance_settings"."updates_email" IS 'Where Orchly sends release and security emails for this install, as subscribed by its owner. NULL = not subscribed.';



COMMENT ON COLUMN "public"."instance_settings"."updates_company" IS 'The company name the owner gave with updates_email, if any.';



CREATE TABLE IF NOT EXISTS "public"."lifecycle_email_log" (
    "user_id" "uuid" NOT NULL,
    "email_type" "text" NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."lifecycle_email_log" OWNER TO "postgres";


COMMENT ON TABLE "public"."lifecycle_email_log" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."link_prospects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "url" "text" NOT NULL,
    "normalized_url" "text" NOT NULL,
    "domain" "text" NOT NULL,
    "page_title" "text",
    "page_author" "text",
    "page_type" "text" NOT NULL,
    "evidence" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "source" "text" NOT NULL,
    "dr" integer,
    "dr_source" "text",
    "dr_checked_at" timestamp with time zone,
    "score" integer DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'suggested'::"text" NOT NULL,
    "dismissed_reason" "text",
    "contact" "jsonb",
    "ai_vars" "jsonb",
    "link_live_at" timestamp with time zone,
    "link_anchor" "text",
    "link_checked_at" timestamp with time zone,
    "last_contacted_at" timestamp with time zone,
    "discovered_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "angle" "text",
    "link_checks" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."link_prospects" OWNER TO "postgres";


COMMENT ON COLUMN "public"."link_prospects"."page_type" IS 'What the page is (listicle, alternatives, resource, integrations, contributor, review, guide, article). Deterministic, set at discovery.';



COMMENT ON COLUMN "public"."link_prospects"."link_live_at" IS 'When a link to this workspace first appeared on the target page. The outcome metric for the whole feature.';



COMMENT ON COLUMN "public"."link_prospects"."angle" IS 'What we decided to ask for. Written at send time from the page plus brand knowledge, never at discovery.';



CREATE TABLE IF NOT EXISTS "public"."oauth_clients" (
    "server_id" "text" NOT NULL,
    "issuer" "text" NOT NULL,
    "client_id" "text" NOT NULL,
    "client_secret" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "registered_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."oauth_clients" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."org_addon_subscriptions" (
    "polar_subscription_id" "text" NOT NULL,
    "org_id" "uuid" NOT NULL,
    "addon" "text" NOT NULL,
    "polar_product_id" "text" NOT NULL,
    "polar_customer_id" "text",
    "quantity" integer DEFAULT 0 NOT NULL,
    "status" "text" NOT NULL,
    "current_period_end" timestamp with time zone,
    "cancel_at_period_end" boolean DEFAULT false NOT NULL,
    "ends_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "polar_modified_at" timestamp with time zone,
    CONSTRAINT "org_addon_subscriptions_addon_check" CHECK (("addon" = ANY (ARRAY['websites'::"text", 'prompts'::"text"]))),
    CONSTRAINT "org_addon_subscriptions_quantity_check" CHECK (("quantity" >= 0))
);


ALTER TABLE "public"."org_addon_subscriptions" OWNER TO "postgres";


COMMENT ON TABLE "public"."org_addon_subscriptions" IS 'Mirror of Polar add-on subscriptions. Counts toward limits while status is active, trialing or past_due.';



COMMENT ON COLUMN "public"."org_addon_subscriptions"."polar_modified_at" IS 'modified_at of the Polar event last applied. An older event arriving late is ignored.';



CREATE TABLE IF NOT EXISTS "public"."org_limit_overrides" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "limit_key" "text" NOT NULL,
    "extra" integer NOT NULL,
    "note" "text",
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "org_limit_overrides_limit_key_check" CHECK (("limit_key" = ANY (ARRAY['websites'::"text", 'prompts'::"text"])))
);


ALTER TABLE "public"."org_limit_overrides" OWNER TO "postgres";


COMMENT ON TABLE "public"."org_limit_overrides" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."organization_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid",
    "user_id" "uuid",
    "role" "text" DEFAULT 'member'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "email" "text",
    "status" "text" DEFAULT 'active'::"text",
    "invitation_token" "text",
    "expires_at" timestamp with time zone,
    "invited_by_name" "text",
    "invited_by_user_id" "uuid",
    "invited_at" timestamp with time zone,
    "accepted_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "workspace_ids" "uuid"[] DEFAULT '{}'::"uuid"[],
    "invited_user_name" "text",
    CONSTRAINT "organization_members_role_check" CHECK (("role" = ANY (ARRAY['admin'::"text", 'member'::"text"]))),
    CONSTRAINT "organization_members_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'active'::"text", 'inactive'::"text"])))
);


ALTER TABLE "public"."organization_members" OWNER TO "postgres";


COMMENT ON COLUMN "public"."organization_members"."workspace_ids" IS 'Array of workspace IDs that the user should have access to when they accept the invitation';



COMMENT ON COLUMN "public"."organization_members"."invited_user_name" IS 'The full name of the user being invited (to be used for their profile when they accept)';



CREATE TABLE IF NOT EXISTS "public"."organization_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "plan_id" "uuid",
    "status" "text",
    "current_period_start" timestamp with time zone,
    "current_period_end" timestamp with time zone,
    "urls" "jsonb",
    "checkout_email" "text",
    "billing_period" "text",
    "previous_plan_id" "uuid",
    "payment_failure_count" integer DEFAULT 0,
    "cancellation_reason" "text",
    "effective_until" timestamp with time zone,
    "plan_change_history" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "user_id" "uuid",
    "polar_subscription_id" "text",
    "polar_checkout_id" "text",
    "polar_customer_id" "text"
);


ALTER TABLE "public"."organization_subscriptions" OWNER TO "postgres";


COMMENT ON TABLE "public"."organization_subscriptions" IS 'Organization-level subscriptions. Each organization can have one active subscription that all members share.';



CREATE TABLE IF NOT EXISTS "public"."organization_trials" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "trial_started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "trial_ends_at" timestamp with time zone NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "trial_days" integer DEFAULT 7 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."organization_trials" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."outreach_inbox_secrets" (
    "inbox_id" "uuid" NOT NULL,
    "password_encrypted" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "oauth_encrypted" "text"
);


ALTER TABLE "public"."outreach_inbox_secrets" OWNER TO "postgres";


COMMENT ON TABLE "public"."outreach_inbox_secrets" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."outreach_inboxes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "region" "text",
    "from_name" "text" NOT NULL,
    "from_email" "text" NOT NULL,
    "smtp_host" "text" NOT NULL,
    "smtp_port" integer DEFAULT 465 NOT NULL,
    "imap_host" "text" NOT NULL,
    "imap_port" integer DEFAULT 993 NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "last_error" "text",
    "verified_at" timestamp with time zone,
    "dns_check" "jsonb",
    "daily_target" integer DEFAULT 30 NOT NULL,
    "ramp_started_at" timestamp with time zone,
    "skip_ramp" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "sender_title" "text",
    "signature" "text",
    "postal_address" "text",
    "followup_count" integer DEFAULT 1 NOT NULL,
    "followup_wait_days" integer DEFAULT 4 NOT NULL,
    "writing_guidance" "text",
    "timezone" "text" DEFAULT 'UTC'::"text" NOT NULL,
    "next_poll_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "poll_interval_minutes" integer DEFAULT 60 NOT NULL,
    "last_uid" bigint,
    "uid_validity" bigint,
    "last_polled_at" timestamp with time zone,
    "poll_error" "text",
    "hard_bounces" integer DEFAULT 0 NOT NULL,
    "complaints" integer DEFAULT 0 NOT NULL,
    "auth_type" "text" DEFAULT 'password'::"text" NOT NULL,
    "oauth_client_id" "text",
    "oauth_expires_at" timestamp with time zone
);


ALTER TABLE "public"."outreach_inboxes" OWNER TO "postgres";


COMMENT ON COLUMN "public"."outreach_inboxes"."postal_address" IS 'CAN-SPAM requires a physical postal address in every commercial email. Sends are blocked until this is set.';



COMMENT ON COLUMN "public"."outreach_inboxes"."timezone" IS 'IANA zone, read from the browser at connect. Decides the working-hours window sends are paced across.';



COMMENT ON COLUMN "public"."outreach_inboxes"."poll_interval_minutes" IS 'Derived from outstanding sent mail, never configured. See lib/outreach/poll-schedule.ts.';



COMMENT ON COLUMN "public"."outreach_inboxes"."auth_type" IS 'password = app password over SMTP/IMAP. oauth = XOAUTH2 with the customer''s own Google OAuth app.';



CREATE TABLE IF NOT EXISTS "public"."outreach_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "prospect_id" "uuid" NOT NULL,
    "inbox_id" "uuid",
    "step_index" integer DEFAULT 0 NOT NULL,
    "subject" "text",
    "body" "text" NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "message_id" "text",
    "in_reply_to" "text",
    "scheduled_at" timestamp with time zone,
    "sent_at" timestamp with time zone,
    "failed_reason" "text",
    "replied_at" timestamp with time zone,
    "reply_class" "text",
    "bounce_type" "text",
    "angle" "text",
    "rationale" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."outreach_messages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."outreach_suppressions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "value" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."outreach_suppressions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."page_content" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "url" "text" NOT NULL,
    "normalized_url" "text" NOT NULL,
    "domain" "text",
    "title" "text",
    "description" "text",
    "content" "text",
    "headings" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "word_count" integer DEFAULT 0 NOT NULL,
    "content_hash" "text",
    "embedding" "extensions"."vector"(1536),
    "embedding_model" "text",
    "embedded_at" timestamp with time zone,
    "last_crawled_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "fts" "tsvector" GENERATED ALWAYS AS ("to_tsvector"('"english"'::"regconfig", ((((COALESCE("title", ''::"text") || ' '::"text") || COALESCE("description", ''::"text")) || ' '::"text") || COALESCE("content", ''::"text")))) STORED
);


ALTER TABLE "public"."page_content" OWNER TO "postgres";


COMMENT ON TABLE "public"."page_content" IS 'Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."page_outbound_links" (
    "normalized_url" "text" NOT NULL,
    "domains" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "anchors" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'success'::"text" NOT NULL,
    "scanned_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '7 days'::interval) NOT NULL
);


ALTER TABLE "public"."page_outbound_links" OWNER TO "postgres";


COMMENT ON TABLE "public"."page_outbound_links" IS 'Outbound domains per page. GLOBAL: the same page serves every workspace waiting on it. Service role only. Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."perception_answers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "prompt_id" "uuid" NOT NULL,
    "platform" "text" NOT NULL,
    "run_week" "date" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "attempts" smallint DEFAULT 0 NOT NULL,
    "error" "text",
    "statements" smallint DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "perception_answers_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'scraped'::"text", 'done'::"text", 'failed'::"text", 'empty'::"text"])))
);


ALTER TABLE "public"."perception_answers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."perception_claim_overrides" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "claim_key" "text" NOT NULL,
    "verdict" "text" NOT NULL,
    "fact_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "perception_claim_overrides_verdict_check" CHECK (("verdict" = ANY (ARRAY['supported'::"text", 'contradicted'::"text", 'dismissed'::"text"])))
);


ALTER TABLE "public"."perception_claim_overrides" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."perception_groups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "label" "text" NOT NULL,
    "origin" "text" DEFAULT 'found'::"text" NOT NULL,
    "label_locked" boolean DEFAULT false NOT NULL,
    "hidden" boolean DEFAULT false NOT NULL,
    "embedding" "extensions"."vector"(1536),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "perception_groups_kind_check" CHECK (("kind" = ANY (ARRAY['attribute'::"text", 'objection'::"text"]))),
    CONSTRAINT "perception_groups_label_check" CHECK ((("length"("btrim"("label")) >= 1) AND ("length"("btrim"("label")) <= 80))),
    CONSTRAINT "perception_groups_origin_check" CHECK (("origin" = ANY (ARRAY['found'::"text", 'target'::"text"])))
);


ALTER TABLE "public"."perception_groups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."perception_prompts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "text" "text" NOT NULL,
    "subject_brand_id" "uuid",
    "rival_brand_id" "uuid",
    "group_id" "uuid",
    "fact_id" "uuid",
    "origin" "text" DEFAULT 'auto'::"text" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "last_run_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "perception_prompts_check" CHECK ((("type" <> 'head_to_head'::"text") OR (("subject_brand_id" IS NOT NULL) AND ("rival_brand_id" IS NOT NULL)))),
    CONSTRAINT "perception_prompts_check1" CHECK ((("type" <> ALL (ARRAY['evaluate'::"text", 'objection'::"text", 'fact'::"text"])) OR ("subject_brand_id" IS NOT NULL))),
    CONSTRAINT "perception_prompts_origin_check" CHECK (("origin" = ANY (ARRAY['auto'::"text", 'user'::"text"]))),
    CONSTRAINT "perception_prompts_text_check" CHECK ((("length"("btrim"("text")) >= 8) AND ("length"("btrim"("text")) <= 500))),
    CONSTRAINT "perception_prompts_type_check" CHECK (("type" = ANY (ARRAY['evaluate'::"text", 'objection'::"text", 'head_to_head'::"text", 'best_for'::"text", 'fact'::"text"])))
);


ALTER TABLE "public"."perception_prompts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."perception_settings" (
    "workspace_id" "uuid" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "platforms" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "competitor_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "country" "text" DEFAULT 'US'::"text" NOT NULL,
    "category" "text",
    "scan_day" smallint DEFAULT 0 NOT NULL,
    "generated_at" timestamp with time zone,
    "last_run_at" timestamp with time zone,
    "last_run_week" "date",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "perception_settings_scan_day_check" CHECK ((("scan_day" >= 0) AND ("scan_day" <= 6)))
);


ALTER TABLE "public"."perception_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."perception_terms" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "term_key" "text" NOT NULL,
    "text" "text" NOT NULL,
    "group_id" "uuid",
    "pinned" boolean DEFAULT false NOT NULL,
    "embedding" "extensions"."vector"(1536),
    "occurrences" integer DEFAULT 0 NOT NULL,
    "first_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "perception_terms_kind_check" CHECK (("kind" = ANY (ARRAY['attribute'::"text", 'objection'::"text"])))
);


ALTER TABLE "public"."perception_terms" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."subscription_plan_base" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "monthly_credit_limit" integer,
    "brand_kit_limit" integer,
    "user_limit" integer,
    "knowledgebase_limit" integer,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "allowed_ai_models" "text"[],
    "allowed_countries" "text"[],
    "ai_visibility_prompt_limit" integer,
    "max_keywords" integer DEFAULT 0,
    "tracked_pages_limit" integer DEFAULT 0,
    "website_limit" integer DEFAULT 1,
    "agency_pitches_limit" integer DEFAULT 0,
    "max_social_keywords" integer DEFAULT 5,
    "auto_add_pages_limit" integer DEFAULT 25 NOT NULL
);


ALTER TABLE "public"."subscription_plan_base" OWNER TO "postgres";


COMMENT ON TABLE "public"."subscription_plan_base" IS 'Plans a workspace can subscribe to, with their monthly credits.';



COMMENT ON COLUMN "public"."subscription_plan_base"."allowed_ai_models" IS 'Array of AI models allowed for this plan (e.g., [''chatgpt'', ''gemini'']). NULL means all models allowed. Currently set to NULL for testing phase.';



COMMENT ON COLUMN "public"."subscription_plan_base"."allowed_countries" IS 'Array of countries allowed for this plan (ISO 3166-1 alpha-2, e.g., [''US'', ''GB'']). NULL means all countries allowed. Currently set to NULL for testing phase.';



COMMENT ON COLUMN "public"."subscription_plan_base"."ai_visibility_prompt_limit" IS 'Maximum number of AI Visibility prompts allowed for this plan (NOT credit-based)';



COMMENT ON COLUMN "public"."subscription_plan_base"."website_limit" IS 'Maximum number of websites allowed per plan';



COMMENT ON COLUMN "public"."subscription_plan_base"."agency_pitches_limit" IS 'Number of agency pitches included per plan';



COMMENT ON COLUMN "public"."subscription_plan_base"."max_social_keywords" IS 'Max tracked keywords for Social Listening (includes brand + competitor names + user keywords)';



CREATE OR REPLACE VIEW "public"."plan_credit_entitlements" WITH ("security_invoker"='true') AS
 SELECT "os"."org_id" AS "organization_id",
    "os"."plan_id",
    "spb"."name" AS "plan_name",
    ("spb"."monthly_credit_limit")::numeric AS "monthly_credits",
    "os"."status",
    "os"."billing_period",
    "os"."current_period_start" AS "anchor",
        CASE
            WHEN ("os"."status" = 'canceled'::"text") THEN "os"."effective_until"
            ELSE "os"."current_period_end"
        END AS "access_end"
   FROM ("public"."organization_subscriptions" "os"
     JOIN "public"."subscription_plan_base" "spb" ON (("spb"."id" = "os"."plan_id")))
  WHERE ((COALESCE("spb"."monthly_credit_limit", 0) > 0) AND ("os"."current_period_start" IS NOT NULL) AND (("os"."status" = ANY (ARRAY['active'::"text", 'trialing'::"text"])) OR (("os"."status" = 'canceled'::"text") AND ("os"."effective_until" IS NOT NULL))));


ALTER VIEW "public"."plan_credit_entitlements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."polar_checkouts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid",
    "workspace_id" "uuid",
    "user_id" "uuid",
    "polar_checkout_id" "text" NOT NULL,
    "polar_product_id" "text",
    "polar_customer_id" "text",
    "status" "text",
    "customer_email" "text",
    "customer_name" "text",
    "amount" numeric,
    "currency" "text" DEFAULT 'USD'::"text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "completed_at" timestamp with time zone,
    "expired_at" timestamp with time zone,
    "raw_data" "jsonb"
);


ALTER TABLE "public"."polar_checkouts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."polar_customers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid",
    "workspace_id" "uuid",
    "polar_customer_id" "text" NOT NULL,
    "email" "text",
    "name" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "status" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "deleted_at" timestamp with time zone,
    "raw_data" "jsonb"
);


ALTER TABLE "public"."polar_customers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."polar_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_type" "text" NOT NULL,
    "event_id" "text",
    "payload" "jsonb" NOT NULL,
    "processed_at" timestamp with time zone,
    "error" "text",
    "signature" "text",
    "raw_payload" "text",
    "headers" "jsonb",
    "request_url" "text",
    "request_method" "text",
    "received_at" timestamp with time zone DEFAULT "now"(),
    "debug_info" "jsonb",
    "test_mode" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."polar_events" OWNER TO "postgres";


COMMENT ON TABLE "public"."polar_events" IS 'Logs all Polar.sh webhook events for debugging and audit. All 27+ event types are captured here.';



COMMENT ON COLUMN "public"."polar_events"."event_type" IS 'Event type: checkout.*, customer.*, order.*, subscription.*, refund.*, product.*, benefit.*, organization.updated';



CREATE TABLE IF NOT EXISTS "public"."polar_orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid",
    "workspace_id" "uuid",
    "polar_order_id" "text" NOT NULL,
    "polar_customer_id" "text",
    "polar_product_id" "text",
    "polar_checkout_id" "text",
    "amount" numeric,
    "currency" "text" DEFAULT 'USD'::"text",
    "status" "text",
    "product_name" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "paid_at" timestamp with time zone,
    "refunded_at" timestamp with time zone,
    "raw_data" "jsonb"
);


ALTER TABLE "public"."polar_orders" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."polar_refunds" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "organization_id" "uuid",
    "polar_refund_id" "text" NOT NULL,
    "polar_order_id" "text",
    "polar_subscription_id" "text",
    "amount" numeric,
    "currency" "text" DEFAULT 'USD'::"text",
    "reason" "text",
    "status" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "processed_at" timestamp with time zone,
    "raw_data" "jsonb"
);


ALTER TABLE "public"."polar_refunds" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "full_name" "text",
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "role" "text"
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."prompt_tags" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "color" "text" DEFAULT 'gray'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "prompt_tags_color_check" CHECK (("color" = ANY (ARRAY['gray'::"text", 'slate'::"text", 'red'::"text", 'amber'::"text", 'green'::"text", 'teal'::"text", 'blue'::"text", 'purple'::"text"]))),
    CONSTRAINT "prompt_tags_name_check" CHECK ((("length"("btrim"("name")) >= 1) AND ("length"("btrim"("name")) <= 60)))
);


ALTER TABLE "public"."prompt_tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."usage_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "feature" "text" NOT NULL,
    "action_type" "text" NOT NULL,
    "model" "text" NOT NULL,
    "provider" "text" DEFAULT 'gateway'::"text" NOT NULL,
    "input_tokens" integer,
    "output_tokens" integer,
    "total_tokens" integer,
    "cost_usd" numeric(12,8),
    "duration_ms" integer,
    "status" "text" DEFAULT 'success'::"text" NOT NULL,
    "error_message" "text",
    "byok" boolean DEFAULT false NOT NULL,
    "request_metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "cost_source" "text" DEFAULT 'unknown'::"text" NOT NULL,
    "units" numeric,
    "unit_kind" "text",
    "credits" numeric DEFAULT 0 NOT NULL,
    "run_id" "uuid",
    "cached_input_tokens" integer,
    "reasoning_tokens" integer,
    "generation_id" "text",
    CONSTRAINT "usage_events_cost_source_check" CHECK (("cost_source" = ANY (ARRAY['vendor'::"text", 'rated'::"text", 'fixed'::"text", 'unknown'::"text"])))
);


ALTER TABLE "public"."usage_events" OWNER TO "postgres";


COMMENT ON TABLE "public"."usage_events" IS 'Unified AI usage tracking for per-user/workspace/org cost visibility. Every AI/LLM call across all features logs here.';



COMMENT ON COLUMN "public"."usage_events"."cached_input_tokens" IS 'Input tokens served from the provider prompt cache (OpenRouter prompt_tokens_details.cached_tokens). Included in input_tokens, not additional to it. Null means the provider reported nothing.';



COMMENT ON COLUMN "public"."usage_events"."reasoning_tokens" IS 'Output tokens spent on reasoning. Billed as output, included in output_tokens.';



CREATE OR REPLACE VIEW "public"."provider_volume" WITH ("security_invoker"='true') AS
 SELECT ("date_trunc"('month'::"text", "created_at"))::"date" AS "month",
    "provider" AS "vendor",
    "unit_kind",
    "count"(*) AS "calls",
    "sum"("units") AS "billable_units",
    "count"(*) FILTER (WHERE ("cost_usd" IS NULL)) AS "unpriced_calls",
    "round"("sum"("cost_usd"), 4) AS "known_cost_usd"
   FROM "public"."usage_events"
  WHERE (("provider" IS NOT NULL) AND ("provider" <> ALL (ARRAY['openrouter'::"text", 'gateway'::"text"])) AND ("unit_kind" IS NOT NULL))
  GROUP BY (("date_trunc"('month'::"text", "created_at"))::"date"), "provider", "unit_kind"
  ORDER BY (("date_trunc"('month'::"text", "created_at"))::"date") DESC, ("sum"("units")) DESC;


ALTER VIEW "public"."provider_volume" OWNER TO "postgres";


COMMENT ON VIEW "public"."provider_volume" IS 'Billable volume per vendor per month, for vendors that do not report cost in their responses. Divide the vendor invoice for a month by billable_units to get the true per-unit rate, then set it in src/lib/services/provider-rates.ts. Volume is captured exactly even while the rate is unknown, so historical rows can be priced retroactively.';



CREATE TABLE IF NOT EXISTS "public"."record_agent_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "record_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "property_key" "text" NOT NULL,
    "agent_id" "uuid",
    "thread_id" "uuid",
    "state" "text" DEFAULT 'queued'::"text" NOT NULL,
    "inputs" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "output" "jsonb",
    "error" "jsonb",
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."record_agent_runs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "grid_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "properties" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "recommendation" "jsonb",
    "detail" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "dedup_hash" "text",
    "source_task_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "enrichment" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);

ALTER TABLE ONLY "public"."records" REPLICA IDENTITY FULL;


ALTER TABLE "public"."records" OWNER TO "postgres";


COMMENT ON COLUMN "public"."records"."enrichment" IS 'Per-column provenance for provider-filled values: when fetched, what subject was looked up, under which params. Freshness is derived from fetched_at against the metric TTL, never stored.';



CREATE TABLE IF NOT EXISTS "public"."secrets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid",
    "provider" "text" NOT NULL,
    "key_name" "text" DEFAULT 'api_key'::"text" NOT NULL,
    "secret_value" "text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "secret_hash" "text",
    "issued_key" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."secrets" OWNER TO "postgres";


COMMENT ON COLUMN "public"."secrets"."secret_hash" IS 'sha256(plaintext secret) hex. Set by the trigger for plaintext rows and by the app for encrypted ones. Filter on this, never on secret_value.';



COMMENT ON COLUMN "public"."secrets"."issued_key" IS 'True for keys Orchly issued (plaintext prefix orchly_). Drives the unique index on secret_hash.';



CREATE TABLE IF NOT EXISTS "public"."seo_coverage" (
    "kind" "text" NOT NULL,
    "subject" "text" NOT NULL,
    "market" "text" NOT NULL,
    "depth" integer DEFAULT 0 NOT NULL,
    "fetch_id" "uuid",
    "fetched_at" timestamp with time zone,
    "row_count" integer DEFAULT 0 NOT NULL,
    "cost_usd" numeric DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'ready'::"text" NOT NULL,
    "claimed_at" timestamp with time zone,
    CONSTRAINT "seo_coverage_status_check" CHECK (("status" = ANY (ARRAY['fetching'::"text", 'ready'::"text"])))
);


ALTER TABLE "public"."seo_coverage" OWNER TO "postgres";


COMMENT ON TABLE "public"."seo_coverage" IS 'GLOBAL (no workspace_id). Index of the SEO snapshots held in Tinybird: latest complete fetch per (kind, subject, market). Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."seo_research_searches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "organization_id" "uuid",
    "user_id" "uuid",
    "surface" "text" DEFAULT 'app'::"text" NOT NULL,
    "report" "text" NOT NULL,
    "query" "text" NOT NULL,
    "competitors" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "market" "text" NOT NULL,
    "credits" numeric DEFAULT 0 NOT NULL,
    "vendor_cost_usd" numeric DEFAULT 0 NOT NULL,
    "fresh_share" numeric DEFAULT 0 NOT NULL,
    "summary" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "seo_research_searches_fresh_share_check" CHECK ((("fresh_share" >= (0)::numeric) AND ("fresh_share" <= (1)::numeric))),
    CONSTRAINT "seo_research_searches_report_check" CHECK (("report" = ANY (ARRAY['domain'::"text", 'keywords'::"text", 'backlinks'::"text", 'gap'::"text"]))),
    CONSTRAINT "seo_research_searches_surface_check" CHECK (("surface" = ANY (ARRAY['app'::"text", 'api'::"text", 'mcp'::"text", 'agent'::"text"])))
);


ALTER TABLE "public"."seo_research_searches" OWNER TO "postgres";


COMMENT ON TABLE "public"."seo_research_searches" IS 'SEO Research search log, one row per search. Workspace-private. Feeds Recent searches, since-last-run deltas, the free 24-hour repeat and per-report margin.';



CREATE TABLE IF NOT EXISTS "public"."shared_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "organization_id" "uuid" NOT NULL,
    "report_type" "text" DEFAULT 'ai_visibility'::"text" NOT NULL,
    "time_period" "text" NOT NULL,
    "start_date" "date",
    "end_date" "date",
    "share_token" "text" NOT NULL,
    "title" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "expires_at" timestamp with time zone,
    "view_count" integer DEFAULT 0,
    "is_active" boolean DEFAULT true,
    "included_sections" "text"[] DEFAULT ARRAY['ai_search'::"text"] NOT NULL,
    "primary_brand_id" "uuid",
    CONSTRAINT "shared_reports_report_type_check" CHECK (("report_type" = ANY (ARRAY['ai_visibility'::"text", 'organic'::"text", 'combined'::"text", 'multi'::"text"]))),
    CONSTRAINT "shared_reports_time_period_check" CHECK (("time_period" = ANY (ARRAY['this_month'::"text", 'last_month'::"text", 'last_30_days'::"text", 'last_90_days'::"text", 'custom'::"text"])))
);


ALTER TABLE "public"."shared_reports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."shopping_catalog_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "parent_id" "uuid",
    "name" "text" NOT NULL,
    "path" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."shopping_catalog_categories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."shopping_catalog_imports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "input" "text",
    "status" "text" DEFAULT 'running'::"text" NOT NULL,
    "stats" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "error" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "finished_at" timestamp with time zone,
    CONSTRAINT "shopping_catalog_imports_status_check" CHECK (("status" = ANY (ARRAY['running'::"text", 'matching'::"text", 'done'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."shopping_catalog_imports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."shopping_catalog_products" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "external_key" "text" NOT NULL,
    "brand_id" "uuid",
    "brand_name" "text",
    "title" "text" NOT NULL,
    "description" "text",
    "price" numeric,
    "price_max" numeric,
    "currency" "text",
    "link" "text",
    "url_key" "text",
    "image_url" "text",
    "skus" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "variant_count" integer DEFAULT 1 NOT NULL,
    "category_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "shopping_catalog_products_source_check" CHECK (("source" = ANY (ARRAY['shopify'::"text", 'csv'::"text", 'google_merchant'::"text"])))
);


ALTER TABLE "public"."shopping_catalog_products" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."shopping_product_matches" (
    "workspace_id" "uuid" NOT NULL,
    "product_id" "uuid" NOT NULL,
    "canonical_id" "uuid" NOT NULL,
    "is_catalog" boolean NOT NULL,
    "method" "text" NOT NULL,
    "score" real,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."shopping_product_matches" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."shopping_products" (
    "id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "brand_id" "uuid",
    "normalized_title" "text" NOT NULL,
    "sku" "text",
    "display_title" "text" NOT NULL,
    "image_url" "text",
    "title_embedding" "extensions"."vector"(1536),
    "first_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "product_url" "text",
    "brand_name" "text",
    "seen_in_answer" boolean DEFAULT false NOT NULL,
    "seen_in_carousel" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."shopping_products" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_health_crawls" (
    "id" bigint NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_id" "uuid" NOT NULL,
    "state" "text" DEFAULT 'queued'::"text" NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "urls_discovered" integer,
    "urls_fetched" integer,
    "urls_rendered" integer,
    "scores" "jsonb",
    "funnel" "jsonb",
    "stopped_reason" "text",
    "error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "pages_analysed" integer,
    "pages_reused" integer,
    "pages_deferred" integer,
    "pages_truncated" integer,
    "inngest_run_id" "text",
    CONSTRAINT "site_health_crawls_state_check" CHECK (("state" = ANY (ARRAY['queued'::"text", 'crawling'::"text", 'checking'::"text", 'reconciling'::"text", 'scoring'::"text", 'done'::"text", 'partial'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."site_health_crawls" OWNER TO "postgres";


COMMENT ON TABLE "public"."site_health_crawls" IS 'Site Health: one row per crawl run. Scores and funnel denormalised so the overview loads in a single Postgres read.';



COMMENT ON COLUMN "public"."site_health_crawls"."pages_deferred" IS 'Content pages left unjudged when the crawl finished. Non-zero means PARTIAL coverage: the checks for those URLs report not-applicable rather than passing.';



COMMENT ON COLUMN "public"."site_health_crawls"."inngest_run_id" IS 'The Inngest run that opened this crawl, so onFailure closes exactly the crawl that died rather than whatever crawl for this site happens to be open.';



CREATE SEQUENCE IF NOT EXISTS "public"."site_health_crawls_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."site_health_crawls_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."site_health_crawls_id_seq" OWNED BY "public"."site_health_crawls"."id";



CREATE TABLE IF NOT EXISTS "public"."site_health_evidence" (
    "site_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "ok" boolean NOT NULL,
    "reason" "text",
    "data" "jsonb",
    "fetched_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "site_health_evidence_source_check" CHECK (("source" = ANY (ARRAY['search_console'::"text", 'bing'::"text", 'bot_logs'::"text", 'backlinks'::"text", 'tls'::"text"])))
);


ALTER TABLE "public"."site_health_evidence" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_health_fixes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_id" "uuid",
    "issue_id" "uuid",
    "transport" "text" NOT NULL,
    "state" "text" DEFAULT 'applied'::"text" NOT NULL,
    "diff" "text",
    "payload" "jsonb",
    "rollback" "jsonb",
    "blast_urls" integer,
    "blast_edits" integer,
    "external_ref" "text",
    "applied_at" timestamp with time zone,
    "applied_by" "uuid",
    "error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "url" "text",
    "source" "text" DEFAULT 'approval'::"text" NOT NULL,
    "request_id" "text",
    "verification" "jsonb",
    "verified_at" timestamp with time zone,
    CONSTRAINT "site_health_fixes_source_check" CHECK (("source" = ANY (ARRAY['approval'::"text", 'agent'::"text"]))),
    CONSTRAINT "site_health_fixes_state_check" CHECK (("state" = ANY (ARRAY['drafting'::"text", 'drafted'::"text", 'open'::"text", 'merged'::"text", 'closed'::"text", 'applied'::"text", 'failed'::"text", 'rolled_back'::"text"]))),
    CONSTRAINT "site_health_fixes_target_check" CHECK ((("issue_id" IS NOT NULL) OR ("url" IS NOT NULL))),
    CONSTRAINT "site_health_fixes_transport_check" CHECK (("transport" = ANY (ARRAY['wordpress'::"text", 'webflow'::"text", 'ghost'::"text", 'sanity'::"text", 'framer'::"text", 'github'::"text", 'cloudflare'::"text"])))
);


ALTER TABLE "public"."site_health_fixes" OWNER TO "postgres";


COMMENT ON TABLE "public"."site_health_fixes" IS 'Site Health: one proposed or applied change. The rollback column stores prior values captured before the write and is the reason write access is grantable at all.';



CREATE TABLE IF NOT EXISTS "public"."site_health_issues" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "site_id" "uuid" NOT NULL,
    "check_id" "text" NOT NULL,
    "signature" "text" NOT NULL,
    "pillar" "text" NOT NULL,
    "category" "text" NOT NULL,
    "scope" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "severity" "text" NOT NULL,
    "surface" "text" NOT NULL,
    "state" "text" DEFAULT 'open'::"text" NOT NULL,
    "confidence" "text" DEFAULT 'measured'::"text" NOT NULL,
    "first_seen_crawl" bigint,
    "last_seen_crawl" bigint,
    "url_count" integer DEFAULT 0 NOT NULL,
    "instance_count" integer DEFAULT 0 NOT NULL,
    "impact" real,
    "reach" real,
    "stage" real,
    "evidence" real,
    "clicks_at_risk" integer,
    "citations_at_risk" integer,
    "evidence_json" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolved_at" timestamp with time zone,
    "resolved_by" "uuid",
    "origin" "jsonb",
    CONSTRAINT "site_health_issues_confidence_check" CHECK (("confidence" = ANY (ARRAY['measured'::"text", 'benchmarked'::"text", 'inferred'::"text", 'observation'::"text"]))),
    CONSTRAINT "site_health_issues_kind_check" CHECK (("kind" = ANY (ARRAY['directive'::"text", 'metadata'::"text", 'redirect'::"text", 'schema'::"text", 'template'::"text", 'content'::"text", 'config'::"text", 'feed'::"text", 'architecture'::"text", 'offsite'::"text"]))),
    CONSTRAINT "site_health_issues_scope_check" CHECK (("scope" = ANY (ARRAY['page'::"text", 'site'::"text"]))),
    CONSTRAINT "site_health_issues_severity_check" CHECK (("severity" = ANY (ARRAY['critical'::"text", 'warning'::"text", 'observation'::"text"]))),
    CONSTRAINT "site_health_issues_state_check" CHECK (("state" = ANY (ARRAY['open'::"text", 'fixed'::"text", 'ignored'::"text"]))),
    CONSTRAINT "site_health_issues_surface_check" CHECK (("surface" = ANY (ARRAY['S'::"text", 'A'::"text", 'B'::"text"])))
);


ALTER TABLE "public"."site_health_issues" OWNER TO "postgres";


COMMENT ON TABLE "public"."site_health_issues" IS 'Site Health: THE core object. Root-cause grouped, never per URL. Affected URLs live in the Tinybird audit_issue_instances datasource, keyed on this id.';



COMMENT ON COLUMN "public"."site_health_issues"."signature" IS 'Groups instances into one issue, and the identity that survives a re-crawl. The check id for a page-scoped finding, `site:<check_id>` for a site-scoped one. A check may override it when its natural grouping is genuinely narrower than "this check failed".';



COMMENT ON COLUMN "public"."site_health_issues"."scope" IS 'page | site. Decides how reach is reported: a site-scoped finding is one finding, not one per URL.';



COMMENT ON COLUMN "public"."site_health_issues"."severity" IS 'critical | warning | observation. The check''s own severity, and one of the three multipliers behind `impact`. Not what the worklist sorts by: that is `impact`, shown banded as a priority.';



COMMENT ON COLUMN "public"."site_health_issues"."state" IS 'open | fixed | ignored. Everything else the UI shows (confirmed by a crawl, came back) is derived from last_seen_crawl and resolved_at, not stored as its own state.';



CREATE TABLE IF NOT EXISTS "public"."site_health_page_analyses" (
    "crawl_id" bigint NOT NULL,
    "url_hash" "text" NOT NULL,
    "content_hash" "text" NOT NULL,
    "analysis" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."site_health_page_analyses" OWNER TO "postgres";


COMMENT ON TABLE "public"."site_health_page_analyses" IS 'Per-page content-pass results for an in-flight crawl, so an Inngest retry resumes instead of re-running every model call. Disposable once the crawl has written its Tinybird rows.';



CREATE TABLE IF NOT EXISTS "public"."site_health_pinned_urls" (
    "site_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "url" "text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."site_health_pinned_urls" OWNER TO "postgres";


COMMENT ON TABLE "public"."site_health_pinned_urls" IS 'Site Health: pages pinned into every crawl from the Pages drawer. Audited first, never cut by the page limit.';



CREATE TABLE IF NOT EXISTS "public"."site_health_sites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "brand_id" "uuid",
    "root_url" "text" NOT NULL,
    "write_mode" "text" DEFAULT 'spec'::"text" NOT NULL,
    "cadence" "text" DEFAULT 'monthly'::"text" NOT NULL,
    "max_urls" integer DEFAULT 1000 NOT NULL,
    "schedule_slot" smallint DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "layers" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "edge_overrides" boolean DEFAULT false NOT NULL,
    CONSTRAINT "site_health_sites_cadence_check" CHECK (("cadence" = ANY (ARRAY['daily'::"text", 'weekly'::"text", 'monthly'::"text"]))),
    CONSTRAINT "site_health_sites_schedule_slot_check" CHECK ((("schedule_slot" >= 0) AND ("schedule_slot" <= 671))),
    CONSTRAINT "site_health_sites_write_mode_check" CHECK (("write_mode" = ANY (ARRAY['spec'::"text", 'apply'::"text"])))
);


ALTER TABLE "public"."site_health_sites" OWNER TO "postgres";


COMMENT ON TABLE "public"."site_health_sites" IS 'Site Health: one property under audit. Holds the two onboarding answers (where the site lives, how much we may touch) and the deterministic crawl slot.';



CREATE TABLE IF NOT EXISTS "public"."sitemap_configs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "sitemap_url" "text" NOT NULL,
    "sync_enabled" boolean DEFAULT true,
    "sync_frequency" "text" DEFAULT 'monthly'::"text",
    "last_synced_at" timestamp with time zone,
    "next_sync_at" timestamp with time zone,
    "include_patterns" "text"[] DEFAULT '{}'::"text"[],
    "exclude_patterns" "text"[] DEFAULT '{}'::"text"[],
    "total_urls_found" integer DEFAULT 0,
    "total_urls_stored" integer DEFAULT 0,
    "status" "text" DEFAULT 'pending'::"text",
    "error_message" "text",
    "consecutive_failures" integer DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    CONSTRAINT "sitemap_configs_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'syncing'::"text", 'active'::"text", 'failed'::"text", 'paused'::"text"]))),
    CONSTRAINT "sitemap_configs_sync_frequency_check" CHECK (("sync_frequency" = ANY (ARRAY['weekly'::"text", 'monthly'::"text", 'manual'::"text"])))
);


ALTER TABLE "public"."sitemap_configs" OWNER TO "postgres";


COMMENT ON TABLE "public"."sitemap_configs" IS 'Stores sitemap URL configurations for knowledge bases with sync settings';



CREATE TABLE IF NOT EXISTS "public"."sitemap_sync_jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "sitemap_config_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "job_type" "text" DEFAULT 'full_sync'::"text",
    "status" "text" DEFAULT 'pending'::"text",
    "total_sitemaps_found" integer DEFAULT 0,
    "total_sitemaps_processed" integer DEFAULT 0,
    "total_urls_found" integer DEFAULT 0,
    "total_urls_processed" integer DEFAULT 0,
    "new_urls_added" integer DEFAULT 0,
    "urls_updated" integer DEFAULT 0,
    "metadata_extracted_count" integer DEFAULT 0,
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "duration_seconds" integer,
    "error_message" "text",
    "error_details" "jsonb",
    "retry_count" integer DEFAULT 0,
    "max_retries" integer DEFAULT 3,
    "priority" integer DEFAULT 5,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "context" "jsonb" DEFAULT '{}'::"jsonb",
    CONSTRAINT "sitemap_sync_jobs_job_type_check" CHECK (("job_type" = ANY (ARRAY['full_sync'::"text", 'incremental_sync'::"text", 'metadata_extraction'::"text"]))),
    CONSTRAINT "sitemap_sync_jobs_priority_check" CHECK ((("priority" >= 1) AND ("priority" <= 10))),
    CONSTRAINT "sitemap_sync_jobs_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'processing'::"text", 'completed'::"text", 'failed'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."sitemap_sync_jobs" OWNER TO "postgres";


COMMENT ON TABLE "public"."sitemap_sync_jobs" IS 'Tracks sitemap sync job queue, status, and history';



CREATE TABLE IF NOT EXISTS "public"."sitemap_urls" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "sitemap_config_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "url" "text" NOT NULL,
    "url_hash" "text" NOT NULL,
    "title" "text",
    "description" "text",
    "sitemap_source" "text",
    "priority" numeric(2,1),
    "change_frequency" "text",
    "is_active" boolean DEFAULT true,
    "metadata_status" "text" DEFAULT 'pending'::"text",
    "first_seen_at" timestamp with time zone DEFAULT "now"(),
    "last_seen_at" timestamp with time zone DEFAULT "now"(),
    "last_modified" timestamp with time zone,
    "metadata_extracted_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "content_index_attempts" integer DEFAULT 0 NOT NULL,
    "content_index_retry_after" timestamp with time zone,
    CONSTRAINT "sitemap_urls_metadata_status_check" CHECK (("metadata_status" = ANY (ARRAY['pending'::"text", 'extracted'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."sitemap_urls" OWNER TO "postgres";


COMMENT ON TABLE "public"."sitemap_urls" IS 'Stores extracted URLs from sitemaps with metadata (title, description)';



COMMENT ON COLUMN "public"."sitemap_urls"."content_index_attempts" IS 'Consecutive content-index scrapes that produced no usable content. Reset to 0 on success.';



COMMENT ON COLUMN "public"."sitemap_urls"."content_index_retry_after" IS 'Do not spend another scrape on this URL until this time. Null means it is due.';



CREATE TABLE IF NOT EXISTS "public"."skills" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid",
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "is_prebuilt" boolean DEFAULT false NOT NULL,
    "instructions" "text" DEFAULT ''::"text" NOT NULL,
    "templates" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "scripts" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "input_schema" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."skills" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."social_listening_pending_snapshots" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "snapshot_id" "text" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "search_term" "text" NOT NULL,
    "search_type" "text" NOT NULL,
    "keyword_id" "uuid",
    "competitor_id" "uuid",
    "status" "text" DEFAULT 'pending'::"text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_polled_at" timestamp with time zone,
    "poll_attempts" integer DEFAULT 0,
    "max_poll_attempts" integer DEFAULT 60,
    "completed_at" timestamp with time zone,
    "error_message" "text",
    "threads_created" integer DEFAULT 0,
    CONSTRAINT "social_listening_pending_snapshots_search_type_check" CHECK (("search_type" = ANY (ARRAY['category_keyword'::"text", 'brand_mention'::"text", 'competitor_mention'::"text"]))),
    CONSTRAINT "social_listening_pending_snapshots_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'polling'::"text", 'completed'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."social_listening_pending_snapshots" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."social_listening_serp_keywords" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "keyword" "text" NOT NULL,
    "generated_at" timestamp with time zone DEFAULT "now"(),
    "last_serp_check_at" timestamp with time zone,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."social_listening_serp_keywords" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."social_listening_thread_comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "thread_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "parent_comment_id" "uuid",
    "external_url" "text",
    "author" "text",
    "body" "text" NOT NULL,
    "score" integer DEFAULT 0,
    "num_replies" integer DEFAULT 0,
    "created_at_source" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."social_listening_thread_comments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."social_listening_thread_mentions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "thread_id" "uuid" NOT NULL,
    "mention_type" "text" NOT NULL,
    "tracked_keyword_id" "uuid",
    "competitor_id" "uuid",
    "serp_keyword_id" "uuid",
    "serp_rank" integer,
    "sentiment" "text",
    "sentiment_score" numeric(3,2),
    "sentiment_reason" "text",
    "discovered_at" timestamp with time zone DEFAULT "now"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "social_listening_thread_mentions_mention_type_check" CHECK (("mention_type" = ANY (ARRAY['category_keyword'::"text", 'brand_mention'::"text", 'competitor_mention'::"text", 'google_ranked'::"text"]))),
    CONSTRAINT "social_listening_thread_mentions_sentiment_check" CHECK ((("sentiment" IS NULL) OR ("sentiment" = ANY (ARRAY['positive'::"text", 'negative'::"text", 'neutral'::"text"])))),
    CONSTRAINT "social_listening_thread_mentions_sentiment_score_check" CHECK ((("sentiment_score" IS NULL) OR (("sentiment_score" >= (0)::numeric) AND ("sentiment_score" <= (1)::numeric))))
);


ALTER TABLE "public"."social_listening_thread_mentions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."social_listening_threads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "platform" "text" DEFAULT 'reddit'::"text" NOT NULL,
    "external_id" "text" NOT NULL,
    "url" "text" NOT NULL,
    "title" "text",
    "body" "text",
    "author" "text",
    "subreddit" "text",
    "score" integer DEFAULT 0,
    "num_comments" integer DEFAULT 0,
    "upvote_ratio" numeric(3,2),
    "created_at_source" timestamp with time zone,
    "fetched_at" timestamp with time zone DEFAULT "now"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "status" "text" DEFAULT 'suggested'::"text" NOT NULL,
    "decided_at" timestamp with time zone,
    "decided_by" "uuid",
    "draft_reply" "text",
    "replied_at" timestamp with time zone,
    "reply_url" "text",
    "priority_score" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "social_listening_threads_status_check" CHECK (("status" = ANY (ARRAY['suggested'::"text", 'queued'::"text", 'replied'::"text", 'rejected'::"text", 'archived'::"text"])))
);


ALTER TABLE "public"."social_listening_threads" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."social_listening_tracked_keywords" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "keyword" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "last_checked_at" timestamp with time zone
);


ALTER TABLE "public"."social_listening_tracked_keywords" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."subscription_plan_prices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "plan_id" "uuid" NOT NULL,
    "billing_period" "text" NOT NULL,
    "price_dollars" integer,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "polar_product_id" "text",
    "polar_price_id" "text",
    CONSTRAINT "subscription_plan_prices_billing_period_check" CHECK (("billing_period" = ANY (ARRAY['monthly'::"text", 'yearly'::"text"])))
);


ALTER TABLE "public"."subscription_plan_prices" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."usage_feature_catalog" (
    "feature" "text" NOT NULL,
    "canonical" "text" NOT NULL,
    "label" "text" NOT NULL,
    "area" "text" NOT NULL,
    "funding" "text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    CONSTRAINT "usage_feature_catalog_funding_check" CHECK (("funding" = ANY (ARRAY['credits'::"text", 'quota'::"text", 'free'::"text"])))
);


ALTER TABLE "public"."usage_feature_catalog" OWNER TO "postgres";


COMMENT ON TABLE "public"."usage_feature_catalog" IS 'Canonical spend surfaces. Mirrors src/lib/services/usage-features.ts, which is the source of truth — add there first. Rows with active=false are historical names kept so old rows roll up. Service role only: RLS is on with no policies by design (no anon/authenticated access).';



CREATE TABLE IF NOT EXISTS "public"."workspace_agent_settings" (
    "workspace_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "autonomy" "text",
    "publish_enabled" boolean DEFAULT false NOT NULL,
    "publish_connection_id" "uuid",
    "publish_options" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "apps" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "review_points" "text",
    CONSTRAINT "workspace_agent_settings_autonomy_check" CHECK (("autonomy" = ANY (ARRAY['approve'::"text", 'auto'::"text"])))
);


ALTER TABLE "public"."workspace_agent_settings" OWNER TO "postgres";


COMMENT ON COLUMN "public"."workspace_agent_settings"."review_points" IS 'On Review: where the run stops for the person, in their words ("when the draft is ready"). Empty: only before publishing.';



CREATE TABLE IF NOT EXISTS "public"."workspaces" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "description" "text",
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "created_by" "uuid",
    "organization_id" "uuid",
    "tracking_mode" "text" DEFAULT 'live'::"text" NOT NULL,
    "ai_traffic_method" "text",
    "tracking_paused_reason" "text",
    "social_listening_scan_competitors" boolean DEFAULT false NOT NULL,
    CONSTRAINT "valid_slug_format" CHECK (("slug" ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'::"text")),
    CONSTRAINT "workspaces_ai_traffic_method_check" CHECK ((("ai_traffic_method" IS NULL) OR ("ai_traffic_method" = ANY (ARRAY['cloudflare'::"text", 'vercel'::"text", 'wordpress'::"text", 'framer'::"text", 'webflow'::"text", 'squarespace'::"text", 'wix'::"text", 'ghost'::"text", 'google_analytics'::"text"])))),
    CONSTRAINT "workspaces_tracking_mode_check" CHECK (("tracking_mode" = ANY (ARRAY['live'::"text", 'paused'::"text"]))),
    CONSTRAINT "workspaces_tracking_paused_reason_check" CHECK (("tracking_paused_reason" = ANY (ARRAY['unpaid'::"text", 'demo'::"text", 'manual'::"text"])))
);


ALTER TABLE "public"."workspaces" OWNER TO "postgres";


COMMENT ON COLUMN "public"."workspaces"."tracking_mode" IS 'live = recurring background jobs run for this workspace. paused = recurring jobs skip it; one-time onboarding scans and manual refreshes still run.';



COMMENT ON COLUMN "public"."workspaces"."ai_traffic_method" IS 'Explicitly chosen AI-traffic tracking source (null = not configured; never inferred from connections).';



COMMENT ON COLUMN "public"."workspaces"."tracking_paused_reason" IS 'Why tracking_mode is paused. Only ''unpaid'' is resumed automatically when the org pays again.';



COMMENT ON COLUMN "public"."workspaces"."social_listening_scan_competitors" IS 'Opt-in: include tracked competitor names in the weekly Reddit scan. Default false because competitor terms were 52% of Bright Data Reddit spend and 5 of 9,335 resulting threads were ever acted on. Read by socialListeningWorkspaceExecutor when it gathers search terms.';



CREATE OR REPLACE VIEW "public"."workspace_ai_spend" WITH ("security_invoker"='true') AS
 SELECT ("date_trunc"('month'::"text", "e"."created_at"))::"date" AS "month",
    "o"."name" AS "organization",
    "w"."name" AS "workspace",
    "e"."workspace_id",
    "e"."organization_id",
    "count"(*) AS "calls",
    "round"("sum"("e"."cost_usd"), 4) AS "cost_usd",
    "sum"("e"."total_tokens") AS "tokens",
    "sum"("e"."credits") AS "credits_charged",
    "count"(*) FILTER (WHERE ("e"."cost_usd" IS NULL)) AS "unpriced_calls",
    "round"(((100.0 * ("count"(*) FILTER (WHERE ("e"."cost_source" = 'vendor'::"text")))::numeric) / (NULLIF("count"(*), 0))::numeric), 1) AS "exact_pct"
   FROM (("public"."usage_events" "e"
     LEFT JOIN "public"."workspaces" "w" ON (("w"."id" = "e"."workspace_id")))
     LEFT JOIN "public"."organizations" "o" ON (("o"."id" = "e"."organization_id")))
  GROUP BY (("date_trunc"('month'::"text", "e"."created_at"))::"date"), "o"."name", "w"."name", "e"."workspace_id", "e"."organization_id";


ALTER VIEW "public"."workspace_ai_spend" OWNER TO "postgres";


COMMENT ON VIEW "public"."workspace_ai_spend" IS 'Monthly AI cost of goods per workspace. exact_pct is the share of calls priced straight from the vendor; anything below 100 means part of the total is inferred. unpriced_calls above 0 means part of the spend is missing entirely, not zero.';



CREATE TABLE IF NOT EXISTS "public"."workspace_brand_aliases" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "brand_id" "uuid" NOT NULL,
    "alias" "text" NOT NULL,
    "alias_type" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "workspace_brand_aliases_alias_type_check" CHECK (("alias_type" = ANY (ARRAY['name'::"text", 'domain'::"text"])))
);


ALTER TABLE "public"."workspace_brand_aliases" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."workspace_brands" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "canonical_name" "text" NOT NULL,
    "primary_domain" "text",
    "kind" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "name_embedding" "extensions"."vector"(1536),
    "first_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "workspace_brands_kind_check" CHECK (("kind" = ANY (ARRAY['own'::"text", 'competitor'::"text", 'discovered'::"text"])))
);


ALTER TABLE "public"."workspace_brands" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."workspace_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid",
    "user_id" "uuid",
    "role" "text" DEFAULT 'editor'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "workspace_members_role_check" CHECK (("role" = ANY (ARRAY['admin'::"text", 'editor'::"text"])))
);


ALTER TABLE "public"."workspace_members" OWNER TO "postgres";


COMMENT ON TABLE "public"."workspace_members" IS 'Workspace membership table. RLS policies allow org admins to add first member, org members to join, and workspace admins to manage members.';



CREATE TABLE IF NOT EXISTS "public"."workspace_merchant_aliases" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "merchant_id" "uuid" NOT NULL,
    "alias" "text" NOT NULL,
    "alias_type" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "workspace_merchant_aliases_alias_type_check" CHECK (("alias_type" = ANY (ARRAY['name'::"text", 'domain'::"text"])))
);


ALTER TABLE "public"."workspace_merchant_aliases" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."workspace_merchants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "canonical_name" "text" NOT NULL,
    "primary_domain" "text",
    "is_own_merchant" boolean DEFAULT false NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "name_embedding" "extensions"."vector"(1536),
    "first_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."workspace_merchants" OWNER TO "postgres";


ALTER TABLE ONLY "public"."chat_state_lists" ALTER COLUMN "seq" SET DEFAULT "nextval"('"public"."chat_state_lists_seq_seq"'::"regclass");



ALTER TABLE ONLY "public"."chat_state_queues" ALTER COLUMN "seq" SET DEFAULT "nextval"('"public"."chat_state_queues_seq_seq"'::"regclass");



ALTER TABLE ONLY "public"."site_health_crawls" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."site_health_crawls_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."admin_audit_log"
    ADD CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_messages"
    ADD CONSTRAINT "agent_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_results"
    ADD CONSTRAINT "agent_results_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_run_sources"
    ADD CONSTRAINT "agent_run_sources_pkey" PRIMARY KEY ("run_id", "url");



ALTER TABLE ONLY "public"."agent_threads"
    ADD CONSTRAINT "agent_threads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agent_tool_calls"
    ADD CONSTRAINT "agent_tool_calls_pkey" PRIMARY KEY ("idempotency_key");



ALTER TABLE ONLY "public"."agent_triggers"
    ADD CONSTRAINT "agent_triggers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_workspace_id_slug_key" UNIQUE ("workspace_id", "slug");



ALTER TABLE ONLY "public"."ai_competitors"
    ADD CONSTRAINT "ai_competitors_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_competitors"
    ADD CONSTRAINT "ai_competitors_workspace_id_domain_key" UNIQUE ("workspace_id", "domain");



ALTER TABLE ONLY "public"."ai_platform_grants"
    ADD CONSTRAINT "ai_platform_grants_org_id_platform_key" UNIQUE ("org_id", "platform");



ALTER TABLE ONLY "public"."ai_platform_grants"
    ADD CONSTRAINT "ai_platform_grants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_prompt_execution_dlq"
    ADD CONSTRAINT "ai_prompt_execution_dlq_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_prompt_executions"
    ADD CONSTRAINT "ai_prompt_executions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_prompts"
    ADD CONSTRAINT "ai_prompts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_shopping_results"
    ADD CONSTRAINT "ai_shopping_results_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ai_topics"
    ADD CONSTRAINT "ai_topics_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."usage_events"
    ADD CONSTRAINT "ai_usage_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."api_audit_log"
    ADD CONSTRAINT "api_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."api_usage_daily"
    ADD CONSTRAINT "api_usage_daily_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."backlink_scan_runs"
    ADD CONSTRAINT "backlink_scan_runs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."backlink_settings"
    ADD CONSTRAINT "backlink_settings_pkey" PRIMARY KEY ("workspace_id");



ALTER TABLE ONLY "public"."billing_addon_products"
    ADD CONSTRAINT "billing_addon_products_pkey" PRIMARY KEY ("polar_product_id");



ALTER TABLE ONLY "public"."bing_crawl_daily"
    ADD CONSTRAINT "bing_crawl_daily_pkey" PRIMARY KEY ("workspace_id", "site_url", "date");



ALTER TABLE ONLY "public"."bing_pages"
    ADD CONSTRAINT "bing_pages_pkey" PRIMARY KEY ("workspace_id", "site_url", "page_url");



ALTER TABLE ONLY "public"."bing_site_configs"
    ADD CONSTRAINT "bing_site_configs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bing_site_configs"
    ADD CONSTRAINT "bing_site_configs_workspace_id_site_url_key" UNIQUE ("workspace_id", "site_url");



ALTER TABLE ONLY "public"."bing_sync_status"
    ADD CONSTRAINT "bing_sync_status_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bing_sync_status"
    ADD CONSTRAINT "bing_sync_status_workspace_id_site_url_key" UNIQUE ("workspace_id", "site_url");



ALTER TABLE ONLY "public"."brain_file_chunks"
    ADD CONSTRAINT "brain_file_chunks_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."brain_files"
    ADD CONSTRAINT "brain_files_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."brain_groups"
    ADD CONSTRAINT "brain_groups_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."brain_items"
    ADD CONSTRAINT "brain_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."brain_website_pages"
    ADD CONSTRAINT "brain_website_pages_pkey" PRIMARY KEY ("workspace_id", "url");



ALTER TABLE ONLY "public"."brand_profiles"
    ADD CONSTRAINT "brand_profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."canvas_versions"
    ADD CONSTRAINT "canvas_versions_canvas_id_version_key" UNIQUE ("canvas_id", "version");



ALTER TABLE ONLY "public"."canvas_versions"
    ADD CONSTRAINT "canvas_versions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."canvases"
    ADD CONSTRAINT "canvases_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."chat_state_cache"
    ADD CONSTRAINT "chat_state_cache_pkey" PRIMARY KEY ("key_prefix", "cache_key");



ALTER TABLE ONLY "public"."chat_state_lists"
    ADD CONSTRAINT "chat_state_lists_pkey" PRIMARY KEY ("key_prefix", "list_key", "seq");



ALTER TABLE ONLY "public"."chat_state_locks"
    ADD CONSTRAINT "chat_state_locks_pkey" PRIMARY KEY ("key_prefix", "thread_id");



ALTER TABLE ONLY "public"."chat_state_queues"
    ADD CONSTRAINT "chat_state_queues_pkey" PRIMARY KEY ("key_prefix", "thread_id", "seq");



ALTER TABLE ONLY "public"."chat_state_subscriptions"
    ADD CONSTRAINT "chat_state_subscriptions_pkey" PRIMARY KEY ("key_prefix", "thread_id");



ALTER TABLE ONLY "public"."citation_page_links"
    ADD CONSTRAINT "citation_page_links_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."citation_pages"
    ADD CONSTRAINT "citation_pages_normalized_url_key" UNIQUE ("normalized_url");



ALTER TABLE ONLY "public"."citation_pages"
    ADD CONSTRAINT "citation_pages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cms_mappings"
    ADD CONSTRAINT "cms_mappings_connection_id_collection_id_key" UNIQUE ("connection_id", "collection_id");



ALTER TABLE ONLY "public"."cms_mappings"
    ADD CONSTRAINT "cms_mappings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."cms_publish_logs"
    ADD CONSTRAINT "cms_publish_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."connections"
    ADD CONSTRAINT "connections_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."content_briefs"
    ADD CONSTRAINT "content_briefs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."content_idea_runs"
    ADD CONSTRAINT "content_idea_runs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."content_ideas"
    ADD CONSTRAINT "content_opportunities_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."content_pages"
    ADD CONSTRAINT "content_pages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."content_pages"
    ADD CONSTRAINT "content_pages_workspace_id_normalized_url_key" UNIQUE ("workspace_id", "normalized_url");



ALTER TABLE ONLY "public"."credit_grants"
    ADD CONSTRAINT "credit_grants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."credit_holds"
    ADD CONSTRAINT "credit_holds_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."credit_ledger"
    ADD CONSTRAINT "credit_ledger_idempotency_key_key" UNIQUE ("idempotency_key");



ALTER TABLE ONLY "public"."credit_ledger"
    ADD CONSTRAINT "credit_ledger_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."dataforseo_cache"
    ADD CONSTRAINT "dataforseo_cache_kind_cache_key_key" UNIQUE ("kind", "cache_key");



ALTER TABLE ONLY "public"."dataforseo_cache"
    ADD CONSTRAINT "dataforseo_cache_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."domain_authority"
    ADD CONSTRAINT "domain_authority_pkey" PRIMARY KEY ("domain");



ALTER TABLE ONLY "public"."domain_contacts"
    ADD CONSTRAINT "domain_contacts_pkey" PRIMARY KEY ("domain");



ALTER TABLE ONLY "public"."edge_rules"
    ADD CONSTRAINT "edge_rules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."email_preferences"
    ADD CONSTRAINT "email_preferences_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."email_preferences"
    ADD CONSTRAINT "email_preferences_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."email_preferences"
    ADD CONSTRAINT "email_preferences_unsubscribe_token_key" UNIQUE ("unsubscribe_token");



ALTER TABLE ONLY "public"."ga_property_conversion_events"
    ADD CONSTRAINT "ga_property_conversion_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ga_property_conversion_events"
    ADD CONSTRAINT "ga_property_conversion_events_workspace_id_property_id_even_key" UNIQUE ("workspace_id", "property_id", "event_name");



ALTER TABLE ONLY "public"."ga_sync_status"
    ADD CONSTRAINT "ga_sync_status_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ga_sync_status"
    ADD CONSTRAINT "ga_sync_status_workspace_id_property_id_key" UNIQUE ("workspace_id", "property_id");



ALTER TABLE ONLY "public"."grid_columns"
    ADD CONSTRAINT "grid_columns_grid_id_key_key" UNIQUE ("grid_id", "key");



ALTER TABLE ONLY "public"."grid_columns"
    ADD CONSTRAINT "grid_columns_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."grid_views"
    ADD CONSTRAINT "grid_views_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."grids"
    ADD CONSTRAINT "grids_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."grids"
    ADD CONSTRAINT "grids_workspace_id_key_key" UNIQUE ("workspace_id", "key");



ALTER TABLE ONLY "public"."gsc_branded_keywords"
    ADD CONSTRAINT "gsc_branded_keywords_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gsc_branded_keywords"
    ADD CONSTRAINT "gsc_branded_keywords_workspace_id_term_key" UNIQUE ("workspace_id", "term");



ALTER TABLE ONLY "public"."gsc_content_groups"
    ADD CONSTRAINT "gsc_content_groups_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gsc_content_groups"
    ADD CONSTRAINT "gsc_content_groups_workspace_id_name_key" UNIQUE ("workspace_id", "name");



ALTER TABLE ONLY "public"."gsc_indexing_daily"
    ADD CONSTRAINT "gsc_indexing_daily_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gsc_indexing_daily"
    ADD CONSTRAINT "gsc_indexing_daily_workspace_id_site_url_date_coverage_stat_key" UNIQUE ("workspace_id", "site_url", "date", "coverage_state");



ALTER TABLE ONLY "public"."gsc_pages"
    ADD CONSTRAINT "gsc_pages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gsc_site_configs"
    ADD CONSTRAINT "gsc_site_configs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gsc_site_configs"
    ADD CONSTRAINT "gsc_site_configs_workspace_id_site_url_key" UNIQUE ("workspace_id", "site_url");



ALTER TABLE ONLY "public"."gsc_sync_status"
    ADD CONSTRAINT "gsc_sync_status_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gsc_sync_status"
    ADD CONSTRAINT "gsc_sync_status_workspace_id_site_url_key" UNIQUE ("workspace_id", "site_url");



ALTER TABLE ONLY "public"."gsc_topic_clusters"
    ADD CONSTRAINT "gsc_topic_clusters_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gsc_topic_clusters"
    ADD CONSTRAINT "gsc_topic_clusters_workspace_id_name_key" UNIQUE ("workspace_id", "name");



ALTER TABLE ONLY "public"."install_pings"
    ADD CONSTRAINT "install_pings_pkey" PRIMARY KEY ("install_id");



ALTER TABLE ONLY "public"."install_update_contacts"
    ADD CONSTRAINT "install_update_contacts_pkey" PRIMARY KEY ("install_id");



ALTER TABLE ONLY "public"."instance_settings"
    ADD CONSTRAINT "instance_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."keyword_facts"
    ADD CONSTRAINT "keyword_facts_pkey" PRIMARY KEY ("keyword_norm", "country", "language");



ALTER TABLE ONLY "public"."lifecycle_email_log"
    ADD CONSTRAINT "lifecycle_email_log_pkey" PRIMARY KEY ("user_id", "email_type");



ALTER TABLE ONLY "public"."link_prospects"
    ADD CONSTRAINT "link_prospects_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."link_prospects"
    ADD CONSTRAINT "link_prospects_workspace_id_normalized_url_key" UNIQUE ("workspace_id", "normalized_url");



ALTER TABLE ONLY "public"."oauth_clients"
    ADD CONSTRAINT "oauth_clients_pkey" PRIMARY KEY ("server_id");



ALTER TABLE ONLY "public"."org_addon_subscriptions"
    ADD CONSTRAINT "org_addon_subscriptions_pkey" PRIMARY KEY ("polar_subscription_id");



ALTER TABLE ONLY "public"."org_limit_overrides"
    ADD CONSTRAINT "org_limit_overrides_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organization_members"
    ADD CONSTRAINT "organization_members_organization_id_user_id_key" UNIQUE ("organization_id", "user_id");



ALTER TABLE ONLY "public"."organization_members"
    ADD CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "organization_subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organization_trials"
    ADD CONSTRAINT "organization_trials_org_id_key" UNIQUE ("org_id");



ALTER TABLE ONLY "public"."organization_trials"
    ADD CONSTRAINT "organization_trials_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."outreach_inbox_secrets"
    ADD CONSTRAINT "outreach_inbox_secrets_pkey" PRIMARY KEY ("inbox_id");



ALTER TABLE ONLY "public"."outreach_inboxes"
    ADD CONSTRAINT "outreach_inboxes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."outreach_inboxes"
    ADD CONSTRAINT "outreach_inboxes_workspace_id_key" UNIQUE ("workspace_id");



ALTER TABLE ONLY "public"."outreach_messages"
    ADD CONSTRAINT "outreach_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."outreach_messages"
    ADD CONSTRAINT "outreach_messages_prospect_id_step_index_key" UNIQUE ("prospect_id", "step_index");



ALTER TABLE ONLY "public"."outreach_suppressions"
    ADD CONSTRAINT "outreach_suppressions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."outreach_suppressions"
    ADD CONSTRAINT "outreach_suppressions_workspace_id_value_key" UNIQUE ("workspace_id", "value");



ALTER TABLE ONLY "public"."page_content"
    ADD CONSTRAINT "page_content_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."page_content"
    ADD CONSTRAINT "page_content_workspace_id_normalized_url_key" UNIQUE ("workspace_id", "normalized_url");



ALTER TABLE ONLY "public"."page_outbound_links"
    ADD CONSTRAINT "page_outbound_links_pkey" PRIMARY KEY ("normalized_url");



ALTER TABLE ONLY "public"."perception_answers"
    ADD CONSTRAINT "perception_answers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."perception_claim_overrides"
    ADD CONSTRAINT "perception_claim_overrides_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."perception_groups"
    ADD CONSTRAINT "perception_groups_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."perception_prompts"
    ADD CONSTRAINT "perception_prompts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."perception_settings"
    ADD CONSTRAINT "perception_settings_pkey" PRIMARY KEY ("workspace_id");



ALTER TABLE ONLY "public"."perception_terms"
    ADD CONSTRAINT "perception_terms_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."polar_checkouts"
    ADD CONSTRAINT "polar_checkouts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."polar_checkouts"
    ADD CONSTRAINT "polar_checkouts_polar_checkout_id_key" UNIQUE ("polar_checkout_id");



ALTER TABLE ONLY "public"."polar_customers"
    ADD CONSTRAINT "polar_customers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."polar_customers"
    ADD CONSTRAINT "polar_customers_polar_customer_id_key" UNIQUE ("polar_customer_id");



ALTER TABLE ONLY "public"."polar_events"
    ADD CONSTRAINT "polar_events_event_id_key" UNIQUE ("event_id");



ALTER TABLE ONLY "public"."polar_events"
    ADD CONSTRAINT "polar_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."polar_orders"
    ADD CONSTRAINT "polar_orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."polar_orders"
    ADD CONSTRAINT "polar_orders_polar_order_id_key" UNIQUE ("polar_order_id");



ALTER TABLE ONLY "public"."polar_refunds"
    ADD CONSTRAINT "polar_refunds_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."polar_refunds"
    ADD CONSTRAINT "polar_refunds_polar_refund_id_key" UNIQUE ("polar_refund_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."prompt_tags"
    ADD CONSTRAINT "prompt_tags_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."record_agent_runs"
    ADD CONSTRAINT "record_agent_runs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."records"
    ADD CONSTRAINT "records_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."secrets"
    ADD CONSTRAINT "secrets_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."seo_coverage"
    ADD CONSTRAINT "seo_coverage_pkey" PRIMARY KEY ("kind", "subject", "market");



ALTER TABLE ONLY "public"."seo_research_searches"
    ADD CONSTRAINT "seo_research_searches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shared_reports"
    ADD CONSTRAINT "shared_reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shared_reports"
    ADD CONSTRAINT "shared_reports_share_token_key" UNIQUE ("share_token");



ALTER TABLE ONLY "public"."shopping_catalog_categories"
    ADD CONSTRAINT "shopping_catalog_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shopping_catalog_categories"
    ADD CONSTRAINT "shopping_catalog_categories_workspace_id_path_key" UNIQUE ("workspace_id", "path");



ALTER TABLE ONLY "public"."shopping_catalog_imports"
    ADD CONSTRAINT "shopping_catalog_imports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shopping_catalog_products"
    ADD CONSTRAINT "shopping_catalog_products_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shopping_catalog_products"
    ADD CONSTRAINT "shopping_catalog_products_workspace_id_source_external_key_key" UNIQUE ("workspace_id", "source", "external_key");



ALTER TABLE ONLY "public"."shopping_product_matches"
    ADD CONSTRAINT "shopping_product_matches_pkey" PRIMARY KEY ("workspace_id", "product_id");



ALTER TABLE ONLY "public"."shopping_products"
    ADD CONSTRAINT "shopping_products_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_health_crawls"
    ADD CONSTRAINT "site_health_crawls_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_health_evidence"
    ADD CONSTRAINT "site_health_evidence_pkey" PRIMARY KEY ("site_id", "source");



ALTER TABLE ONLY "public"."site_health_fixes"
    ADD CONSTRAINT "site_health_fixes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_health_issues"
    ADD CONSTRAINT "site_health_issues_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_health_issues"
    ADD CONSTRAINT "site_health_issues_site_id_check_id_signature_key" UNIQUE ("site_id", "check_id", "signature");



ALTER TABLE ONLY "public"."site_health_page_analyses"
    ADD CONSTRAINT "site_health_page_analyses_pkey" PRIMARY KEY ("crawl_id", "url_hash");



ALTER TABLE ONLY "public"."site_health_pinned_urls"
    ADD CONSTRAINT "site_health_pinned_urls_pkey" PRIMARY KEY ("site_id", "url");



ALTER TABLE ONLY "public"."site_health_sites"
    ADD CONSTRAINT "site_health_sites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_health_sites"
    ADD CONSTRAINT "site_health_sites_workspace_id_root_url_key" UNIQUE ("workspace_id", "root_url");



ALTER TABLE ONLY "public"."sitemap_configs"
    ADD CONSTRAINT "sitemap_configs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sitemap_configs"
    ADD CONSTRAINT "sitemap_configs_workspace_id_unique" UNIQUE ("workspace_id");



ALTER TABLE ONLY "public"."sitemap_sync_jobs"
    ADD CONSTRAINT "sitemap_sync_jobs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sitemap_urls"
    ADD CONSTRAINT "sitemap_urls_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sitemap_urls"
    ADD CONSTRAINT "sitemap_urls_sitemap_config_id_url_hash_key" UNIQUE ("sitemap_config_id", "url_hash");



ALTER TABLE ONLY "public"."skills"
    ADD CONSTRAINT "skills_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."skills"
    ADD CONSTRAINT "skills_workspace_id_slug_key" UNIQUE ("workspace_id", "slug");



ALTER TABLE ONLY "public"."social_listening_pending_snapshots"
    ADD CONSTRAINT "social_listening_pending_snapshots_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."social_listening_pending_snapshots"
    ADD CONSTRAINT "social_listening_pending_snapshots_snapshot_id_key" UNIQUE ("snapshot_id");



ALTER TABLE ONLY "public"."social_listening_serp_keywords"
    ADD CONSTRAINT "social_listening_serp_keywords_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."social_listening_thread_comments"
    ADD CONSTRAINT "social_listening_thread_comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."social_listening_thread_mentions"
    ADD CONSTRAINT "social_listening_thread_mentions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."social_listening_threads"
    ADD CONSTRAINT "social_listening_threads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."social_listening_tracked_keywords"
    ADD CONSTRAINT "social_listening_tracked_keywords_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."subscription_plan_base"
    ADD CONSTRAINT "subscription_plan_base_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."subscription_plan_base"
    ADD CONSTRAINT "subscription_plan_base_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."subscription_plan_prices"
    ADD CONSTRAINT "subscription_plan_prices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."subscription_plan_prices"
    ADD CONSTRAINT "subscription_plan_prices_plan_id_billing_period_key" UNIQUE ("plan_id", "billing_period");



ALTER TABLE ONLY "public"."subscription_plan_prices"
    ADD CONSTRAINT "subscription_plan_prices_polar_product_id_key" UNIQUE ("polar_product_id");



ALTER TABLE ONLY "public"."brand_profiles"
    ADD CONSTRAINT "unique_workspace_brand" UNIQUE ("workspace_id");



ALTER TABLE ONLY "public"."usage_feature_catalog"
    ADD CONSTRAINT "usage_feature_catalog_pkey" PRIMARY KEY ("feature");



ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "user_subscriptions_polar_subscription_id_key" UNIQUE ("polar_subscription_id");



ALTER TABLE ONLY "public"."workspace_agent_settings"
    ADD CONSTRAINT "workspace_agent_settings_pkey" PRIMARY KEY ("workspace_id", "agent_id");



ALTER TABLE ONLY "public"."workspace_brand_aliases"
    ADD CONSTRAINT "workspace_brand_aliases_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."workspace_brand_aliases"
    ADD CONSTRAINT "workspace_brand_aliases_workspace_id_alias_alias_type_key" UNIQUE ("workspace_id", "alias", "alias_type");



ALTER TABLE ONLY "public"."workspace_brands"
    ADD CONSTRAINT "workspace_brands_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."workspace_members"
    ADD CONSTRAINT "workspace_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."workspace_members"
    ADD CONSTRAINT "workspace_members_workspace_id_user_id_key" UNIQUE ("workspace_id", "user_id");



ALTER TABLE ONLY "public"."workspace_merchant_aliases"
    ADD CONSTRAINT "workspace_merchant_aliases_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."workspace_merchant_aliases"
    ADD CONSTRAINT "workspace_merchant_aliases_workspace_id_alias_alias_type_key" UNIQUE ("workspace_id", "alias", "alias_type");



ALTER TABLE ONLY "public"."workspace_merchants"
    ADD CONSTRAINT "workspace_merchants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."workspaces"
    ADD CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."workspaces"
    ADD CONSTRAINT "workspaces_slug_key" UNIQUE ("slug");



CREATE INDEX "admin_audit_log_created_at_idx" ON "public"."admin_audit_log" USING "btree" ("created_at" DESC);



CREATE INDEX "admin_audit_log_target_idx" ON "public"."admin_audit_log" USING "btree" ("target_user_id", "created_at" DESC);



CREATE INDEX "agent_results_expires" ON "public"."agent_results" USING "btree" ("expires_at");



CREATE INDEX "agent_results_owner_created" ON "public"."agent_results" USING "btree" ("workspace_id", "principal", "created_at" DESC);



CREATE UNIQUE INDEX "agent_threads_external_thread_uniq" ON "public"."agent_threads" USING "btree" ("workspace_id", "external_thread_id") WHERE ("external_thread_id" IS NOT NULL);



CREATE INDEX "agent_threads_parent_idx" ON "public"."agent_threads" USING "btree" ("parent_thread_id") WHERE ("parent_thread_id" IS NOT NULL);



CREATE INDEX "agent_threads_queued_idx" ON "public"."agent_threads" USING "btree" ("workspace_id", "created_at") WHERE ("status" = 'queued'::"text");



CREATE INDEX "agent_threads_record_idx" ON "public"."agent_threads" USING "btree" ("record_id") WHERE ("record_id" IS NOT NULL);



CREATE INDEX "agent_threads_workspace_activity_idx" ON "public"."agent_threads" USING "btree" ("workspace_id", "last_activity_at" DESC);



CREATE INDEX "agent_tool_calls_created_idx" ON "public"."agent_tool_calls" USING "btree" ("created_at");



CREATE INDEX "agent_tool_calls_run_idx" ON "public"."agent_tool_calls" USING "btree" ("run_id", "created_at" DESC);



CREATE INDEX "ai_platform_grants_org_idx" ON "public"."ai_platform_grants" USING "btree" ("org_id");



CREATE INDEX "api_audit_log_created_idx" ON "public"."api_audit_log" USING "btree" ("created_at");



CREATE INDEX "api_audit_log_org_time_idx" ON "public"."api_audit_log" USING "btree" ("organization_id", "created_at" DESC);



CREATE INDEX "api_audit_log_workspace_created_idx" ON "public"."api_audit_log" USING "btree" ("workspace_id", "created_at" DESC);



CREATE UNIQUE INDEX "api_keys_key_hash_uidx" ON "public"."api_keys" USING "btree" ("key_hash");



CREATE INDEX "api_keys_org_active_idx" ON "public"."api_keys" USING "btree" ("organization_id") WHERE ("revoked_at" IS NULL);



CREATE INDEX "api_usage_daily_org_day_idx" ON "public"."api_usage_daily" USING "btree" ("organization_id", "day");



CREATE UNIQUE INDEX "api_usage_daily_uidx" ON "public"."api_usage_daily" USING "btree" ("organization_id", "day", "route", "surface", COALESCE("workspace_id", '00000000-0000-0000-0000-000000000000'::"uuid"), COALESCE("api_key_id", '00000000-0000-0000-0000-000000000000'::"uuid"));



CREATE INDEX "brain_file_chunks_embedding_idx" ON "public"."brain_file_chunks" USING "hnsw" ("embedding" "extensions"."vector_cosine_ops");



CREATE INDEX "brain_file_chunks_file_idx" ON "public"."brain_file_chunks" USING "btree" ("file_id");



CREATE INDEX "brain_file_chunks_fts_idx" ON "public"."brain_file_chunks" USING "gin" ("fts");



CREATE INDEX "brain_files_workspace_idx" ON "public"."brain_files" USING "btree" ("workspace_id", "created_at" DESC);



CREATE UNIQUE INDEX "brain_groups_name_uq" ON "public"."brain_groups" USING "btree" ("workspace_id", "section", "lower"("name"));



CREATE INDEX "brain_items_embedding_idx" ON "public"."brain_items" USING "hnsw" ("embedding" "extensions"."vector_cosine_ops");



CREATE INDEX "brain_items_fts_idx" ON "public"."brain_items" USING "gin" ("fts");



CREATE INDEX "brain_items_group_idx" ON "public"."brain_items" USING "btree" ("group_id") WHERE ("group_id" IS NOT NULL);



CREATE INDEX "brain_items_live_idx" ON "public"."brain_items" USING "btree" ("workspace_id", "section", "sort", "created_at") WHERE (("superseded_by" IS NULL) AND ("scope" = 'workspace'::"text"));



CREATE INDEX "brain_items_personal_idx" ON "public"."brain_items" USING "btree" ("workspace_id", "user_id") WHERE (("superseded_by" IS NULL) AND ("scope" = 'personal'::"text"));



CREATE INDEX "brain_items_review_idx" ON "public"."brain_items" USING "btree" ("workspace_id") WHERE ("status" = 'review'::"text");



CREATE INDEX "canvases_thread_idx" ON "public"."canvases" USING "btree" ("thread_id") WHERE ("thread_id" IS NOT NULL);



CREATE INDEX "canvases_workspace_idx" ON "public"."canvases" USING "btree" ("workspace_id", "updated_at" DESC);



CREATE INDEX "chat_state_cache_expires_idx" ON "public"."chat_state_cache" USING "btree" ("expires_at");



CREATE INDEX "chat_state_lists_expires_idx" ON "public"."chat_state_lists" USING "btree" ("expires_at");



CREATE INDEX "chat_state_locks_expires_idx" ON "public"."chat_state_locks" USING "btree" ("expires_at");



CREATE INDEX "chat_state_queues_expires_idx" ON "public"."chat_state_queues" USING "btree" ("expires_at");



CREATE INDEX "cms_mappings_connection_idx" ON "public"."cms_mappings" USING "btree" ("connection_id");



CREATE INDEX "cms_mappings_workspace_idx" ON "public"."cms_mappings" USING "btree" ("workspace_id");



CREATE INDEX "comments_canvas_idx" ON "public"."comments" USING "btree" ("canvas_id", "thread_id", "created_at") WHERE ("canvas_id" IS NOT NULL);



CREATE INDEX "comments_document_idx" ON "public"."comments" USING "btree" ("document_id", "thread_id", "created_at");



CREATE INDEX "comments_mentions_idx" ON "public"."comments" USING "gin" ("mentions");



CREATE INDEX "comments_open_idx" ON "public"."comments" USING "btree" ("document_id") WHERE ("status" = 'open'::"text");



CREATE INDEX "connections_is_active_idx" ON "public"."connections" USING "btree" ("is_active");



CREATE INDEX "connections_mcp_idx" ON "public"."connections" USING "btree" ("tools_synced_at") WHERE ("transport" = 'mcp'::"text");



CREATE INDEX "connections_owner_user_idx" ON "public"."connections" USING "btree" ("owner_user_id") WHERE ("owner_user_id" IS NOT NULL);



CREATE INDEX "connections_provider_idx" ON "public"."connections" USING "btree" ("provider");



CREATE UNIQUE INDEX "connections_provider_workspace_owner_unique" ON "public"."connections" USING "btree" ("provider", "workspace_id", "owner_key");



CREATE INDEX "connections_secret_id_idx" ON "public"."connections" USING "btree" ("secret_id");



CREATE INDEX "connections_unhealthy_idx" ON "public"."connections" USING "btree" ("workspace_id") WHERE ("status" <> 'active'::"text");



CREATE INDEX "connections_wordpress_key_id_idx" ON "public"."connections" USING "btree" ((("config" ->> 'keyId'::"text"))) WHERE ("provider" = 'wordpress'::"text");



CREATE INDEX "connections_workspace_id_idx" ON "public"."connections" USING "btree" ("workspace_id");



CREATE INDEX "edge_rules_live_idx" ON "public"."edge_rules" USING "btree" ("workspace_id", "host") WHERE "active";



CREATE UNIQUE INDEX "edge_rules_one_live_idx" ON "public"."edge_rules" USING "btree" ("workspace_id", "host", "kind", "path", COALESCE(("value" ->> 'field'::"text"), ''::"text"), COALESCE(("value" ->> 'name'::"text"), ''::"text")) WHERE "active";



CREATE INDEX "grid_columns_grid_idx" ON "public"."grid_columns" USING "btree" ("grid_id", "position");



CREATE INDEX "grid_views_grid_idx" ON "public"."grid_views" USING "btree" ("grid_id", "position");



CREATE INDEX "grids_ws_idx" ON "public"."grids" USING "btree" ("workspace_id");



CREATE INDEX "gsc_pages_ws_inspected" ON "public"."gsc_pages" USING "btree" ("workspace_id", "last_inspected_at");



CREATE INDEX "gsc_pages_ws_site_cov" ON "public"."gsc_pages" USING "btree" ("workspace_id", "site_url", "coverage_state");



CREATE UNIQUE INDEX "gsc_pages_ws_url_uniq" ON "public"."gsc_pages" USING "btree" ("workspace_id", "page_url");



CREATE UNIQUE INDEX "gsc_site_configs_unique_ws" ON "public"."gsc_site_configs" USING "btree" ("workspace_id");



CREATE INDEX "idx_agent_messages_thread" ON "public"."agent_messages" USING "btree" ("thread_id", "created_at");



CREATE INDEX "idx_agent_messages_workspace_id" ON "public"."agent_messages" USING "btree" ("workspace_id");



CREATE INDEX "idx_agent_results_organization_id" ON "public"."agent_results" USING "btree" ("organization_id");



CREATE INDEX "idx_agent_run_sources_created" ON "public"."agent_run_sources" USING "btree" ("created_at");



CREATE INDEX "idx_agent_run_sources_run_host" ON "public"."agent_run_sources" USING "btree" ("run_id", "host");



CREATE INDEX "idx_agent_run_sources_workspace_id" ON "public"."agent_run_sources" USING "btree" ("workspace_id");



CREATE INDEX "idx_agent_threads_agent_id" ON "public"."agent_threads" USING "btree" ("agent_id") WHERE ("agent_id" IS NOT NULL);



CREATE INDEX "idx_agent_threads_task" ON "public"."agent_threads" USING "btree" ("task_id");



CREATE INDEX "idx_agent_threads_trigger_id" ON "public"."agent_threads" USING "btree" ("trigger_id");



CREATE INDEX "idx_agent_threads_ws_agent" ON "public"."agent_threads" USING "btree" ("workspace_id", "agent_id", "last_activity_at" DESC);



CREATE INDEX "idx_agent_tool_calls_workspace_id" ON "public"."agent_tool_calls" USING "btree" ("workspace_id");



CREATE INDEX "idx_agent_triggers_agent" ON "public"."agent_triggers" USING "btree" ("workspace_id", "agent_id");



CREATE INDEX "idx_agent_triggers_agent_id" ON "public"."agent_triggers" USING "btree" ("agent_id");



CREATE INDEX "idx_agent_triggers_due" ON "public"."agent_triggers" USING "btree" ("enabled", "next_run_at") WHERE ("type" = 'schedule'::"text");



CREATE UNIQUE INDEX "idx_agent_triggers_one_per_grid_column" ON "public"."agent_triggers" USING "btree" ("grid_column_id") WHERE ("grid_column_id" IS NOT NULL);



CREATE INDEX "idx_ai_dlq_category" ON "public"."ai_prompt_execution_dlq" USING "btree" ("failure_category", "status");



CREATE INDEX "idx_ai_dlq_prompt" ON "public"."ai_prompt_execution_dlq" USING "btree" ("prompt_id");



CREATE INDEX "idx_ai_dlq_status" ON "public"."ai_prompt_execution_dlq" USING "btree" ("status", "added_to_dlq_at" DESC);



CREATE INDEX "idx_ai_dlq_workspace" ON "public"."ai_prompt_execution_dlq" USING "btree" ("workspace_id", "added_to_dlq_at" DESC);



CREATE INDEX "idx_ai_executions_dashboard" ON "public"."ai_prompt_executions" USING "btree" ("workspace_id", "topic_id", "model", "executed_at" DESC) WHERE ("status" = 'completed'::"text");



CREATE INDEX "idx_ai_executions_model" ON "public"."ai_prompt_executions" USING "btree" ("model", "executed_at" DESC);



CREATE INDEX "idx_ai_executions_prompt_model" ON "public"."ai_prompt_executions" USING "btree" ("prompt_id", "model", "executed_at" DESC);



CREATE INDEX "idx_ai_executions_status" ON "public"."ai_prompt_executions" USING "btree" ("status") WHERE ("status" <> 'completed'::"text");



CREATE INDEX "idx_ai_prompt_execution_dlq_topic_id" ON "public"."ai_prompt_execution_dlq" USING "btree" ("topic_id");



CREATE INDEX "idx_ai_prompt_executions_prompt_date" ON "public"."ai_prompt_executions" USING "btree" ("prompt_id", "executed_at" DESC, "workspace_id", "status") WHERE ("status" = 'completed'::"text");



CREATE INDEX "idx_ai_prompt_executions_prompt_fk" ON "public"."ai_prompt_executions" USING "btree" ("prompt_id") WHERE ("prompt_id" IS NOT NULL);



CREATE INDEX "idx_ai_prompt_executions_total_mentions" ON "public"."ai_prompt_executions" USING "btree" ("total_brand_mentions") WHERE ("status" = 'completed'::"text");



CREATE INDEX "idx_ai_prompt_executions_workspace" ON "public"."ai_prompt_executions" USING "btree" ("workspace_id");



CREATE INDEX "idx_ai_prompts_auto_paused" ON "public"."ai_prompts" USING "btree" ("auto_paused", "pause_reason") WHERE ("auto_paused" = true);



CREATE INDEX "idx_ai_prompts_intent_pending" ON "public"."ai_prompts" USING "btree" ("workspace_id") WHERE (("intent" IS NULL) AND ("intent_source" = 'auto'::"text"));



CREATE INDEX "idx_ai_prompts_last_executed" ON "public"."ai_prompts" USING "btree" ("last_executed_at" DESC);



CREATE INDEX "idx_ai_prompts_topic_id" ON "public"."ai_prompts" USING "btree" ("topic_id");



CREATE UNIQUE INDEX "idx_ai_prompts_unique_per_country" ON "public"."ai_prompts" USING "btree" ("topic_id", "prompt_text", "country");



COMMENT ON INDEX "public"."idx_ai_prompts_unique_per_country" IS 'Ensures same prompt text can exist multiple times with different countries (e.g., "What is ABC?" for US and IN are separate entries)';



CREATE INDEX "idx_ai_prompts_workspace_id" ON "public"."ai_prompts" USING "btree" ("workspace_id");



CREATE INDEX "idx_ai_shopping_results_execution" ON "public"."ai_shopping_results" USING "btree" ("execution_id");



CREATE INDEX "idx_ai_shopping_results_ws_brand" ON "public"."ai_shopping_results" USING "btree" ("workspace_id", "brand_id");



CREATE INDEX "idx_ai_shopping_results_ws_product" ON "public"."ai_shopping_results" USING "btree" ("workspace_id", "product_id");



CREATE INDEX "idx_ai_topics_enabled" ON "public"."ai_topics" USING "btree" ("enabled") WHERE ("enabled" = true);



CREATE INDEX "idx_ai_topics_workspace_id" ON "public"."ai_topics" USING "btree" ("workspace_id");



CREATE INDEX "idx_ai_usage_log_model" ON "public"."usage_events" USING "btree" ("model", "created_at" DESC);



CREATE INDEX "idx_ai_usage_log_org_workspace_time" ON "public"."usage_events" USING "btree" ("organization_id", "workspace_id", "created_at" DESC);



CREATE INDEX "idx_ai_usage_log_user_id" ON "public"."usage_events" USING "btree" ("user_id", "created_at" DESC) WHERE ("user_id" IS NOT NULL);



CREATE INDEX "idx_api_audit_log_api_key_id" ON "public"."api_audit_log" USING "btree" ("api_key_id");



CREATE INDEX "idx_api_audit_log_user_id" ON "public"."api_audit_log" USING "btree" ("user_id");



CREATE INDEX "idx_api_keys_created_by" ON "public"."api_keys" USING "btree" ("created_by");



CREATE INDEX "idx_api_usage_daily_api_key_id" ON "public"."api_usage_daily" USING "btree" ("api_key_id");



CREATE INDEX "idx_api_usage_daily_workspace_id" ON "public"."api_usage_daily" USING "btree" ("workspace_id");



CREATE INDEX "idx_backlink_scan_runs_recent" ON "public"."backlink_scan_runs" USING "btree" ("workspace_id", "source", "ran_at" DESC);



CREATE INDEX "idx_backlink_settings_updated_by" ON "public"."backlink_settings" USING "btree" ("updated_by");



CREATE INDEX "idx_bing_pages_ws_site" ON "public"."bing_pages" USING "btree" ("workspace_id", "site_url");



CREATE INDEX "idx_bing_site_configs_workspace" ON "public"."bing_site_configs" USING "btree" ("workspace_id");



CREATE INDEX "idx_bing_sync_status_workspace" ON "public"."bing_sync_status" USING "btree" ("workspace_id");



CREATE INDEX "idx_brain_file_chunks_workspace_id" ON "public"."brain_file_chunks" USING "btree" ("workspace_id");



CREATE INDEX "idx_brain_items_conflicts_with" ON "public"."brain_items" USING "btree" ("conflicts_with");



CREATE INDEX "idx_brain_items_superseded_by" ON "public"."brain_items" USING "btree" ("superseded_by");



CREATE INDEX "idx_brand_aliases_brand" ON "public"."workspace_brand_aliases" USING "btree" ("brand_id");



CREATE INDEX "idx_canvas_versions_workspace_id" ON "public"."canvas_versions" USING "btree" ("workspace_id");



CREATE INDEX "idx_canvases_agent_id" ON "public"."canvases" USING "btree" ("agent_id");



CREATE INDEX "idx_catalog_categories_parent" ON "public"."shopping_catalog_categories" USING "btree" ("parent_id");



CREATE INDEX "idx_catalog_imports_ws" ON "public"."shopping_catalog_imports" USING "btree" ("workspace_id", "created_at" DESC);



CREATE INDEX "idx_catalog_products_categories" ON "public"."shopping_catalog_products" USING "gin" ("category_ids");



CREATE INDEX "idx_catalog_products_url" ON "public"."shopping_catalog_products" USING "btree" ("workspace_id", "url_key");



CREATE INDEX "idx_catalog_products_ws" ON "public"."shopping_catalog_products" USING "btree" ("workspace_id") WHERE "is_active";



CREATE INDEX "idx_citation_page_links_page" ON "public"."citation_page_links" USING "btree" ("page_id");



CREATE INDEX "idx_citation_pages_domain" ON "public"."citation_pages" USING "btree" ("domain");



CREATE INDEX "idx_citation_pages_fetch_expires" ON "public"."citation_pages" USING "btree" ("fetch_expires_at") WHERE ("scrape_status" = 'success'::"text");



CREATE INDEX "idx_citation_pages_status" ON "public"."citation_pages" USING "btree" ("scrape_status");



CREATE INDEX "idx_cms_mappings_created_by" ON "public"."cms_mappings" USING "btree" ("created_by");



CREATE INDEX "idx_cms_publish_logs_action" ON "public"."cms_publish_logs" USING "btree" ("action", "created_at" DESC);



CREATE INDEX "idx_cms_publish_logs_connection" ON "public"."cms_publish_logs" USING "btree" ("connection_id", "created_at" DESC);



CREATE INDEX "idx_cms_publish_logs_platform" ON "public"."cms_publish_logs" USING "btree" ("platform", "created_at" DESC);



CREATE INDEX "idx_cms_publish_logs_platform_item" ON "public"."cms_publish_logs" USING "btree" ("platform", "platform_item_id");



CREATE INDEX "idx_cms_publish_logs_workspace" ON "public"."cms_publish_logs" USING "btree" ("workspace_id", "created_at" DESC);



CREATE INDEX "idx_comments_author_id" ON "public"."comments" USING "btree" ("author_id");



CREATE INDEX "idx_comments_resolved_by" ON "public"."comments" USING "btree" ("resolved_by");



CREATE INDEX "idx_comments_workspace_id" ON "public"."comments" USING "btree" ("workspace_id");



CREATE INDEX "idx_connections_connected_by" ON "public"."connections" USING "btree" ("connected_by");



CREATE INDEX "idx_connections_integration_type" ON "public"."connections" USING "btree" ("integration_type");



CREATE INDEX "idx_connections_workspace_provider" ON "public"."connections" USING "btree" ("workspace_id", "provider");



CREATE UNIQUE INDEX "idx_content_briefs_key" ON "public"."content_briefs" USING "btree" ("workspace_id", "normalized_keyword", "language", "country");



CREATE INDEX "idx_content_briefs_workspace" ON "public"."content_briefs" USING "btree" ("workspace_id");



CREATE INDEX "idx_content_idea_runs_ws" ON "public"."content_idea_runs" USING "btree" ("workspace_id", "created_at" DESC);



CREATE INDEX "idx_content_ideas_record" ON "public"."content_ideas" USING "btree" ("record_id") WHERE ("record_id" IS NOT NULL);



CREATE INDEX "idx_content_ideas_run" ON "public"."content_ideas" USING "btree" ("run_id", "rank");



CREATE INDEX "idx_content_ideas_ws_created" ON "public"."content_ideas" USING "btree" ("workspace_id", "created_at" DESC);



CREATE INDEX "idx_content_ideas_ws_kw" ON "public"."content_ideas" USING "btree" ("workspace_id", "keyword_norm");



CREATE INDEX "idx_content_pages_embed_queue" ON "public"."content_pages" USING "btree" ("workspace_id", "embedded_at" NULLS FIRST);



CREATE INDEX "idx_content_pages_title_queue" ON "public"."content_pages" USING "btree" ("workspace_id", "harvest_after" NULLS FIRST) WHERE ("depth" = 'listed'::"text");



CREATE INDEX "idx_content_pages_ws_crawled" ON "public"."content_pages" USING "btree" ("workspace_id", "last_crawled_at" NULLS FIRST);



CREATE INDEX "idx_content_pages_ws_depth" ON "public"."content_pages" USING "btree" ("workspace_id", "depth");



CREATE INDEX "idx_credit_grants_org" ON "public"."credit_grants" USING "btree" ("organization_id", "expires_at");



CREATE INDEX "idx_credit_holds_sweep" ON "public"."credit_holds" USING "btree" ("expires_at") WHERE ("state" = 'open'::"text");



CREATE INDEX "idx_credit_ledger_grant_id" ON "public"."credit_ledger" USING "btree" ("grant_id") WHERE ("grant_id" IS NOT NULL);



CREATE INDEX "idx_credit_ledger_org_time" ON "public"."credit_ledger" USING "btree" ("organization_id", "created_at" DESC);



CREATE INDEX "idx_credit_ledger_run" ON "public"."credit_ledger" USING "btree" ("run_id") WHERE ("run_id" IS NOT NULL);



CREATE INDEX "idx_credit_ledger_ws_time" ON "public"."credit_ledger" USING "btree" ("workspace_id", "created_at" DESC);



CREATE INDEX "idx_dfs_cache_expires" ON "public"."dataforseo_cache" USING "btree" ("expires_at");



CREATE INDEX "idx_documents_brief_id" ON "public"."documents" USING "btree" ("brief_id");



CREATE UNIQUE INDEX "idx_documents_task" ON "public"."documents" USING "btree" ("task_id");



CREATE INDEX "idx_documents_workspace" ON "public"."documents" USING "btree" ("workspace_id");



CREATE INDEX "idx_domain_authority_expires" ON "public"."domain_authority" USING "btree" ("expires_at");



CREATE INDEX "idx_domain_contacts_expires" ON "public"."domain_contacts" USING "btree" ("expires_at");



CREATE INDEX "idx_domain_contacts_provider" ON "public"."domain_contacts" USING "btree" ("provider") WHERE ("provider" IS NOT NULL);



CREATE INDEX "idx_edge_rules_fix_id" ON "public"."edge_rules" USING "btree" ("fix_id");



CREATE INDEX "idx_edge_rules_site_id" ON "public"."edge_rules" USING "btree" ("site_id");



CREATE INDEX "idx_email_preferences_unsubscribed" ON "public"."email_preferences" USING "btree" ("unsubscribed_at") WHERE ("unsubscribed_at" IS NOT NULL);



CREATE INDEX "idx_email_preferences_user_id" ON "public"."email_preferences" USING "btree" ("user_id");



CREATE INDEX "idx_email_preferences_workspace_id" ON "public"."email_preferences" USING "btree" ("workspace_id");



CREATE INDEX "idx_executions_analytics" ON "public"."ai_prompt_executions" USING "btree" ("workspace_id", "executed_at" DESC, "model", "topic_id") WHERE ("status" = 'completed'::"text");



CREATE INDEX "idx_executions_id_model_status" ON "public"."ai_prompt_executions" USING "btree" ("id", "model", "status") WHERE ("status" = 'completed'::"text");



CREATE INDEX "idx_executions_topic_date_model" ON "public"."ai_prompt_executions" USING "btree" ("topic_id", "executed_at", "model");



CREATE INDEX "idx_executions_workspace_model_completed" ON "public"."ai_prompt_executions" USING "btree" ("workspace_id", "model", "executed_at" DESC) WHERE ("status" = 'completed'::"text");



CREATE INDEX "idx_executions_workspace_prompt_model_date" ON "public"."ai_prompt_executions" USING "btree" ("workspace_id", "prompt_id", "model", "executed_at" DESC) WHERE ("status" = 'completed'::"text");



COMMENT ON INDEX "public"."idx_executions_workspace_prompt_model_date" IS 'Speeds up prompt-level execution queries';



CREATE INDEX "idx_ga_conversion_events_active" ON "public"."ga_property_conversion_events" USING "btree" ("workspace_id", "property_id", "is_active") WHERE ("is_active" = true);



CREATE INDEX "idx_ga_conversion_events_workspace_property" ON "public"."ga_property_conversion_events" USING "btree" ("workspace_id", "property_id");



CREATE INDEX "idx_ga_property_conversion_events_connection_id" ON "public"."ga_property_conversion_events" USING "btree" ("connection_id");



CREATE INDEX "idx_ga_sync_status_connection_id" ON "public"."ga_sync_status" USING "btree" ("connection_id");



CREATE INDEX "idx_grid_views_created_by" ON "public"."grid_views" USING "btree" ("created_by");



CREATE INDEX "idx_grids_created_by" ON "public"."grids" USING "btree" ("created_by");



CREATE INDEX "idx_gsc_branded_ws" ON "public"."gsc_branded_keywords" USING "btree" ("workspace_id");



CREATE INDEX "idx_gsc_clusters_ws" ON "public"."gsc_topic_clusters" USING "btree" ("workspace_id");



CREATE INDEX "idx_gsc_content_groups_ws" ON "public"."gsc_content_groups" USING "btree" ("workspace_id");



CREATE INDEX "idx_gsc_indexing_daily_ws_date" ON "public"."gsc_indexing_daily" USING "btree" ("workspace_id", "site_url", "date");



CREATE INDEX "idx_gsc_site_configs_connection_id" ON "public"."gsc_site_configs" USING "btree" ("connection_id");



CREATE INDEX "idx_gsc_sync_status_connection_id" ON "public"."gsc_sync_status" USING "btree" ("connection_id");



CREATE INDEX "idx_gsc_sync_status_workspace" ON "public"."gsc_sync_status" USING "btree" ("workspace_id");



CREATE INDEX "idx_instance_settings_owner_user_id" ON "public"."instance_settings" USING "btree" ("owner_user_id");



CREATE INDEX "idx_keyword_facts_expires" ON "public"."keyword_facts" USING "btree" ("expires_at");



CREATE INDEX "idx_keyword_facts_market_volume" ON "public"."keyword_facts" USING "btree" ("country", "language", "volume" DESC NULLS LAST);



CREATE INDEX "idx_lifecycle_email_log_sent_at" ON "public"."lifecycle_email_log" USING "btree" ("sent_at");



CREATE INDEX "idx_link_prospects_domain" ON "public"."link_prospects" USING "btree" ("workspace_id", "domain");



CREATE INDEX "idx_link_prospects_live_check" ON "public"."link_prospects" USING "btree" ("link_checked_at") WHERE ("status" = ANY (ARRAY['contacted'::"text", 'replied'::"text"]));



CREATE INDEX "idx_link_prospects_queue" ON "public"."link_prospects" USING "btree" ("workspace_id", "status", "score" DESC);



CREATE INDEX "idx_merchant_aliases_merchant" ON "public"."workspace_merchant_aliases" USING "btree" ("merchant_id");



CREATE INDEX "idx_org_addon_subscriptions_org" ON "public"."org_addon_subscriptions" USING "btree" ("org_id", "addon");



CREATE INDEX "idx_org_limit_overrides_org" ON "public"."org_limit_overrides" USING "btree" ("org_id");



CREATE INDEX "idx_org_members_email" ON "public"."organization_members" USING "btree" ("email") WHERE ("status" = 'pending'::"text");



CREATE INDEX "idx_org_members_status" ON "public"."organization_members" USING "btree" ("status");



CREATE INDEX "idx_org_members_user_id" ON "public"."organization_members" USING "btree" ("user_id");



CREATE INDEX "idx_organization_members_invited_by_user_id" ON "public"."organization_members" USING "btree" ("invited_by_user_id");



CREATE INDEX "idx_organization_subscriptions_plan_id" ON "public"."organization_subscriptions" USING "btree" ("plan_id");



CREATE INDEX "idx_organization_subscriptions_previous_plan_id" ON "public"."organization_subscriptions" USING "btree" ("previous_plan_id");



CREATE INDEX "idx_organization_subscriptions_user_id" ON "public"."organization_subscriptions" USING "btree" ("user_id");



CREATE INDEX "idx_organization_trials_expiration" ON "public"."organization_trials" USING "btree" ("trial_ends_at", "is_active") WHERE ("is_active" = true);



CREATE INDEX "idx_organizations_created_by" ON "public"."organizations" USING "btree" ("created_by");



CREATE INDEX "idx_organizations_discovery_source" ON "public"."organizations" USING "btree" ("discovery_source") WHERE ("discovery_source" IS NOT NULL);



CREATE INDEX "idx_organizations_onboarding_complete" ON "public"."organizations" USING "btree" ("ai_onboarding_complete") WHERE ("ai_onboarding_complete" = false);



CREATE INDEX "idx_outreach_inboxes_created_by" ON "public"."outreach_inboxes" USING "btree" ("created_by");



CREATE INDEX "idx_outreach_inboxes_next_poll" ON "public"."outreach_inboxes" USING "btree" ("next_poll_at") WHERE ("status" = 'active'::"text");



CREATE INDEX "idx_outreach_messages_awaiting_followup" ON "public"."outreach_messages" USING "btree" ("sent_at") WHERE (("status" = 'sent'::"text") AND ("step_index" = 0) AND ("replied_at" IS NULL));



CREATE INDEX "idx_outreach_messages_due" ON "public"."outreach_messages" USING "btree" ("scheduled_at") WHERE ("status" = 'queued'::"text");



CREATE INDEX "idx_outreach_messages_message_id" ON "public"."outreach_messages" USING "btree" ("message_id");



CREATE INDEX "idx_outreach_messages_prospect" ON "public"."outreach_messages" USING "btree" ("prospect_id");



CREATE INDEX "idx_outreach_messages_queued" ON "public"."outreach_messages" USING "btree" ("inbox_id", "created_at") WHERE ("status" = 'queued'::"text");



CREATE INDEX "idx_outreach_messages_sent_today" ON "public"."outreach_messages" USING "btree" ("inbox_id", "sent_at") WHERE ("sent_at" IS NOT NULL);



CREATE INDEX "idx_outreach_messages_workspace" ON "public"."outreach_messages" USING "btree" ("workspace_id", "status");



CREATE INDEX "idx_page_outbound_links_expires" ON "public"."page_outbound_links" USING "btree" ("expires_at");



CREATE INDEX "idx_perception_claim_overrides_fact_id" ON "public"."perception_claim_overrides" USING "btree" ("fact_id");



CREATE INDEX "idx_perception_prompts_fact_id" ON "public"."perception_prompts" USING "btree" ("fact_id");



CREATE INDEX "idx_perception_prompts_group_id" ON "public"."perception_prompts" USING "btree" ("group_id");



CREATE INDEX "idx_perception_prompts_rival_brand_id" ON "public"."perception_prompts" USING "btree" ("rival_brand_id");



CREATE INDEX "idx_perception_prompts_subject_brand_id" ON "public"."perception_prompts" USING "btree" ("subject_brand_id");



CREATE INDEX "idx_polar_checkouts_org_id" ON "public"."polar_checkouts" USING "btree" ("organization_id");



CREATE INDEX "idx_polar_checkouts_status" ON "public"."polar_checkouts" USING "btree" ("status");



CREATE INDEX "idx_polar_checkouts_user_id" ON "public"."polar_checkouts" USING "btree" ("user_id");



CREATE INDEX "idx_polar_checkouts_workspace_id" ON "public"."polar_checkouts" USING "btree" ("workspace_id");



CREATE INDEX "idx_polar_customers_email" ON "public"."polar_customers" USING "btree" ("email");



CREATE INDEX "idx_polar_customers_org_id" ON "public"."polar_customers" USING "btree" ("organization_id");



CREATE INDEX "idx_polar_customers_workspace_id" ON "public"."polar_customers" USING "btree" ("workspace_id");



CREATE INDEX "idx_polar_events_event_type" ON "public"."polar_events" USING "btree" ("event_type");



CREATE INDEX "idx_polar_events_processed_at" ON "public"."polar_events" USING "btree" ("processed_at") WHERE ("processed_at" IS NULL);



CREATE INDEX "idx_polar_events_received_at" ON "public"."polar_events" USING "btree" ("received_at" DESC);



CREATE INDEX "idx_polar_orders_customer_id" ON "public"."polar_orders" USING "btree" ("polar_customer_id");



CREATE INDEX "idx_polar_orders_org_id" ON "public"."polar_orders" USING "btree" ("organization_id");



CREATE INDEX "idx_polar_orders_status" ON "public"."polar_orders" USING "btree" ("status");



CREATE INDEX "idx_polar_orders_workspace_id" ON "public"."polar_orders" USING "btree" ("workspace_id");



CREATE INDEX "idx_polar_refunds_order_id" ON "public"."polar_refunds" USING "btree" ("polar_order_id");



CREATE INDEX "idx_polar_refunds_organization_id" ON "public"."polar_refunds" USING "btree" ("organization_id");



CREATE INDEX "idx_polar_refunds_subscription_id" ON "public"."polar_refunds" USING "btree" ("polar_subscription_id");



CREATE INDEX "idx_product_matches_canonical" ON "public"."shopping_product_matches" USING "btree" ("workspace_id", "canonical_id");



CREATE INDEX "idx_prompts_next_run_enabled" ON "public"."ai_prompts" USING "btree" ("next_run_at", "enabled") WHERE ("enabled" = true);



CREATE INDEX "idx_prompts_priority" ON "public"."ai_prompts" USING "btree" ("priority", "next_run_at") WHERE ("enabled" = true);



CREATE INDEX "idx_record_agent_runs_agent_id" ON "public"."record_agent_runs" USING "btree" ("agent_id");



CREATE INDEX "idx_record_agent_runs_workspace_id" ON "public"."record_agent_runs" USING "btree" ("workspace_id");



CREATE INDEX "idx_records_created_by" ON "public"."records" USING "btree" ("created_by");



CREATE INDEX "idx_secrets_created_by" ON "public"."secrets" USING "btree" ("created_by");



CREATE INDEX "idx_seo_research_searches_user_id" ON "public"."seo_research_searches" USING "btree" ("user_id");



CREATE INDEX "idx_shared_reports_created_by" ON "public"."shared_reports" USING "btree" ("created_by");



CREATE INDEX "idx_shared_reports_organization_id" ON "public"."shared_reports" USING "btree" ("organization_id");



CREATE INDEX "idx_shared_reports_primary_brand_id" ON "public"."shared_reports" USING "btree" ("primary_brand_id");



CREATE INDEX "idx_shared_reports_workspace_id" ON "public"."shared_reports" USING "btree" ("workspace_id");



CREATE INDEX "idx_shopping_catalog_products_brand_id" ON "public"."shopping_catalog_products" USING "btree" ("brand_id");



CREATE INDEX "idx_shopping_products_brand_id" ON "public"."shopping_products" USING "btree" ("brand_id");



CREATE INDEX "idx_shopping_products_ws_brand" ON "public"."shopping_products" USING "btree" ("workspace_id", "brand_id");



CREATE INDEX "idx_site_health_pinned_urls_created_by" ON "public"."site_health_pinned_urls" USING "btree" ("created_by");



CREATE INDEX "idx_sitemap_configs_next_sync" ON "public"."sitemap_configs" USING "btree" ("next_sync_at") WHERE ("sync_enabled" = true);



CREATE INDEX "idx_sitemap_sync_jobs_config_id" ON "public"."sitemap_sync_jobs" USING "btree" ("sitemap_config_id");



CREATE INDEX "idx_sitemap_sync_jobs_created" ON "public"."sitemap_sync_jobs" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_sitemap_sync_jobs_status" ON "public"."sitemap_sync_jobs" USING "btree" ("status") WHERE ("status" = ANY (ARRAY['pending'::"text", 'processing'::"text"]));



CREATE INDEX "idx_sitemap_sync_jobs_workspace_id" ON "public"."sitemap_sync_jobs" USING "btree" ("workspace_id");



CREATE INDEX "idx_sitemap_urls_active" ON "public"."sitemap_urls" USING "btree" ("is_active") WHERE ("is_active" = true);



CREATE INDEX "idx_sitemap_urls_config_id" ON "public"."sitemap_urls" USING "btree" ("sitemap_config_id");



CREATE INDEX "idx_sitemap_urls_content_index_retry" ON "public"."sitemap_urls" USING "btree" ("workspace_id", "content_index_retry_after") WHERE "is_active";



CREATE INDEX "idx_sitemap_urls_workspace_id" ON "public"."sitemap_urls" USING "btree" ("workspace_id");



CREATE INDEX "idx_sl_comments_parent" ON "public"."social_listening_thread_comments" USING "btree" ("parent_comment_id");



CREATE INDEX "idx_sl_comments_thread_id" ON "public"."social_listening_thread_comments" USING "btree" ("thread_id");



CREATE INDEX "idx_sl_comments_workspace_id" ON "public"."social_listening_thread_comments" USING "btree" ("workspace_id");



CREATE INDEX "idx_sl_snapshots_poll" ON "public"."social_listening_pending_snapshots" USING "btree" ("last_polled_at") WHERE ("status" = ANY (ARRAY['pending'::"text", 'polling'::"text"]));



CREATE INDEX "idx_sl_snapshots_status" ON "public"."social_listening_pending_snapshots" USING "btree" ("status", "created_at");



CREATE INDEX "idx_sl_snapshots_workspace_id" ON "public"."social_listening_pending_snapshots" USING "btree" ("workspace_id");



CREATE INDEX "idx_sl_thread_mentions_competitor_id" ON "public"."social_listening_thread_mentions" USING "btree" ("competitor_id") WHERE ("competitor_id" IS NOT NULL);



CREATE INDEX "idx_sl_thread_mentions_tracked_keyword_id" ON "public"."social_listening_thread_mentions" USING "btree" ("tracked_keyword_id") WHERE ("tracked_keyword_id" IS NOT NULL);



CREATE UNIQUE INDEX "idx_social_listening_mentions_brand" ON "public"."social_listening_thread_mentions" USING "btree" ("thread_id", "workspace_id") WHERE ("mention_type" = 'brand_mention'::"text");



CREATE UNIQUE INDEX "idx_social_listening_mentions_competitor" ON "public"."social_listening_thread_mentions" USING "btree" ("thread_id", "mention_type", "competitor_id") WHERE ("competitor_id" IS NOT NULL);



CREATE INDEX "idx_social_listening_mentions_discovered" ON "public"."social_listening_thread_mentions" USING "btree" ("workspace_id", "mention_type", "discovered_at" DESC);



CREATE UNIQUE INDEX "idx_social_listening_mentions_google" ON "public"."social_listening_thread_mentions" USING "btree" ("thread_id", "mention_type", "serp_keyword_id") WHERE (("serp_keyword_id" IS NOT NULL) AND ("mention_type" = 'google_ranked'::"text"));



CREATE UNIQUE INDEX "idx_social_listening_mentions_keyword" ON "public"."social_listening_thread_mentions" USING "btree" ("thread_id", "mention_type", "tracked_keyword_id") WHERE ("tracked_keyword_id" IS NOT NULL);



CREATE INDEX "idx_social_listening_mentions_sentiment" ON "public"."social_listening_thread_mentions" USING "btree" ("workspace_id", "mention_type", "sentiment") WHERE ("sentiment" IS NOT NULL);



CREATE INDEX "idx_social_listening_mentions_thread" ON "public"."social_listening_thread_mentions" USING "btree" ("thread_id");



CREATE INDEX "idx_social_listening_mentions_workspace_type" ON "public"."social_listening_thread_mentions" USING "btree" ("workspace_id", "mention_type");



CREATE INDEX "idx_social_listening_serp_keywords_check" ON "public"."social_listening_serp_keywords" USING "btree" ("workspace_id", "last_serp_check_at") WHERE ("is_active" = true);



CREATE UNIQUE INDEX "idx_social_listening_serp_keywords_unique" ON "public"."social_listening_serp_keywords" USING "btree" ("workspace_id", "lower"("keyword")) WHERE ("is_active" = true);



CREATE INDEX "idx_social_listening_serp_keywords_workspace" ON "public"."social_listening_serp_keywords" USING "btree" ("workspace_id");



CREATE INDEX "idx_social_listening_threads_decided_by" ON "public"."social_listening_threads" USING "btree" ("decided_by");



CREATE UNIQUE INDEX "idx_social_listening_threads_dedup" ON "public"."social_listening_threads" USING "btree" ("workspace_id", "platform", "external_id");



CREATE INDEX "idx_social_listening_threads_platform" ON "public"."social_listening_threads" USING "btree" ("platform");



CREATE INDEX "idx_social_listening_threads_workspace_date" ON "public"."social_listening_threads" USING "btree" ("workspace_id", "created_at_source" DESC);



CREATE INDEX "idx_social_listening_threads_workspace_platform" ON "public"."social_listening_threads" USING "btree" ("workspace_id", "platform");



CREATE INDEX "idx_social_listening_threads_workspace_platform_id" ON "public"."social_listening_threads" USING "btree" ("workspace_id", "platform", "id");



CREATE INDEX "idx_social_listening_tracked_keywords_active" ON "public"."social_listening_tracked_keywords" USING "btree" ("workspace_id", "is_active") WHERE ("is_active" = true);



CREATE INDEX "idx_social_listening_tracked_keywords_created_by" ON "public"."social_listening_tracked_keywords" USING "btree" ("created_by");



CREATE INDEX "idx_social_listening_tracked_keywords_next_check" ON "public"."social_listening_tracked_keywords" USING "btree" ("last_checked_at") WHERE ("is_active" = true);



CREATE UNIQUE INDEX "idx_social_listening_tracked_keywords_unique" ON "public"."social_listening_tracked_keywords" USING "btree" ("workspace_id", "lower"("keyword")) WHERE ("is_active" = true);



CREATE INDEX "idx_social_listening_tracked_keywords_workspace" ON "public"."social_listening_tracked_keywords" USING "btree" ("workspace_id");



CREATE INDEX "idx_subscription_plan_base_ai_models" ON "public"."subscription_plan_base" USING "gin" ("allowed_ai_models") WHERE ("allowed_ai_models" IS NOT NULL);



CREATE INDEX "idx_subscription_plan_base_countries" ON "public"."subscription_plan_base" USING "gin" ("allowed_countries") WHERE ("allowed_countries" IS NOT NULL);



CREATE INDEX "idx_subscriptions_org_status" ON "public"."organization_subscriptions" USING "btree" ("org_id", "status") WHERE ("status" = ANY (ARRAY['active'::"text", 'trialing'::"text"]));



COMMENT ON INDEX "public"."idx_subscriptions_org_status" IS 'Optimizes subscription queries filtering by org_id and status. Used by all subscription hooks.';



CREATE INDEX "idx_threads_workspace_status_priority" ON "public"."social_listening_threads" USING "btree" ("workspace_id", "status", "priority_score" DESC, "created_at_source" DESC);



CREATE INDEX "idx_usage_events_feature_time" ON "public"."usage_events" USING "btree" ("feature", "created_at" DESC);



CREATE INDEX "idx_usage_events_org_time" ON "public"."usage_events" USING "btree" ("organization_id", "created_at" DESC);



CREATE INDEX "idx_usage_events_run" ON "public"."usage_events" USING "btree" ("run_id") WHERE ("run_id" IS NOT NULL);



CREATE INDEX "idx_usage_events_ws_time" ON "public"."usage_events" USING "btree" ("workspace_id", "created_at" DESC);



CREATE INDEX "idx_user_subscriptions_org" ON "public"."organization_subscriptions" USING "btree" ("org_id");



COMMENT ON INDEX "public"."idx_user_subscriptions_org" IS 'Primary index for organization_subscriptions queries. All hooks query by org_id, not user_id.';



CREATE INDEX "idx_workspace_agent_settings_agent_id" ON "public"."workspace_agent_settings" USING "btree" ("agent_id");



CREATE INDEX "idx_workspace_brands_ws_domain" ON "public"."workspace_brands" USING "btree" ("workspace_id", "primary_domain");



CREATE INDEX "idx_workspace_brands_ws_kind" ON "public"."workspace_brands" USING "btree" ("workspace_id", "kind");



CREATE INDEX "idx_workspace_members_user_id" ON "public"."workspace_members" USING "btree" ("user_id");



CREATE INDEX "idx_workspace_merchants_ws" ON "public"."workspace_merchants" USING "btree" ("workspace_id");



CREATE INDEX "idx_workspace_merchants_ws_domain" ON "public"."workspace_merchants" USING "btree" ("workspace_id", "primary_domain");



CREATE INDEX "idx_workspaces_organization_id" ON "public"."workspaces" USING "btree" ("organization_id") WHERE ("organization_id" IS NOT NULL);



COMMENT ON INDEX "public"."idx_workspaces_organization_id" IS 'Optimizes subscription/credit/usage queries that filter by organization_id. Used by useCreditUsage, useSubscriptionLimits, useTrialStatus hooks.';



CREATE INDEX "idx_workspaces_tracking_live" ON "public"."workspaces" USING "btree" ("id") WHERE ("tracking_mode" = 'live'::"text");



CREATE INDEX "install_pings_last_seen_idx" ON "public"."install_pings" USING "btree" ("last_seen_at" DESC);



CREATE UNIQUE INDEX "organization_members_one_pending_invite_per_email" ON "public"."organization_members" USING "btree" ("organization_id", "lower"("email")) WHERE (("status" = 'pending'::"text") AND ("email" IS NOT NULL));



CREATE INDEX "organizations_company_size_idx" ON "public"."organizations" USING "btree" ("company_size");



CREATE INDEX "page_content_ws_idx" ON "public"."page_content" USING "btree" ("workspace_id");



CREATE UNIQUE INDEX "perception_answers_run_key" ON "public"."perception_answers" USING "btree" ("prompt_id", "platform", "run_week");



CREATE INDEX "perception_answers_ws_week" ON "public"."perception_answers" USING "btree" ("workspace_id", "run_week");



CREATE UNIQUE INDEX "perception_claim_overrides_key" ON "public"."perception_claim_overrides" USING "btree" ("workspace_id", "claim_key");



CREATE UNIQUE INDEX "perception_groups_label_key" ON "public"."perception_groups" USING "btree" ("workspace_id", "kind", "lower"("btrim"("label")));



CREATE INDEX "perception_groups_ws_kind" ON "public"."perception_groups" USING "btree" ("workspace_id", "kind");



CREATE UNIQUE INDEX "perception_prompts_text_key" ON "public"."perception_prompts" USING "btree" ("workspace_id", "lower"("btrim"("text")));



CREATE INDEX "perception_prompts_ws" ON "public"."perception_prompts" USING "btree" ("workspace_id") WHERE "enabled";



CREATE INDEX "perception_terms_group" ON "public"."perception_terms" USING "btree" ("group_id");



CREATE UNIQUE INDEX "perception_terms_key" ON "public"."perception_terms" USING "btree" ("workspace_id", "kind", "term_key");



CREATE UNIQUE INDEX "prompt_tags_workspace_name_key" ON "public"."prompt_tags" USING "btree" ("workspace_id", "lower"("btrim"("name")));



CREATE INDEX "record_agent_runs_record_idx" ON "public"."record_agent_runs" USING "btree" ("record_id", "created_at" DESC);



CREATE INDEX "records_awaiting_approval_idx" ON "public"."records" USING "btree" ("workspace_id", "created_at" DESC) WHERE (("detail" ->> 'approval'::"text") = 'pending'::"text");



CREATE UNIQUE INDEX "records_dedup_uniq" ON "public"."records" USING "btree" ("grid_id", "dedup_hash") WHERE ("dedup_hash" IS NOT NULL);



CREATE INDEX "records_grid_idx" ON "public"."records" USING "btree" ("grid_id", "updated_at" DESC);



CREATE INDEX "records_props_gin" ON "public"."records" USING "gin" ("properties");



CREATE UNIQUE INDEX "records_source_task_uniq" ON "public"."records" USING "btree" ("source_task_id") WHERE ("source_task_id" IS NOT NULL);



CREATE INDEX "records_suggested_idx" ON "public"."records" USING "btree" ("workspace_id", "created_at" DESC) WHERE (("properties" ->> 'status'::"text") = 'suggested'::"text");



CREATE INDEX "records_ws_idx" ON "public"."records" USING "btree" ("workspace_id");



CREATE UNIQUE INDEX "secrets_issued_key_hash_uidx" ON "public"."secrets" USING "btree" ("secret_hash") WHERE "issued_key";



CREATE INDEX "secrets_provider_idx" ON "public"."secrets" USING "btree" ("provider");



CREATE INDEX "secrets_secret_hash_idx" ON "public"."secrets" USING "btree" ("secret_hash");



CREATE INDEX "secrets_workspace_id_idx" ON "public"."secrets" USING "btree" ("workspace_id");



CREATE INDEX "seo_research_searches_recent_idx" ON "public"."seo_research_searches" USING "btree" ("workspace_id", "created_at" DESC);



CREATE INDEX "seo_research_searches_subject_idx" ON "public"."seo_research_searches" USING "btree" ("workspace_id", "report", "query", "market", "created_at" DESC);



CREATE INDEX "site_health_crawls_active_idx" ON "public"."site_health_crawls" USING "btree" ("site_id") WHERE ("state" = ANY (ARRAY['queued'::"text", 'crawling'::"text", 'checking'::"text", 'reconciling'::"text", 'scoring'::"text"]));



CREATE INDEX "site_health_crawls_run_id_idx" ON "public"."site_health_crawls" USING "btree" ("inngest_run_id") WHERE ("inngest_run_id" IS NOT NULL);



CREATE INDEX "site_health_crawls_site_idx" ON "public"."site_health_crawls" USING "btree" ("site_id", "id" DESC);



CREATE INDEX "site_health_crawls_workspace_idx" ON "public"."site_health_crawls" USING "btree" ("workspace_id", "id" DESC);



CREATE INDEX "site_health_evidence_workspace_idx" ON "public"."site_health_evidence" USING "btree" ("workspace_id");



CREATE INDEX "site_health_fixes_issue_idx" ON "public"."site_health_fixes" USING "btree" ("issue_id", "created_at" DESC);



CREATE INDEX "site_health_fixes_request_idx" ON "public"."site_health_fixes" USING "btree" ("workspace_id", "request_id") WHERE ("request_id" IS NOT NULL);



CREATE INDEX "site_health_fixes_site_state_idx" ON "public"."site_health_fixes" USING "btree" ("site_id", "state");



CREATE INDEX "site_health_fixes_workspace_state_idx" ON "public"."site_health_fixes" USING "btree" ("workspace_id", "transport", "state");



CREATE INDEX "site_health_issues_site_state_idx" ON "public"."site_health_issues" USING "btree" ("site_id", "state", "impact" DESC NULLS LAST);



CREATE INDEX "site_health_issues_workspace_idx" ON "public"."site_health_issues" USING "btree" ("workspace_id");



CREATE INDEX "site_health_page_analyses_crawl_idx" ON "public"."site_health_page_analyses" USING "btree" ("crawl_id");



CREATE INDEX "site_health_pinned_urls_workspace" ON "public"."site_health_pinned_urls" USING "btree" ("workspace_id");



CREATE INDEX "site_health_sites_workspace_idx" ON "public"."site_health_sites" USING "btree" ("workspace_id");



CREATE UNIQUE INDEX "unique_invitation_token_idx" ON "public"."organization_members" USING "btree" ("invitation_token") WHERE ("invitation_token" IS NOT NULL);



CREATE UNIQUE INDEX "uq_credit_grants_plan_period" ON "public"."credit_grants" USING "btree" ("organization_id", "source_ref") WHERE ("kind" = 'plan'::"text");



CREATE UNIQUE INDEX "uq_credit_grants_topup_ref" ON "public"."credit_grants" USING "btree" ("organization_id", "source_ref") WHERE ("kind" = 'topup'::"text");



CREATE UNIQUE INDEX "uq_credit_holds_open_run" ON "public"."credit_holds" USING "btree" ("run_id") WHERE ("state" = 'open'::"text");



CREATE UNIQUE INDEX "uq_shopping_products_ws_url" ON "public"."shopping_products" USING "btree" ("workspace_id", "product_url") WHERE ("product_url" IS NOT NULL);



CREATE UNIQUE INDEX "uq_workspace_brands_one_own" ON "public"."workspace_brands" USING "btree" ("workspace_id") WHERE ("kind" = 'own'::"text");



CREATE INDEX "usage_events_created_idx" ON "public"."usage_events" USING "btree" ("created_at");



CREATE OR REPLACE TRIGGER "admin_audit_log_no_truncate" BEFORE TRUNCATE ON "public"."admin_audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "public"."admin_audit_log_append_only"();



CREATE OR REPLACE TRIGGER "admin_audit_log_no_update" BEFORE DELETE OR UPDATE ON "public"."admin_audit_log" FOR EACH ROW EXECUTE FUNCTION "public"."admin_audit_log_append_only"();



CREATE OR REPLACE TRIGGER "ai_prompts_auto_branding" BEFORE INSERT OR UPDATE OF "prompt_text", "branding_source" ON "public"."ai_prompts" FOR EACH ROW EXECUTE FUNCTION "public"."ai_prompts_auto_branding"();



CREATE OR REPLACE TRIGGER "ai_prompts_clean_tag_ids" BEFORE INSERT OR UPDATE OF "tag_ids" ON "public"."ai_prompts" FOR EACH ROW EXECUTE FUNCTION "public"."ai_prompts_clean_tag_ids"();



CREATE OR REPLACE TRIGGER "ai_prompts_reset_auto_intent" BEFORE UPDATE OF "prompt_text", "intent_source" ON "public"."ai_prompts" FOR EACH ROW EXECUTE FUNCTION "public"."ai_prompts_reset_auto_intent"();



CREATE OR REPLACE TRIGGER "api_keys_limit" BEFORE INSERT ON "public"."api_keys" FOR EACH ROW EXECUTE FUNCTION "public"."api_keys_limit"();



CREATE OR REPLACE TRIGGER "canvases_touch" BEFORE UPDATE ON "public"."canvases" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "check_role_change" BEFORE UPDATE ON "public"."organization_members" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_role_self_change"();



CREATE OR REPLACE TRIGGER "comments_guard_trg" BEFORE UPDATE ON "public"."comments" FOR EACH ROW EXECUTE FUNCTION "public"."comments_guard"();



CREATE OR REPLACE TRIGGER "comments_set_thread_trg" BEFORE INSERT ON "public"."comments" FOR EACH ROW EXECUTE FUNCTION "public"."comments_set_thread"();



CREATE OR REPLACE TRIGGER "comments_touch_trg" BEFORE UPDATE ON "public"."comments" FOR EACH ROW EXECUTE FUNCTION "public"."comments_touch"();



CREATE OR REPLACE TRIGGER "perception_prompts_cap" BEFORE INSERT OR UPDATE ON "public"."perception_prompts" FOR EACH ROW EXECUTE FUNCTION "public"."perception_prompts_cap"();



CREATE OR REPLACE TRIGGER "prompt_tags_detach" AFTER DELETE ON "public"."prompt_tags" FOR EACH ROW EXECUTE FUNCTION "public"."prompt_tags_detach"();



CREATE OR REPLACE TRIGGER "prompt_tags_touch" BEFORE UPDATE ON "public"."prompt_tags" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "secrets_maintain_lookup" BEFORE INSERT OR UPDATE OF "secret_value", "secret_hash", "issued_key" ON "public"."secrets" FOR EACH ROW EXECUTE FUNCTION "public"."secrets_maintain_lookup"();



CREATE OR REPLACE TRIGGER "set_created_by_trigger" BEFORE INSERT ON "public"."workspaces" FOR EACH ROW EXECUTE FUNCTION "public"."set_created_by"();



CREATE OR REPLACE TRIGGER "set_share_token_trigger" BEFORE INSERT ON "public"."shared_reports" FOR EACH ROW EXECUTE FUNCTION "public"."set_share_token"();



CREATE OR REPLACE TRIGGER "site_health_sites_assign_slot_trg" BEFORE INSERT ON "public"."site_health_sites" FOR EACH ROW EXECUTE FUNCTION "public"."site_health_sites_assign_slot"();



CREATE OR REPLACE TRIGGER "sync_brand_profile" AFTER INSERT OR UPDATE ON "public"."brand_profiles" FOR EACH ROW EXECUTE FUNCTION "public"."trg_sync_brand_profile"();



CREATE OR REPLACE TRIGGER "sync_competitor" AFTER INSERT OR DELETE OR UPDATE ON "public"."ai_competitors" FOR EACH ROW EXECUTE FUNCTION "public"."trg_sync_competitor"();



CREATE OR REPLACE TRIGGER "sync_onboarding_to_jwt_trigger" AFTER UPDATE OF "ai_onboarding_complete" ON "public"."organizations" FOR EACH ROW EXECUTE FUNCTION "public"."sync_onboarding_to_jwt"();



CREATE OR REPLACE TRIGGER "trg_citation_pages_updated" BEFORE UPDATE ON "public"."citation_pages" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "trg_enforce_website_limit" BEFORE INSERT ON "public"."workspaces" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_website_limit"();



CREATE OR REPLACE TRIGGER "trg_gsc_site_configs_create_sync_status" AFTER INSERT ON "public"."gsc_site_configs" FOR EACH ROW EXECUTE FUNCTION "public"."gsc_create_sync_status"();



CREATE OR REPLACE TRIGGER "trg_gsc_site_configs_update_sync_status" AFTER UPDATE ON "public"."gsc_site_configs" FOR EACH ROW EXECUTE FUNCTION "public"."gsc_create_sync_status"();



CREATE OR REPLACE TRIGGER "trg_prune_agent_input_mappings" AFTER UPDATE OF "input_schema", "output_schema" ON "public"."agents" FOR EACH ROW EXECUTE FUNCTION "public"."prune_agent_input_mappings"();



CREATE OR REPLACE TRIGGER "trg_seed_workspace_grids" AFTER INSERT ON "public"."workspaces" FOR EACH ROW EXECUTE FUNCTION "public"."seed_workspace_grids_on_create"();



CREATE OR REPLACE TRIGGER "trg_stamp_enrichment_provenance" BEFORE INSERT ON "public"."records" FOR EACH ROW EXECUTE FUNCTION "public"."stamp_enrichment_provenance"();



CREATE OR REPLACE TRIGGER "trg_workspaces_lock_organization" BEFORE UPDATE OF "organization_id" ON "public"."workspaces" FOR EACH ROW EXECUTE FUNCTION "public"."workspaces_lock_organization"();



CREATE OR REPLACE TRIGGER "trigger_auto_generate_url_hash" BEFORE INSERT OR UPDATE OF "url" ON "public"."sitemap_urls" FOR EACH ROW EXECUTE FUNCTION "public"."auto_generate_url_hash"();



CREATE OR REPLACE TRIGGER "trigger_update_prompt_execution_count" AFTER INSERT ON "public"."ai_prompt_executions" FOR EACH ROW WHEN (("new"."status" = 'completed'::"text")) EXECUTE FUNCTION "public"."update_prompt_execution_count"();



CREATE OR REPLACE TRIGGER "trigger_update_sitemap_configs_updated_at" BEFORE UPDATE ON "public"."sitemap_configs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "trigger_update_sitemap_sync_jobs_updated_at" BEFORE UPDATE ON "public"."sitemap_sync_jobs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "trigger_update_sitemap_urls_updated_at" BEFORE UPDATE ON "public"."sitemap_urls" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_agent_triggers_updated_at" BEFORE UPDATE ON "public"."agent_triggers" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_agents_updated_at" BEFORE UPDATE ON "public"."agents" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_ai_competitors_updated_at" BEFORE UPDATE ON "public"."ai_competitors" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_ai_prompt_execution_dlq_updated_at" BEFORE UPDATE ON "public"."ai_prompt_execution_dlq" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_ai_prompts_updated_at" BEFORE UPDATE ON "public"."ai_prompts" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_ai_topics_updated_at" BEFORE UPDATE ON "public"."ai_topics" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_backlink_settings_updated_at" BEFORE UPDATE ON "public"."backlink_settings" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_bing_crawl_daily_updated_at" BEFORE UPDATE ON "public"."bing_crawl_daily" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_bing_pages_updated_at" BEFORE UPDATE ON "public"."bing_pages" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_bing_site_configs_updated_at" BEFORE UPDATE ON "public"."bing_site_configs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_bing_sync_status_updated_at" BEFORE UPDATE ON "public"."bing_sync_status" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_brain_items_updated_at" BEFORE UPDATE ON "public"."brain_items" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_brand_profiles_updated_at" BEFORE UPDATE ON "public"."brand_profiles" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_chat_state_cache_updated_at" BEFORE UPDATE ON "public"."chat_state_cache" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_chat_state_locks_updated_at" BEFORE UPDATE ON "public"."chat_state_locks" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_cms_mappings_updated_at" BEFORE UPDATE ON "public"."cms_mappings" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_comments_updated_at" BEFORE UPDATE ON "public"."comments" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_connections_updated_at" BEFORE UPDATE ON "public"."connections" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_content_pages_updated_at" BEFORE UPDATE ON "public"."content_pages" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_email_preferences_updated_at" BEFORE UPDATE ON "public"."email_preferences" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_ga_property_conversion_events_updated_at" BEFORE UPDATE ON "public"."ga_property_conversion_events" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_ga_sync_status_updated_at" BEFORE UPDATE ON "public"."ga_sync_status" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_grids_updated_at" BEFORE UPDATE ON "public"."grids" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_gsc_content_groups_updated_at" BEFORE UPDATE ON "public"."gsc_content_groups" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_gsc_pages_updated_at" BEFORE UPDATE ON "public"."gsc_pages" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_gsc_site_configs_updated_at" BEFORE UPDATE ON "public"."gsc_site_configs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_gsc_sync_status_updated_at" BEFORE UPDATE ON "public"."gsc_sync_status" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_gsc_topic_clusters_updated_at" BEFORE UPDATE ON "public"."gsc_topic_clusters" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_install_update_contacts_updated_at" BEFORE UPDATE ON "public"."install_update_contacts" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_instance_settings_updated_at" BEFORE UPDATE ON "public"."instance_settings" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_link_prospects_updated_at" BEFORE UPDATE ON "public"."link_prospects" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_org_addon_subscriptions_updated_at" BEFORE UPDATE ON "public"."org_addon_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_organization_members_updated_at" BEFORE UPDATE ON "public"."organization_members" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_organization_subscriptions_updated_at" BEFORE UPDATE ON "public"."organization_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_organization_trials_updated_at" BEFORE UPDATE ON "public"."organization_trials" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_organizations_updated_at" BEFORE UPDATE ON "public"."organizations" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_outreach_inbox_secrets_updated_at" BEFORE UPDATE ON "public"."outreach_inbox_secrets" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_outreach_inboxes_updated_at" BEFORE UPDATE ON "public"."outreach_inboxes" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_outreach_messages_updated_at" BEFORE UPDATE ON "public"."outreach_messages" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_page_content_updated_at" BEFORE UPDATE ON "public"."page_content" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_perception_groups_updated_at" BEFORE UPDATE ON "public"."perception_groups" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_perception_prompts_updated_at" BEFORE UPDATE ON "public"."perception_prompts" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_perception_settings_updated_at" BEFORE UPDATE ON "public"."perception_settings" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_polar_checkouts_updated_at" BEFORE UPDATE ON "public"."polar_checkouts" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_polar_customers_updated_at" BEFORE UPDATE ON "public"."polar_customers" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_profiles_updated_at" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_secrets_updated_at" BEFORE UPDATE ON "public"."secrets" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_shared_reports_updated_at" BEFORE UPDATE ON "public"."shared_reports" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_shopping_catalog_products_updated_at" BEFORE UPDATE ON "public"."shopping_catalog_products" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_shopping_product_matches_updated_at" BEFORE UPDATE ON "public"."shopping_product_matches" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_site_health_fixes_updated_at" BEFORE UPDATE ON "public"."site_health_fixes" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_site_health_issues_updated_at" BEFORE UPDATE ON "public"."site_health_issues" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_site_health_sites_updated_at" BEFORE UPDATE ON "public"."site_health_sites" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_skills_updated_at" BEFORE UPDATE ON "public"."skills" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_social_listening_tracked_keywords_updated_at" BEFORE UPDATE ON "public"."social_listening_tracked_keywords" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_subscription_plan_base_updated_at" BEFORE UPDATE ON "public"."subscription_plan_base" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_subscription_plan_prices_updated_at" BEFORE UPDATE ON "public"."subscription_plan_prices" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_workspace_agent_settings_updated_at" BEFORE UPDATE ON "public"."workspace_agent_settings" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_workspace_brands_updated_at" BEFORE UPDATE ON "public"."workspace_brands" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_workspace_merchants_updated_at" BEFORE UPDATE ON "public"."workspace_merchants" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "update_workspaces_updated_at" BEFORE UPDATE ON "public"."workspaces" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "workspace_brand_aliases_relabel_branding_del" AFTER DELETE ON "public"."workspace_brand_aliases" REFERENCING OLD TABLE AS "changed_old" FOR EACH STATEMENT EXECUTE FUNCTION "public"."workspace_brand_aliases_relabel_branding"();



CREATE OR REPLACE TRIGGER "workspace_brand_aliases_relabel_branding_ins" AFTER INSERT ON "public"."workspace_brand_aliases" REFERENCING NEW TABLE AS "changed_new" FOR EACH STATEMENT EXECUTE FUNCTION "public"."workspace_brand_aliases_relabel_branding"();



CREATE OR REPLACE TRIGGER "workspace_brand_aliases_relabel_branding_upd" AFTER UPDATE ON "public"."workspace_brand_aliases" REFERENCING NEW TABLE AS "changed_new" FOR EACH STATEMENT EXECUTE FUNCTION "public"."workspace_brand_aliases_relabel_branding"();



CREATE OR REPLACE TRIGGER "workspace_brands_relabel_branding" AFTER INSERT OR DELETE OR UPDATE ON "public"."workspace_brands" FOR EACH ROW EXECUTE FUNCTION "public"."workspace_brands_relabel_branding"();



CREATE OR REPLACE TRIGGER "workspace_members_drop_personal_connections" AFTER DELETE ON "public"."workspace_members" FOR EACH ROW EXECUTE FUNCTION "public"."drop_personal_connections_on_leave"();



ALTER TABLE ONLY "public"."agent_messages"
    ADD CONSTRAINT "agent_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."agent_threads"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_messages"
    ADD CONSTRAINT "agent_messages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_results"
    ADD CONSTRAINT "agent_results_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_results"
    ADD CONSTRAINT "agent_results_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_run_sources"
    ADD CONSTRAINT "agent_run_sources_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_threads"
    ADD CONSTRAINT "agent_threads_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_threads"
    ADD CONSTRAINT "agent_threads_parent_thread_id_fkey" FOREIGN KEY ("parent_thread_id") REFERENCES "public"."agent_threads"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_threads"
    ADD CONSTRAINT "agent_threads_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "public"."records"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_threads"
    ADD CONSTRAINT "agent_threads_trigger_id_fkey" FOREIGN KEY ("trigger_id") REFERENCES "public"."agent_triggers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."agent_threads"
    ADD CONSTRAINT "agent_threads_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_tool_calls"
    ADD CONSTRAINT "agent_tool_calls_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_triggers"
    ADD CONSTRAINT "agent_triggers_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_triggers"
    ADD CONSTRAINT "agent_triggers_grid_column_id_fkey" FOREIGN KEY ("grid_column_id") REFERENCES "public"."grid_columns"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agent_triggers"
    ADD CONSTRAINT "agent_triggers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_competitors"
    ADD CONSTRAINT "ai_competitors_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_platform_grants"
    ADD CONSTRAINT "ai_platform_grants_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompt_execution_dlq"
    ADD CONSTRAINT "ai_prompt_execution_dlq_prompt_id_fkey" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompt_execution_dlq"
    ADD CONSTRAINT "ai_prompt_execution_dlq_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "public"."ai_topics"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompt_execution_dlq"
    ADD CONSTRAINT "ai_prompt_execution_dlq_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompt_executions"
    ADD CONSTRAINT "ai_prompt_executions_prompt_id_fkey" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompt_executions"
    ADD CONSTRAINT "ai_prompt_executions_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "public"."ai_topics"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompt_executions"
    ADD CONSTRAINT "ai_prompt_executions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompts"
    ADD CONSTRAINT "ai_prompts_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "public"."ai_topics"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_prompts"
    ADD CONSTRAINT "ai_prompts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_shopping_results"
    ADD CONSTRAINT "ai_shopping_results_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ai_topics"
    ADD CONSTRAINT "ai_topics_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."usage_events"
    ADD CONSTRAINT "ai_usage_log_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id");



ALTER TABLE ONLY "public"."usage_events"
    ADD CONSTRAINT "ai_usage_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."usage_events"
    ADD CONSTRAINT "ai_usage_log_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id");



ALTER TABLE ONLY "public"."api_audit_log"
    ADD CONSTRAINT "api_audit_log_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."api_audit_log"
    ADD CONSTRAINT "api_audit_log_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."api_audit_log"
    ADD CONSTRAINT "api_audit_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."api_audit_log"
    ADD CONSTRAINT "api_audit_log_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."api_usage_daily"
    ADD CONSTRAINT "api_usage_daily_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."api_usage_daily"
    ADD CONSTRAINT "api_usage_daily_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."api_usage_daily"
    ADD CONSTRAINT "api_usage_daily_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."backlink_scan_runs"
    ADD CONSTRAINT "backlink_scan_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."backlink_settings"
    ADD CONSTRAINT "backlink_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."backlink_settings"
    ADD CONSTRAINT "backlink_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bing_crawl_daily"
    ADD CONSTRAINT "bing_crawl_daily_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bing_pages"
    ADD CONSTRAINT "bing_pages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bing_site_configs"
    ADD CONSTRAINT "bing_site_configs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."bing_sync_status"
    ADD CONSTRAINT "bing_sync_status_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."brain_file_chunks"
    ADD CONSTRAINT "brain_file_chunks_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "public"."brain_files"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."brain_file_chunks"
    ADD CONSTRAINT "brain_file_chunks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."brain_files"
    ADD CONSTRAINT "brain_files_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."brain_groups"
    ADD CONSTRAINT "brain_groups_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."brain_items"
    ADD CONSTRAINT "brain_items_conflicts_with_fkey" FOREIGN KEY ("conflicts_with") REFERENCES "public"."brain_items"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."brain_items"
    ADD CONSTRAINT "brain_items_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."brain_groups"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."brain_items"
    ADD CONSTRAINT "brain_items_superseded_by_fkey" FOREIGN KEY ("superseded_by") REFERENCES "public"."brain_items"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."brain_items"
    ADD CONSTRAINT "brain_items_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."brain_website_pages"
    ADD CONSTRAINT "brain_website_pages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."brand_profiles"
    ADD CONSTRAINT "brand_profiles_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."canvas_versions"
    ADD CONSTRAINT "canvas_versions_canvas_id_fkey" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvases"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."canvas_versions"
    ADD CONSTRAINT "canvas_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."canvases"
    ADD CONSTRAINT "canvases_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."canvases"
    ADD CONSTRAINT "canvases_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."citation_page_links"
    ADD CONSTRAINT "citation_page_links_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "public"."citation_pages"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cms_mappings"
    ADD CONSTRAINT "cms_mappings_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cms_mappings"
    ADD CONSTRAINT "cms_mappings_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cms_mappings"
    ADD CONSTRAINT "cms_mappings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."cms_publish_logs"
    ADD CONSTRAINT "cms_publish_logs_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cms_publish_logs"
    ADD CONSTRAINT "cms_publish_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_canvas_id_fkey" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvases"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."connections"
    ADD CONSTRAINT "connections_connected_by_fkey" FOREIGN KEY ("connected_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."connections"
    ADD CONSTRAINT "connections_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."connections"
    ADD CONSTRAINT "connections_secret_id_fkey" FOREIGN KEY ("secret_id") REFERENCES "public"."secrets"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."connections"
    ADD CONSTRAINT "connections_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."content_briefs"
    ADD CONSTRAINT "content_briefs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."content_idea_runs"
    ADD CONSTRAINT "content_idea_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."content_ideas"
    ADD CONSTRAINT "content_opportunities_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."content_pages"
    ADD CONSTRAINT "content_pages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."credit_ledger"
    ADD CONSTRAINT "credit_ledger_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "public"."credit_grants"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_brief_id_fkey" FOREIGN KEY ("brief_id") REFERENCES "public"."content_briefs"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."edge_rules"
    ADD CONSTRAINT "edge_rules_fix_id_fkey" FOREIGN KEY ("fix_id") REFERENCES "public"."site_health_fixes"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."edge_rules"
    ADD CONSTRAINT "edge_rules_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."site_health_sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."edge_rules"
    ADD CONSTRAINT "edge_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."email_preferences"
    ADD CONSTRAINT "email_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."email_preferences"
    ADD CONSTRAINT "email_preferences_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ga_property_conversion_events"
    ADD CONSTRAINT "ga_property_conversion_events_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."ga_property_conversion_events"
    ADD CONSTRAINT "ga_property_conversion_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ga_sync_status"
    ADD CONSTRAINT "ga_sync_status_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."ga_sync_status"
    ADD CONSTRAINT "ga_sync_status_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."grid_columns"
    ADD CONSTRAINT "grid_columns_grid_id_fkey" FOREIGN KEY ("grid_id") REFERENCES "public"."grids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."grid_views"
    ADD CONSTRAINT "grid_views_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."grid_views"
    ADD CONSTRAINT "grid_views_grid_id_fkey" FOREIGN KEY ("grid_id") REFERENCES "public"."grids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."grids"
    ADD CONSTRAINT "grids_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."grids"
    ADD CONSTRAINT "grids_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_branded_keywords"
    ADD CONSTRAINT "gsc_branded_keywords_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_content_groups"
    ADD CONSTRAINT "gsc_content_groups_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_indexing_daily"
    ADD CONSTRAINT "gsc_indexing_daily_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_pages"
    ADD CONSTRAINT "gsc_pages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_site_configs"
    ADD CONSTRAINT "gsc_site_configs_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_site_configs"
    ADD CONSTRAINT "gsc_site_configs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_sync_status"
    ADD CONSTRAINT "gsc_sync_status_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."gsc_sync_status"
    ADD CONSTRAINT "gsc_sync_status_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gsc_topic_clusters"
    ADD CONSTRAINT "gsc_topic_clusters_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."instance_settings"
    ADD CONSTRAINT "instance_settings_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."link_prospects"
    ADD CONSTRAINT "link_prospects_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."org_addon_subscriptions"
    ADD CONSTRAINT "org_addon_subscriptions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."org_limit_overrides"
    ADD CONSTRAINT "org_limit_overrides_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organization_members"
    ADD CONSTRAINT "organization_members_invited_by_user_id_fkey" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."organization_members"
    ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organization_members"
    ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organization_trials"
    ADD CONSTRAINT "organization_trials_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."outreach_inbox_secrets"
    ADD CONSTRAINT "outreach_inbox_secrets_inbox_id_fkey" FOREIGN KEY ("inbox_id") REFERENCES "public"."outreach_inboxes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."outreach_inboxes"
    ADD CONSTRAINT "outreach_inboxes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."outreach_inboxes"
    ADD CONSTRAINT "outreach_inboxes_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."outreach_messages"
    ADD CONSTRAINT "outreach_messages_inbox_id_fkey" FOREIGN KEY ("inbox_id") REFERENCES "public"."outreach_inboxes"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."outreach_messages"
    ADD CONSTRAINT "outreach_messages_prospect_id_fkey" FOREIGN KEY ("prospect_id") REFERENCES "public"."link_prospects"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."outreach_messages"
    ADD CONSTRAINT "outreach_messages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."outreach_suppressions"
    ADD CONSTRAINT "outreach_suppressions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."page_content"
    ADD CONSTRAINT "page_content_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_answers"
    ADD CONSTRAINT "perception_answers_prompt_id_fkey" FOREIGN KEY ("prompt_id") REFERENCES "public"."perception_prompts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_answers"
    ADD CONSTRAINT "perception_answers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_claim_overrides"
    ADD CONSTRAINT "perception_claim_overrides_fact_id_fkey" FOREIGN KEY ("fact_id") REFERENCES "public"."brain_items"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."perception_claim_overrides"
    ADD CONSTRAINT "perception_claim_overrides_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_groups"
    ADD CONSTRAINT "perception_groups_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_prompts"
    ADD CONSTRAINT "perception_prompts_fact_id_fkey" FOREIGN KEY ("fact_id") REFERENCES "public"."brain_items"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."perception_prompts"
    ADD CONSTRAINT "perception_prompts_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."perception_groups"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_prompts"
    ADD CONSTRAINT "perception_prompts_rival_brand_id_fkey" FOREIGN KEY ("rival_brand_id") REFERENCES "public"."workspace_brands"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_prompts"
    ADD CONSTRAINT "perception_prompts_subject_brand_id_fkey" FOREIGN KEY ("subject_brand_id") REFERENCES "public"."workspace_brands"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_prompts"
    ADD CONSTRAINT "perception_prompts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_settings"
    ADD CONSTRAINT "perception_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."perception_terms"
    ADD CONSTRAINT "perception_terms_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."perception_groups"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."perception_terms"
    ADD CONSTRAINT "perception_terms_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."polar_checkouts"
    ADD CONSTRAINT "polar_checkouts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."polar_checkouts"
    ADD CONSTRAINT "polar_checkouts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."polar_checkouts"
    ADD CONSTRAINT "polar_checkouts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."polar_customers"
    ADD CONSTRAINT "polar_customers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."polar_customers"
    ADD CONSTRAINT "polar_customers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."polar_orders"
    ADD CONSTRAINT "polar_orders_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."polar_orders"
    ADD CONSTRAINT "polar_orders_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."polar_refunds"
    ADD CONSTRAINT "polar_refunds_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prompt_tags"
    ADD CONSTRAINT "prompt_tags_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."record_agent_runs"
    ADD CONSTRAINT "record_agent_runs_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id");



ALTER TABLE ONLY "public"."record_agent_runs"
    ADD CONSTRAINT "record_agent_runs_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "public"."records"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."record_agent_runs"
    ADD CONSTRAINT "record_agent_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records"
    ADD CONSTRAINT "records_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."records"
    ADD CONSTRAINT "records_grid_id_fkey" FOREIGN KEY ("grid_id") REFERENCES "public"."grids"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records"
    ADD CONSTRAINT "records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."secrets"
    ADD CONSTRAINT "secrets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."secrets"
    ADD CONSTRAINT "secrets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."seo_research_searches"
    ADD CONSTRAINT "seo_research_searches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."seo_research_searches"
    ADD CONSTRAINT "seo_research_searches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shared_reports"
    ADD CONSTRAINT "shared_reports_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."shared_reports"
    ADD CONSTRAINT "shared_reports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shared_reports"
    ADD CONSTRAINT "shared_reports_primary_brand_id_fkey" FOREIGN KEY ("primary_brand_id") REFERENCES "public"."workspace_brands"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."shared_reports"
    ADD CONSTRAINT "shared_reports_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shopping_catalog_categories"
    ADD CONSTRAINT "shopping_catalog_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."shopping_catalog_categories"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shopping_catalog_categories"
    ADD CONSTRAINT "shopping_catalog_categories_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shopping_catalog_imports"
    ADD CONSTRAINT "shopping_catalog_imports_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shopping_catalog_products"
    ADD CONSTRAINT "shopping_catalog_products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "public"."workspace_brands"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."shopping_catalog_products"
    ADD CONSTRAINT "shopping_catalog_products_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shopping_product_matches"
    ADD CONSTRAINT "shopping_product_matches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."shopping_products"
    ADD CONSTRAINT "shopping_products_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "public"."workspace_brands"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."shopping_products"
    ADD CONSTRAINT "shopping_products_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_crawls"
    ADD CONSTRAINT "site_health_crawls_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."site_health_sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_crawls"
    ADD CONSTRAINT "site_health_crawls_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_evidence"
    ADD CONSTRAINT "site_health_evidence_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."site_health_sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_evidence"
    ADD CONSTRAINT "site_health_evidence_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_fixes"
    ADD CONSTRAINT "site_health_fixes_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "public"."site_health_issues"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_fixes"
    ADD CONSTRAINT "site_health_fixes_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."site_health_sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_fixes"
    ADD CONSTRAINT "site_health_fixes_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_issues"
    ADD CONSTRAINT "site_health_issues_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."site_health_sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_issues"
    ADD CONSTRAINT "site_health_issues_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_page_analyses"
    ADD CONSTRAINT "site_health_page_analyses_crawl_id_fkey" FOREIGN KEY ("crawl_id") REFERENCES "public"."site_health_crawls"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_pinned_urls"
    ADD CONSTRAINT "site_health_pinned_urls_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."site_health_pinned_urls"
    ADD CONSTRAINT "site_health_pinned_urls_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "public"."site_health_sites"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_pinned_urls"
    ADD CONSTRAINT "site_health_pinned_urls_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_health_sites"
    ADD CONSTRAINT "site_health_sites_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sitemap_configs"
    ADD CONSTRAINT "sitemap_configs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sitemap_sync_jobs"
    ADD CONSTRAINT "sitemap_sync_jobs_sitemap_config_id_fkey" FOREIGN KEY ("sitemap_config_id") REFERENCES "public"."sitemap_configs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sitemap_sync_jobs"
    ADD CONSTRAINT "sitemap_sync_jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sitemap_urls"
    ADD CONSTRAINT "sitemap_urls_sitemap_config_id_fkey" FOREIGN KEY ("sitemap_config_id") REFERENCES "public"."sitemap_configs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sitemap_urls"
    ADD CONSTRAINT "sitemap_urls_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."skills"
    ADD CONSTRAINT "skills_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_pending_snapshots"
    ADD CONSTRAINT "social_listening_pending_snapshots_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_serp_keywords"
    ADD CONSTRAINT "social_listening_serp_keywords_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_thread_comments"
    ADD CONSTRAINT "social_listening_thread_comments_parent_comment_id_fkey" FOREIGN KEY ("parent_comment_id") REFERENCES "public"."social_listening_thread_comments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_thread_comments"
    ADD CONSTRAINT "social_listening_thread_comments_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."social_listening_threads"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_thread_comments"
    ADD CONSTRAINT "social_listening_thread_comments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_thread_mentions"
    ADD CONSTRAINT "social_listening_thread_mentions_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "public"."ai_competitors"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."social_listening_thread_mentions"
    ADD CONSTRAINT "social_listening_thread_mentions_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."social_listening_threads"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_thread_mentions"
    ADD CONSTRAINT "social_listening_thread_mentions_tracked_keyword_id_fkey" FOREIGN KEY ("tracked_keyword_id") REFERENCES "public"."social_listening_tracked_keywords"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."social_listening_thread_mentions"
    ADD CONSTRAINT "social_listening_thread_mentions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_threads"
    ADD CONSTRAINT "social_listening_threads_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."social_listening_threads"
    ADD CONSTRAINT "social_listening_threads_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."social_listening_tracked_keywords"
    ADD CONSTRAINT "social_listening_tracked_keywords_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."social_listening_tracked_keywords"
    ADD CONSTRAINT "social_listening_tracked_keywords_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."subscription_plan_prices"
    ADD CONSTRAINT "subscription_plan_prices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."subscription_plan_base"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "user_subscriptions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "user_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."subscription_plan_base"("id");



ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "user_subscriptions_previous_plan_id_fkey" FOREIGN KEY ("previous_plan_id") REFERENCES "public"."subscription_plan_base"("id");



ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "user_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."workspace_agent_settings"
    ADD CONSTRAINT "workspace_agent_settings_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_agent_settings"
    ADD CONSTRAINT "workspace_agent_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_brand_aliases"
    ADD CONSTRAINT "workspace_brand_aliases_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "public"."workspace_brands"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_brand_aliases"
    ADD CONSTRAINT "workspace_brand_aliases_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_brands"
    ADD CONSTRAINT "workspace_brands_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_members"
    ADD CONSTRAINT "workspace_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_members"
    ADD CONSTRAINT "workspace_members_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_merchant_aliases"
    ADD CONSTRAINT "workspace_merchant_aliases_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "public"."workspace_merchants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_merchant_aliases"
    ADD CONSTRAINT "workspace_merchant_aliases_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspace_merchants"
    ADD CONSTRAINT "workspace_merchants_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."workspaces"
    ADD CONSTRAINT "workspaces_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



CREATE POLICY "Allow public read on subscription_plan_base" ON "public"."subscription_plan_base" FOR SELECT USING (true);



CREATE POLICY "Allow public read on subscription_plan_prices" ON "public"."subscription_plan_prices" FOR SELECT USING (true);



CREATE POLICY "Editors delete cms_mappings" ON "public"."cms_mappings" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "cms_mappings"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "Editors insert cms_mappings" ON "public"."cms_mappings" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "cms_mappings"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "Editors update cms_mappings" ON "public"."cms_mappings" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "cms_mappings"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"])))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "cms_mappings"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "Members manage their workspace prompt tags" ON "public"."prompt_tags" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Members read cms_mappings" ON "public"."cms_mappings" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "cms_mappings"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Members read shopping_catalog_categories" ON "public"."shopping_catalog_categories" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Members read shopping_catalog_imports" ON "public"."shopping_catalog_imports" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Members read shopping_catalog_products" ON "public"."shopping_catalog_products" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Members read shopping_product_matches" ON "public"."shopping_product_matches" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Org admins can create workspaces" ON "public"."workspaces" FOR INSERT TO "authenticated" WITH CHECK ((("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."organization_members" "om"
  WHERE (("om"."organization_id" = "workspaces"."organization_id") AND ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("om"."role" = 'admin'::"text"))))));



CREATE POLICY "Org admins can delete workspace members" ON "public"."workspace_members" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."organization_members" "om"
     JOIN "public"."workspaces" "w" ON (("om"."organization_id" = "w"."organization_id")))
  WHERE (("w"."id" = "workspace_members"."workspace_id") AND ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("om"."role" = 'admin'::"text")))));



CREATE POLICY "Org admins can delete workspaces" ON "public"."workspaces" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."organization_members" "om"
  WHERE (("om"."organization_id" = "workspaces"."organization_id") AND ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("om"."role" = 'admin'::"text")))));



CREATE POLICY "Org admins can insert workspace members" ON "public"."workspace_members" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM ("public"."organization_members" "om"
     JOIN "public"."workspaces" "w" ON (("om"."organization_id" = "w"."organization_id")))
  WHERE (("w"."id" = "workspace_members"."workspace_id") AND ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("om"."role" = 'admin'::"text")))));



CREATE POLICY "Org admins can update workspace members" ON "public"."workspace_members" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."organization_members" "om"
     JOIN "public"."workspaces" "w" ON (("om"."organization_id" = "w"."organization_id")))
  WHERE (("w"."id" = "workspace_members"."workspace_id") AND ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("om"."role" = 'admin'::"text")))));



CREATE POLICY "Org creators can add themselves" ON "public"."organization_members" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."organizations" "o"
  WHERE (("o"."id" = "organization_members"."organization_id") AND ("o"."created_by" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Org members read their add-ons" ON "public"."org_addon_subscriptions" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."workspaces" "w"
     JOIN "public"."workspace_members" "wm" ON (("wm"."workspace_id" = "w"."id")))
  WHERE (("w"."organization_id" = "org_addon_subscriptions"."org_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Organization admins can delete members" ON "public"."organization_members" FOR DELETE TO "authenticated" USING (("public"."is_user_org_admin"("organization_id", ( SELECT "auth"."uid"() AS "uid")) AND ("user_id" IS DISTINCT FROM ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Report creators can update their reports" ON "public"."shared_reports" FOR UPDATE TO "authenticated" USING ((("created_by" = ( SELECT "auth"."uid"() AS "uid")) OR ("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text"))))));



CREATE POLICY "Signed-in users read the add-on catalogue" ON "public"."billing_addon_products" FOR SELECT TO "authenticated" USING ("active");



CREATE POLICY "Users can access CMS publish logs in their workspace" ON "public"."cms_publish_logs" TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can access ai_shopping_results in their workspace" ON "public"."ai_shopping_results" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can access brand profiles in their workspace" ON "public"."brand_profiles" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can access competitors in their workspace" ON "public"."ai_competitors" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can access prompt execution DLQ in their workspace" ON "public"."ai_prompt_execution_dlq" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can access shopping_products in their workspace" ON "public"."shopping_products" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can access workspace_brand_aliases in their workspace" ON "public"."workspace_brand_aliases" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can access workspace_brands in their workspace" ON "public"."workspace_brands" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can access workspace_merchant_aliases in their workspace" ON "public"."workspace_merchant_aliases" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can access workspace_merchants in their workspace" ON "public"."workspace_merchants" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can add GSC pages in their workspaces" ON "public"."gsc_pages" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "w"."id"
   FROM ("public"."workspaces" "w"
     JOIN "public"."workspace_members" "wm" ON (("w"."id" = "wm"."workspace_id")))
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "Users can create sitemap configs in their workspace" ON "public"."sitemap_configs" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can create sitemap sync jobs in their workspace" ON "public"."sitemap_sync_jobs" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can create sitemap urls in their workspace" ON "public"."sitemap_urls" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can delete GSC pages in their workspaces" ON "public"."gsc_pages" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "w"."id"
   FROM ("public"."workspaces" "w"
     JOIN "public"."workspace_members" "wm" ON (("w"."id" = "wm"."workspace_id")))
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "Users can delete sitemap configs in their workspace" ON "public"."sitemap_configs" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can delete sitemap urls in their workspace" ON "public"."sitemap_urls" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can delete their workspace AI prompts" ON "public"."ai_prompts" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can delete their workspace AI topics" ON "public"."ai_topics" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can delete tracked keywords in their workspaces" ON "public"."social_listening_tracked_keywords" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."workspace_id" = "social_listening_tracked_keywords"."workspace_id") AND ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can insert own profile" ON "public"."profiles" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "id"));



CREATE POLICY "Users can insert their workspace AI executions" ON "public"."ai_prompt_executions" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can insert their workspace AI prompts" ON "public"."ai_prompts" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can insert their workspace AI topics" ON "public"."ai_topics" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can insert tracked keywords in their workspaces" ON "public"."social_listening_tracked_keywords" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."workspace_id" = "social_listening_tracked_keywords"."workspace_id") AND ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can read own email preferences" ON "public"."email_preferences" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update GSC pages in their workspaces" ON "public"."gsc_pages" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "w"."id"
   FROM ("public"."workspaces" "w"
     JOIN "public"."workspace_members" "wm" ON (("w"."id" = "wm"."workspace_id")))
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "Users can update own email preferences" ON "public"."email_preferences" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update sitemap configs in their workspace" ON "public"."sitemap_configs" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can update sitemap urls in their workspace" ON "public"."sitemap_urls" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can update their workspace AI prompts" ON "public"."ai_prompts" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can update their workspace AI topics" ON "public"."ai_topics" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can update tracked keywords in their workspaces" ON "public"."social_listening_tracked_keywords" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."workspace_id" = "social_listening_tracked_keywords"."workspace_id") AND ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can view GSC pages in their workspaces" ON "public"."gsc_pages" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "w"."id"
   FROM ("public"."workspaces" "w"
     JOIN "public"."workspace_members" "wm" ON (("w"."id" = "wm"."workspace_id")))
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view comments for their workspace threads" ON "public"."social_listening_thread_comments" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "w"."id"
   FROM ("public"."workspaces" "w"
     JOIN "public"."workspace_members" "wm" ON (("wm"."workspace_id" = "w"."id")))
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view own org subscription" ON "public"."organization_subscriptions" FOR SELECT TO "authenticated" USING (("org_id" IN ( SELECT "workspaces"."organization_id"
   FROM "public"."workspaces"
  WHERE ("workspaces"."id" IN ( SELECT "workspace_members"."workspace_id"
           FROM "public"."workspace_members"
          WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Users can view own org trial" ON "public"."organization_trials" FOR SELECT TO "authenticated" USING (("org_id" IN ( SELECT "workspaces"."organization_id"
   FROM "public"."workspaces"
  WHERE ("workspaces"."id" IN ( SELECT "workspace_members"."workspace_id"
           FROM "public"."workspace_members"
          WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Users can view own workspace sl snapshots" ON "public"."social_listening_pending_snapshots" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view serp keywords in their workspaces" ON "public"."social_listening_serp_keywords" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."workspace_id" = "social_listening_serp_keywords"."workspace_id") AND ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can view sitemap configs in their workspace" ON "public"."sitemap_configs" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view sitemap sync jobs in their workspace" ON "public"."sitemap_sync_jobs" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view sitemap urls in their workspace" ON "public"."sitemap_urls" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view their org's checkouts" ON "public"."polar_checkouts" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE ("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view their org's customers" ON "public"."polar_customers" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE ("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view their org's orders" ON "public"."polar_orders" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE ("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Users can view their workspace AI executions" ON "public"."ai_prompt_executions" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can view their workspace AI prompts" ON "public"."ai_prompts" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can view their workspace AI topics" ON "public"."ai_topics" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "Users can view thread mentions in their workspaces" ON "public"."social_listening_thread_mentions" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."workspace_id" = "social_listening_thread_mentions"."workspace_id") AND ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can view threads in their workspaces" ON "public"."social_listening_threads" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."workspace_id" = "social_listening_threads"."workspace_id") AND ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Users can view tracked keywords in their workspaces" ON "public"."social_listening_tracked_keywords" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."workspace_id" = "social_listening_tracked_keywords"."workspace_id") AND ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Workspace members and org admins can update workspaces" ON "public"."workspaces" FOR UPDATE TO "authenticated" USING ((("id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")) OR "public"."is_user_org_admin"("organization_id", ( SELECT "auth"."uid"() AS "uid")))) WITH CHECK ((("id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")) OR "public"."is_user_org_admin"("organization_id", ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Workspace members can create reports" ON "public"."shared_reports" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Workspace members can view bing site configs" ON "public"."bing_site_configs" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Workspace members can view their reports" ON "public"."shared_reports" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."admin_audit_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_messages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_results" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_run_sources" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_threads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_tool_calls" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_triggers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "agents_delete_own_workspace" ON "public"."agents" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "agents_insert_own_workspace" ON "public"."agents" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "agents_read_ws_or_global" ON "public"."agents" FOR SELECT TO "authenticated" USING ((("workspace_id" IS NULL) OR ("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "agents_update_own_workspace" ON "public"."agents" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."ai_competitors" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ai_platform_grants" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "ai_platform_grants_read" ON "public"."ai_platform_grants" FOR SELECT TO "authenticated" USING (("org_id" IN ( SELECT "w"."organization_id"
   FROM ("public"."workspaces" "w"
     JOIN "public"."workspace_members" "wm" ON (("wm"."workspace_id" = "w"."id")))
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."ai_prompt_execution_dlq" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ai_prompt_executions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ai_prompts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ai_shopping_results" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ai_topics" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."api_audit_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "api_audit_member_select" ON "public"."api_audit_log" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE ("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."api_keys" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "api_keys_admin_delete" ON "public"."api_keys" FOR DELETE TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE (("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("organization_members"."role" = 'admin'::"text")))));



CREATE POLICY "api_keys_admin_insert" ON "public"."api_keys" FOR INSERT TO "authenticated" WITH CHECK (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE (("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("organization_members"."role" = 'admin'::"text")))));



CREATE POLICY "api_keys_admin_update" ON "public"."api_keys" FOR UPDATE TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE (("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("organization_members"."role" = 'admin'::"text"))))) WITH CHECK (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE (("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("organization_members"."role" = 'admin'::"text")))));



CREATE POLICY "api_keys_member_select" ON "public"."api_keys" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE ("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."api_usage_daily" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "api_usage_member_select" ON "public"."api_usage_daily" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE ("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."backlink_scan_runs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."backlink_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."billing_addon_products" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bing_crawl_daily" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bing_pages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bing_site_configs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bing_sync_status" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."brain_file_chunks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."brain_files" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."brain_groups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."brain_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."brain_website_pages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."brand_profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."canvas_versions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."canvases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chat_state_cache" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chat_state_lists" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chat_state_locks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chat_state_queues" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chat_state_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."citation_page_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."citation_pages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."cms_mappings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."cms_publish_logs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."comments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "comments_delete" ON "public"."comments" FOR DELETE TO "authenticated" USING (("author_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "comments_insert" ON "public"."comments" FOR INSERT TO "authenticated" WITH CHECK ((("author_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "comments_select" ON "public"."comments" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "comments_update" ON "public"."comments" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."connections" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "connections_delete" ON "public"."connections" FOR DELETE TO "authenticated" USING ((("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))) AND (("owner_user_id" IS NULL) OR ("owner_user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "connections_insert" ON "public"."connections" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "connections_select" ON "public"."connections" FOR SELECT TO "authenticated" USING ((("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))) AND (("owner_user_id" IS NULL) OR ("owner_user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "connections_update" ON "public"."connections" FOR UPDATE TO "authenticated" USING ((("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))) AND (("owner_user_id" IS NULL) OR ("owner_user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."content_briefs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."content_idea_runs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."content_ideas" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."content_pages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."credit_grants" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "credit_grants_read" ON "public"."credit_grants" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE (("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("organization_members"."status" = 'active'::"text")))));



ALTER TABLE "public"."credit_holds" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "credit_holds_read" ON "public"."credit_holds" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE (("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("organization_members"."status" = 'active'::"text")))));



ALTER TABLE "public"."credit_ledger" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "credit_ledger_read" ON "public"."credit_ledger" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "organization_members"."organization_id"
   FROM "public"."organization_members"
  WHERE (("organization_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("organization_members"."status" = 'active'::"text")))));



ALTER TABLE "public"."dataforseo_cache" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."documents" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."domain_authority" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."domain_contacts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."edge_rules" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "editors delete outreach inbox" ON "public"."outreach_inboxes" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "editors insert backlink settings" ON "public"."backlink_settings" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "editors insert outreach inbox" ON "public"."outreach_inboxes" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "editors update backlink settings" ON "public"."backlink_settings" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"])))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "editors update outreach inbox" ON "public"."outreach_inboxes" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"])))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "editors update outreach messages" ON "public"."outreach_messages" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"])))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



ALTER TABLE "public"."email_preferences" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ga_property_conversion_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "ga_property_conversion_events_workspace_isolation" ON "public"."ga_property_conversion_events" TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."ga_sync_status" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "ga_sync_status_workspace_isolation" ON "public"."ga_sync_status" TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."grid_columns" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "grid_columns_member" ON "public"."grid_columns" TO "authenticated" USING (("grid_id" IN ( SELECT "grids"."id"
   FROM "public"."grids"
  WHERE ("grids"."workspace_id" IN ( SELECT "workspace_members"."workspace_id"
           FROM "public"."workspace_members"
          WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))) WITH CHECK (("grid_id" IN ( SELECT "grids"."id"
   FROM "public"."grids"
  WHERE ("grids"."workspace_id" IN ( SELECT "workspace_members"."workspace_id"
           FROM "public"."workspace_members"
          WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



ALTER TABLE "public"."grid_views" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "grid_views_member" ON "public"."grid_views" TO "authenticated" USING (("grid_id" IN ( SELECT "grids"."id"
   FROM "public"."grids"
  WHERE ("grids"."workspace_id" IN ( SELECT "workspace_members"."workspace_id"
           FROM "public"."workspace_members"
          WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))) WITH CHECK (("grid_id" IN ( SELECT "grids"."id"
   FROM "public"."grids"
  WHERE ("grids"."workspace_id" IN ( SELECT "workspace_members"."workspace_id"
           FROM "public"."workspace_members"
          WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



ALTER TABLE "public"."grids" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "grids_member" ON "public"."grids" TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."gsc_branded_keywords" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gsc_branded_keywords_delete" ON "public"."gsc_branded_keywords" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_branded_keywords_insert" ON "public"."gsc_branded_keywords" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_branded_keywords_select" ON "public"."gsc_branded_keywords" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "gsc_branded_keywords_update" ON "public"."gsc_branded_keywords" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text"))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



ALTER TABLE "public"."gsc_content_groups" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gsc_content_groups_delete" ON "public"."gsc_content_groups" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_content_groups_insert" ON "public"."gsc_content_groups" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_content_groups_select" ON "public"."gsc_content_groups" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "gsc_content_groups_update" ON "public"."gsc_content_groups" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text"))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



ALTER TABLE "public"."gsc_indexing_daily" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gsc_indexing_daily_delete" ON "public"."gsc_indexing_daily" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_indexing_daily_insert" ON "public"."gsc_indexing_daily" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_indexing_daily_select" ON "public"."gsc_indexing_daily" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "gsc_indexing_daily_update" ON "public"."gsc_indexing_daily" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text"))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



ALTER TABLE "public"."gsc_pages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gsc_site_configs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gsc_site_configs_delete" ON "public"."gsc_site_configs" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_site_configs_insert" ON "public"."gsc_site_configs" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_site_configs_select" ON "public"."gsc_site_configs" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "gsc_site_configs_update" ON "public"."gsc_site_configs" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = 'admin'::"text"))))) WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = 'admin'::"text")))));



ALTER TABLE "public"."gsc_sync_status" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gsc_sync_status_all" ON "public"."gsc_sync_status" TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



ALTER TABLE "public"."gsc_topic_clusters" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gsc_topic_clusters_delete" ON "public"."gsc_topic_clusters" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_topic_clusters_insert" ON "public"."gsc_topic_clusters" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



CREATE POLICY "gsc_topic_clusters_select" ON "public"."gsc_topic_clusters" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "gsc_topic_clusters_update" ON "public"."gsc_topic_clusters" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text"))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE (("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("workspace_members"."role" = 'admin'::"text")))));



ALTER TABLE "public"."install_pings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."install_update_contacts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."instance_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."keyword_facts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lifecycle_email_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."link_prospects" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "members add site health sites" ON "public"."site_health_sites" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read backlink settings" ON "public"."backlink_settings" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read edge_rules" ON "public"."edge_rules" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read link prospects" ON "public"."link_prospects" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read outreach inbox" ON "public"."outreach_inboxes" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read outreach messages" ON "public"."outreach_messages" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read scan runs" ON "public"."backlink_scan_runs" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read site_health_crawls" ON "public"."site_health_crawls" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read site_health_evidence" ON "public"."site_health_evidence" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read site_health_fixes" ON "public"."site_health_fixes" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read site_health_issues" ON "public"."site_health_issues" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read site_health_pinned_urls" ON "public"."site_health_pinned_urls" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read site_health_sites" ON "public"."site_health_sites" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members read suppressions" ON "public"."outreach_suppressions" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members remove site health sites" ON "public"."site_health_sites" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members update link prospects" ON "public"."link_prospects" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members update site health issues" ON "public"."site_health_issues" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "members update site health sites" ON "public"."site_health_sites" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."oauth_clients" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."org_addon_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."org_limit_overrides" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "org_members_can_read_usage" ON "public"."usage_events" FOR SELECT TO "authenticated" USING (("organization_id" IN ( SELECT "om"."organization_id"
   FROM "public"."organization_members" "om"
  WHERE ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."organization_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "organization_members_select" ON "public"."organization_members" FOR SELECT TO "authenticated" USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") OR "public"."is_user_org_member"("organization_id", ( SELECT "auth"."uid"() AS "uid"))));



ALTER TABLE "public"."organization_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organization_trials" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organizations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "organizations_delete" ON "public"."organizations" FOR DELETE TO "authenticated" USING (("created_by" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "organizations_insert" ON "public"."organizations" FOR INSERT TO "authenticated" WITH CHECK (("created_by" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "organizations_select" ON "public"."organizations" FOR SELECT TO "authenticated" USING (("public"."is_user_org_member"("id", ( SELECT "auth"."uid"() AS "uid")) OR ("created_by" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "organizations_update" ON "public"."organizations" FOR UPDATE TO "authenticated" USING (("created_by" = ( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."outreach_inbox_secrets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."outreach_inboxes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."outreach_messages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."outreach_suppressions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."page_content" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."page_outbound_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."perception_answers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."perception_claim_overrides" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."perception_groups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."perception_prompts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."perception_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."perception_terms" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."polar_checkouts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."polar_customers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."polar_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."polar_orders" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."polar_refunds" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "profiles_select" ON "public"."profiles" FOR SELECT TO "authenticated" USING ((("id" = ( SELECT "auth"."uid"() AS "uid")) OR (EXISTS ( SELECT 1
   FROM ("public"."organization_members" "om1"
     JOIN "public"."organization_members" "om2" ON (("om1"."organization_id" = "om2"."organization_id")))
  WHERE (("om1"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("om2"."user_id" = "profiles"."id"))))));



CREATE POLICY "profiles_update" ON "public"."profiles" FOR UPDATE TO "authenticated" USING (("id" = ( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."prompt_tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."record_agent_runs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "record_agent_runs_member" ON "public"."record_agent_runs" TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."records" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "records_member" ON "public"."records" TO "authenticated" USING (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "workspace_members"."workspace_id"
   FROM "public"."workspace_members"
  WHERE ("workspace_members"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."secrets" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "secrets_delete" ON "public"."secrets" FOR DELETE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "secrets"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "secrets_insert" ON "public"."secrets" FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "secrets"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "secrets_select" ON "public"."secrets" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "secrets"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



CREATE POLICY "secrets_update" ON "public"."secrets" FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "secrets"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"])))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."workspace_members" "wm"
  WHERE (("wm"."workspace_id" = "secrets"."workspace_id") AND ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("wm"."role" = ANY (ARRAY['admin'::"text", 'editor'::"text"]))))));



ALTER TABLE "public"."seo_coverage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."seo_research_searches" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "seo_research_searches_select" ON "public"."seo_research_searches" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."shared_reports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shopping_catalog_categories" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shopping_catalog_imports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shopping_catalog_products" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shopping_product_matches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shopping_products" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_health_crawls" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_health_evidence" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_health_fixes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_health_issues" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_health_page_analyses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_health_pinned_urls" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_health_sites" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."sitemap_configs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."sitemap_sync_jobs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."sitemap_urls" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."skills" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "skills_delete_own_workspace" ON "public"."skills" FOR DELETE TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "skills_insert_own_workspace" ON "public"."skills" FOR INSERT TO "authenticated" WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "skills_read_ws_or_global" ON "public"."skills" FOR SELECT TO "authenticated" USING ((("workspace_id" IS NULL) OR ("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "skills_update_own_workspace" ON "public"."skills" FOR UPDATE TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



ALTER TABLE "public"."social_listening_pending_snapshots" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."social_listening_serp_keywords" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."social_listening_thread_comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."social_listening_thread_mentions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."social_listening_threads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."social_listening_tracked_keywords" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."subscription_plan_base" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."subscription_plan_prices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."usage_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."usage_feature_catalog" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_agent_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_brand_aliases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_brands" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "workspace_members_select" ON "public"."workspace_members" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR (EXISTS ( SELECT 1
   FROM ("public"."workspaces" "w"
     JOIN "public"."organization_members" "om" ON (("w"."organization_id" = "om"."organization_id")))
  WHERE (("w"."id" = "workspace_members"."workspace_id") AND ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



ALTER TABLE "public"."workspace_merchant_aliases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_merchants" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspaces" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "workspaces_select" ON "public"."workspaces" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."organization_members" "om"
  WHERE (("om"."organization_id" = "workspaces"."organization_id") AND ("om"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "ws_access" ON "public"."agent_messages" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."agent_threads" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."agent_triggers" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."brain_file_chunks" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."brain_files" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."brain_groups" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."brain_items" TO "authenticated" USING ((("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))) AND (("scope" = 'workspace'::"text") OR ("user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK ((("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))) AND (("scope" = 'workspace'::"text") OR ("user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."brain_website_pages" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) WITH CHECK (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."canvas_versions" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "ws_access" ON "public"."canvases" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "ws_access" ON "public"."content_briefs" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."content_pages" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."documents" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_access" ON "public"."perception_claim_overrides" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "ws_access" ON "public"."perception_groups" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "ws_access" ON "public"."perception_prompts" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "ws_access" ON "public"."perception_settings" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "ws_access" ON "public"."perception_terms" TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces"))) WITH CHECK (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));



CREATE POLICY "ws_access" ON "public"."workspace_agent_settings" TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_read" ON "public"."content_idea_runs" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_read" ON "public"."content_ideas" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "wm"."workspace_id"
   FROM "public"."workspace_members" "wm"
  WHERE ("wm"."user_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "ws_read" ON "public"."perception_answers" FOR SELECT TO "authenticated" USING (("workspace_id" IN ( SELECT "public"."get_user_workspaces"() AS "get_user_workspaces")));





ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."comments";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."records";









GRANT USAGE ON SCHEMA "private" TO "authenticated";
GRANT USAGE ON SCHEMA "private" TO "service_role";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";
GRANT USAGE ON SCHEMA "public" TO "supabase_auth_admin";









































































































































































































































































































































































































































































































REVOKE ALL ON FUNCTION "private"."owns_storage_path"("p_bucket" "text", "p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."owns_storage_path"("p_bucket" "text", "p_name" "text") TO "authenticated";
GRANT ALL ON FUNCTION "private"."owns_storage_path"("p_bucket" "text", "p_name" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."accept_user_invitation"("invitation_token_param" "text", "accepting_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."accept_user_invitation"("invitation_token_param" "text", "accepting_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."accept_user_invitation"("invitation_token_param" "text", "accepting_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_audit_log_append_only"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_audit_log_append_only"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."ai_prompts_auto_branding"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ai_prompts_auto_branding"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."ai_prompts_auto_branding"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."ai_prompts_clean_tag_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ai_prompts_clean_tag_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."ai_prompts_clean_tag_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."ai_prompts_reset_auto_intent"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ai_prompts_reset_auto_intent"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."ai_prompts_reset_auto_intent"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."answer_agent_run"("p_run_id" "uuid", "p_action" "text", "p_note" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."answer_agent_run"("p_run_id" "uuid", "p_action" "text", "p_note" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."api_keys_limit"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."api_keys_limit"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."api_keys_limit"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."api_usage_record_day"("p_rows" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."api_usage_record_day"("p_rows" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."api_usage_record_day"("p_rows" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."apply_content_column_order"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."apply_content_column_order"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."apply_content_column_order"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."auth_user_id_by_email"("p_email" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."auth_user_id_by_email"("p_email" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."auth_user_id_by_email"("p_email" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."auto_generate_url_hash"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."auto_generate_url_hash"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."auto_generate_url_hash"() TO "service_role";






REVOKE ALL ON FUNCTION "public"."brand_normalize_domain"("d" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."brand_normalize_domain"("d" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."brand_normalize_domain"("d" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."brand_normalize_name"("n" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."brand_normalize_name"("n" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."brand_normalize_name"("n" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."brand_resolver_snapshot"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."brand_resolver_snapshot"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."brand_resolver_snapshot"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_create_ai_visibility_prompt"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_create_ai_visibility_prompt"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_create_ai_visibility_prompt"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_view_org_credits"("p_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_view_org_credits"("p_org_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_view_org_credits"("p_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cancel_organization_subscription_polar"("p_polar_subscription_id" "text", "p_cancellation_reason" "text", "p_effective_until" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_organization_subscription_polar"("p_polar_subscription_id" "text", "p_cancellation_reason" "text", "p_effective_until" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancel_organization_subscription_polar"("p_polar_subscription_id" "text", "p_cancellation_reason" "text", "p_effective_until" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."charge_run_usage"("p_run_id" "uuid", "p_org_id" "uuid", "p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."charge_run_usage"("p_run_id" "uuid", "p_org_id" "uuid", "p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."charge_run_usage"("p_run_id" "uuid", "p_org_id" "uuid", "p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."citation_pages_for_discovery"("p_urls" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."citation_pages_for_discovery"("p_urls" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."citation_pages_for_discovery"("p_urls" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."citation_pages_scanned"("p_urls" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."citation_pages_scanned"("p_urls" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_due_ai_prompts"("p_limit" integer, "p_worker_id" "text", "p_lock_timeout_minutes" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_due_ai_prompts"("p_limit" integer, "p_worker_id" "text", "p_lock_timeout_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."claim_due_ai_prompts"("p_limit" integer, "p_worker_id" "text", "p_lock_timeout_minutes" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_instance_owner"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_instance_owner"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_scheduled_record"("p_record_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_scheduled_record"("p_record_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."claim_scheduled_record"("p_record_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_sl_snapshots_for_polling"("batch_size" integer, "max_age_minutes" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_sl_snapshots_for_polling"("batch_size" integer, "max_age_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."claim_sl_snapshots_for_polling"("batch_size" integer, "max_age_minutes" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."clear_stale_ai_prompt_locks"("p_timeout_minutes" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."clear_stale_ai_prompt_locks"("p_timeout_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."clear_stale_ai_prompt_locks"("p_timeout_minutes" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."comments_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."comments_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."comments_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."comments_set_thread"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."comments_set_thread"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."comments_set_thread"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."comments_touch"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."comments_touch"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."comments_touch"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb", "p_error_message" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb", "p_error_message" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."complete_sitemap_sync_job"("p_job_id" "uuid", "p_status" "text", "p_stats" "jsonb", "p_error_message" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."complete_sl_snapshot"("p_snapshot_id" "text", "p_threads_created" integer, "p_error_message" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."complete_sl_snapshot"("p_snapshot_id" "text", "p_threads_created" integer, "p_error_message" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."complete_sl_snapshot"("p_snapshot_id" "text", "p_threads_created" integer, "p_error_message" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."configure_seeded_agent_columns"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."configure_seeded_agent_columns"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."configure_seeded_agent_columns"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."consume_credits"("p_org_id" "uuid", "p_credits" numeric, "p_entry" "text", "p_key" "text", "p_workspace_id" "uuid", "p_user_id" "uuid", "p_feature" "text", "p_run_id" "uuid", "p_context" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_credits"("p_org_id" "uuid", "p_credits" numeric, "p_entry" "text", "p_key" "text", "p_workspace_id" "uuid", "p_user_id" "uuid", "p_feature" "text", "p_run_id" "uuid", "p_context" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."consume_credits"("p_org_id" "uuid", "p_credits" numeric, "p_entry" "text", "p_key" "text", "p_workspace_id" "uuid", "p_user_id" "uuid", "p_feature" "text", "p_run_id" "uuid", "p_context" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_graph_workspaces"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_graph_workspaces"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_graph_workspaces"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_ideas_nearest_pages"("p_workspace_id" "uuid", "p_vectors" "text"[], "p_k" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_ideas_nearest_pages"("p_workspace_id" "uuid", "p_vectors" "text"[], "p_k" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_ideas_nearest_pages"("p_workspace_id" "uuid", "p_vectors" "text"[], "p_k" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_pages_claim_for_embedding"("p_workspace_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_pages_claim_for_embedding"("p_workspace_id" "uuid", "p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_pages_claim_for_embedding"("p_workspace_id" "uuid", "p_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_pages_claim_titles"("p_workspace_id" "uuid", "p_limit" integer, "p_backoff_hours" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_pages_claim_titles"("p_workspace_id" "uuid", "p_limit" integer, "p_backoff_hours" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_pages_claim_titles"("p_workspace_id" "uuid", "p_limit" integer, "p_backoff_hours" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_pages_set_embeddings"("p_workspace_id" "uuid", "p_rows" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_pages_set_embeddings"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_pages_set_embeddings"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_pages_set_titles"("p_workspace_id" "uuid", "p_rows" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_pages_set_titles"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_pages_set_titles"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_pages_upsert"("p_workspace_id" "uuid", "p_rows" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_pages_upsert"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_pages_upsert"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_email_preference_on_signup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_email_preference_on_signup"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_email_preference_on_signup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_profile_for_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_profile_for_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_profile_for_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "supabase_auth_admin";



REVOKE ALL ON FUNCTION "public"."dataforseo_cache_lookup"("p_kind" "text", "p_keys" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."dataforseo_cache_lookup"("p_kind" "text", "p_keys" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."dataforseo_cache_lookup"("p_kind" "text", "p_keys" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."deactivate_expired_trials"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."deactivate_expired_trials"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."deactivate_expired_trials"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."demote_competitor_brand"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."demote_competitor_brand"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."demote_competitor_brand"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text") TO "service_role";



GRANT ALL ON TABLE "public"."domain_authority" TO "service_role";



REVOKE ALL ON FUNCTION "public"."domain_authority_lookup"("p_domains" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."domain_authority_lookup"("p_domains" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."domain_authority_lookup"("p_domains" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."domain_authority_upsert"("p_rows" "jsonb", "p_ttl_days" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."domain_authority_upsert"("p_rows" "jsonb", "p_ttl_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."domain_authority_upsert"("p_rows" "jsonb", "p_ttl_days" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."domain_norm"("p_url" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."domain_norm"("p_url" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."domain_norm"("p_url" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."drop_personal_connections_on_leave"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."drop_personal_connections_on_leave"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enable_prompts_within_limit"("p_workspace_id" "uuid", "p_ids" "uuid"[], "p_partial" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enable_prompts_within_limit"("p_workspace_id" "uuid", "p_ids" "uuid"[], "p_partial" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."enable_prompts_within_limit"("p_workspace_id" "uuid", "p_ids" "uuid"[], "p_partial" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."enforce_instance_signup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enforce_instance_signup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."enforce_website_limit"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enforce_website_limit"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_website_limit"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."ensure_plan_credits"("p_org_id" "uuid", "p_at" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ensure_plan_credits"("p_org_id" "uuid", "p_at" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."ensure_plan_credits"("p_org_id" "uuid", "p_at" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."find_stale_ai_prompt_locks"("p_timeout_minutes" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."find_stale_ai_prompt_locks"("p_timeout_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."find_stale_ai_prompt_locks"("p_timeout_minutes" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."generate_share_token"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."generate_share_token"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_share_token"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."generate_unsubscribe_token"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."generate_unsubscribe_token"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_unsubscribe_token"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."generate_url_hash"("url_text" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."generate_url_hash"("url_text" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_url_hash"("url_text" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_ai_usage_by_workspace"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ai_usage_by_workspace"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_ai_usage_by_workspace"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_ai_usage_daily"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ai_usage_daily"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_ai_usage_daily"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_ai_usage_features"("p_start" timestamp with time zone, "p_end" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ai_usage_features"("p_start" timestamp with time zone, "p_end" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_ai_usage_features"("p_start" timestamp with time zone, "p_end" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_ai_usage_summary"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ai_usage_summary"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_ai_usage_summary"("p_start" timestamp with time zone, "p_end" timestamp with time zone, "p_feature" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_allowed_ai_models_for_workspace"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_allowed_ai_models_for_workspace"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_allowed_ai_models_for_workspace"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_credit_overview"("p_org_id" "uuid", "p_recent" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_credit_overview"("p_org_id" "uuid", "p_recent" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_credit_overview"("p_org_id" "uuid", "p_recent" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_credit_status"("p_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_credit_status"("p_org_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_credit_status"("p_org_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_invitation_details"("invitation_token_param" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_invitation_details"("invitation_token_param" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_invitation_details"("invitation_token_param" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_org_limits"("p_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_org_limits"("p_org_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_org_limits"("p_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_organization_subscription_data"("p_organization_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_organization_subscription_data"("p_organization_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_organization_subscription_data"("p_organization_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_task_status_counts"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_task_status_counts"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_task_status_counts"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_user_workspaces"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_user_workspaces"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_user_workspaces"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."grant_due_plan_credits"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."grant_due_plan_credits"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."grant_due_plan_credits"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."grant_plan_credits"("p_org_id" "uuid", "p_credits" numeric, "p_period_ref" "text", "p_expires_at" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."grant_plan_credits"("p_org_id" "uuid", "p_credits" numeric, "p_period_ref" "text", "p_expires_at" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."grant_plan_credits"("p_org_id" "uuid", "p_credits" numeric, "p_period_ref" "text", "p_expires_at" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."grant_topup_credits"("p_org_id" "uuid", "p_credits" integer, "p_order_ref" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."grant_topup_credits"("p_org_id" "uuid", "p_credits" integer, "p_order_ref" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."grant_topup_credits"("p_org_id" "uuid", "p_credits" integer, "p_order_ref" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."grid_column_delete"("p_property_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."grid_column_delete"("p_property_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."grid_column_delete"("p_property_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."grid_column_retype"("p_property_id" "uuid", "p_new_type" "text", "p_new_config" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."grid_column_retype"("p_property_id" "uuid", "p_new_type" "text", "p_new_config" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."grid_column_retype"("p_property_id" "uuid", "p_new_type" "text", "p_new_config" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."grid_columns_reorder"("p_grid_id" "uuid", "p_keys" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."grid_columns_reorder"("p_grid_id" "uuid", "p_keys" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."gsc_coverage_state_counts"("p_workspace_id" "uuid", "p_site_url" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."gsc_coverage_state_counts"("p_workspace_id" "uuid", "p_site_url" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."gsc_coverage_state_counts"("p_workspace_id" "uuid", "p_site_url" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."gsc_create_sync_status"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."gsc_create_sync_status"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."gsc_create_sync_status"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."gsc_indexing_sections"("p_workspace_id" "uuid", "p_site_url" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."gsc_indexing_sections"("p_workspace_id" "uuid", "p_site_url" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."gsc_indexing_sections"("p_workspace_id" "uuid", "p_site_url" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."increment_shared_report_views"("p_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."increment_shared_report_views"("p_report_id" "uuid") TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ai_prompts" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_prompts" TO "service_role";



REVOKE ALL ON FUNCTION "public"."insert_prompts_within_limit"("p_workspace_id" "uuid", "p_rows" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."insert_prompts_within_limit"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."insert_prompts_within_limit"("p_workspace_id" "uuid", "p_rows" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_primary_domain"("workspace_uuid" "uuid", "domain_text" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_primary_domain"("workspace_uuid" "uuid", "domain_text" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_primary_domain"("workspace_uuid" "uuid", "domain_text" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_user_org_admin"("p_org_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_user_org_admin"("p_org_id" "uuid", "p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_user_org_admin"("p_org_id" "uuid", "p_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_user_org_member"("p_org_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_user_org_member"("p_org_id" "uuid", "p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_user_org_member"("p_org_id" "uuid", "p_user_id" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."keyword_facts" TO "service_role";



REVOKE ALL ON FUNCTION "public"."keyword_facts_lookup"("p_keywords" "text"[], "p_country" "text", "p_language" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."keyword_facts_lookup"("p_keywords" "text"[], "p_country" "text", "p_language" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."keyword_facts_lookup"("p_keywords" "text"[], "p_country" "text", "p_language" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."keyword_facts_upsert"("p_rows" "jsonb", "p_ttl_days" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."keyword_facts_upsert"("p_rows" "jsonb", "p_ttl_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."keyword_facts_upsert"("p_rows" "jsonb", "p_ttl_days" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."kw_norm"("p_keyword" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."kw_norm"("p_keyword" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."kw_norm"("p_keyword" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."link_prospect_counts"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."link_prospect_counts"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."link_prospect_counts"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."link_prospects_queue"("p_workspace_id" "uuid", "p_status" "text", "p_search" "text", "p_limit" integer, "p_offset" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."link_prospects_queue"("p_workspace_id" "uuid", "p_status" "text", "p_search" "text", "p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."link_prospects_queue"("p_workspace_id" "uuid", "p_status" "text", "p_search" "text", "p_limit" integer, "p_offset" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."list_prompt_tags"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_prompt_tags"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."list_prompt_tags"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."list_workspace_images"("p_workspace_id" "uuid", "p_query" "text", "p_limit" integer, "p_offset" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_workspace_images"("p_workspace_id" "uuid", "p_query" "text", "p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."list_workspace_images"("p_workspace_id" "uuid", "p_query" "text", "p_limit" integer, "p_offset" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."lock_org_prompt_limit"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."lock_org_prompt_limit"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."lock_org_prompt_limit"("p_workspace_id" "uuid") TO "service_role";






REVOKE ALL ON FUNCTION "public"."merchant_normalize_name"("n" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."merchant_normalize_name"("n" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."merchant_normalize_name"("n" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."monitoring_job_health"("p_overdue" interval) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."monitoring_job_health"("p_overdue" interval) TO "service_role";



REVOKE ALL ON FUNCTION "public"."org_limits_internal"("p_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."org_limits_internal"("p_org_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."org_limits_internal"("p_org_id" "uuid") TO "service_role";









REVOKE ALL ON FUNCTION "public"."perception_prompts_cap"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."perception_prompts_cap"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."perception_prompts_cap"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."plan_credit_cycle"("p_anchor" timestamp with time zone, "p_at" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."plan_credit_cycle"("p_anchor" timestamp with time zone, "p_at" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."plan_credit_cycle"("p_anchor" timestamp with time zone, "p_at" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."plan_grant_cycle_ref"("p_source_ref" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."plan_grant_cycle_ref"("p_source_ref" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."plan_grant_cycle_ref"("p_source_ref" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."prevent_role_self_change"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prevent_role_self_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_role_self_change"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."prompt_names_own_brand"("p_workspace_id" "uuid", "p_text" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prompt_names_own_brand"("p_workspace_id" "uuid", "p_text" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."prompt_names_own_brand"("p_workspace_id" "uuid", "p_text" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."prompt_tags_detach"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prompt_tags_detach"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prompt_tags_detach"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."prune_agent_input_mappings"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prune_agent_input_mappings"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prune_agent_input_mappings"() TO "service_role";



REVOKE ALL ON PROCEDURE "public"."prune_by_age"(IN "p_table" "regclass", IN "p_column" "text", IN "p_keep" interval, IN "p_batch" integer, IN "p_max_batches" integer) FROM PUBLIC;
GRANT ALL ON PROCEDURE "public"."prune_by_age"(IN "p_table" "regclass", IN "p_column" "text", IN "p_keep" interval, IN "p_batch" integer, IN "p_max_batches" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."prune_global_knowledge"("p_grace_days" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prune_global_knowledge"("p_grace_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."prune_global_knowledge"("p_grace_days" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."queue_sitemap_sync_job"("p_sitemap_config_id" "uuid", "p_job_type" "text", "p_priority" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."queue_sitemap_sync_job"("p_sitemap_config_id" "uuid", "p_job_type" "text", "p_priority" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."queue_sitemap_sync_job"("p_sitemap_config_id" "uuid", "p_job_type" "text", "p_priority" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_patch"("p_record_id" "uuid", "p_values" "jsonb", "p_clear" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_patch"("p_record_id" "uuid", "p_values" "jsonb", "p_clear" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_decide"("p_record_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_decide"("p_record_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."records_decide"("p_record_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_enrich_bulk"("p_rows" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_enrich_bulk"("p_rows" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."records_enrich_bulk"("p_rows" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_pending_for_column"("p_grid_id" "uuid", "p_key" "text", "p_limit" integer, "p_order_key" "text", "p_order_type" "text", "p_order_dir" "text", "p_agent_id" "uuid", "p_required" "text"[], "p_max_failures" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_pending_for_column"("p_grid_id" "uuid", "p_key" "text", "p_limit" integer, "p_order_key" "text", "p_order_type" "text", "p_order_dir" "text", "p_agent_id" "uuid", "p_required" "text"[], "p_max_failures" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_query"("p_grid_id" "uuid", "p_filters" "jsonb", "p_sorts" "jsonb", "p_search" "text", "p_limit" integer, "p_offset" integer, "p_match" "text", "p_scope" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_query"("p_grid_id" "uuid", "p_filters" "jsonb", "p_sorts" "jsonb", "p_search" "text", "p_limit" integer, "p_offset" integer, "p_match" "text", "p_scope" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."relabel_prompt_branding"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."relabel_prompt_branding"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."relabel_prompt_branding"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."release_ai_prompt_lock"("p_prompt_id" "uuid", "p_success" boolean, "p_error_message" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."release_ai_prompt_lock"("p_prompt_id" "uuid", "p_success" boolean, "p_error_message" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."release_ai_prompt_lock"("p_prompt_id" "uuid", "p_success" boolean, "p_error_message" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."release_ai_prompt_locks"("p_prompt_ids" "uuid"[], "p_success" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."release_ai_prompt_locks"("p_prompt_ids" "uuid"[], "p_success" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."release_ai_prompt_locks"("p_prompt_ids" "uuid"[], "p_success" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."review_pending"("p_workspace_id" "uuid", "p_limit" integer, "p_offset" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."review_pending"("p_workspace_id" "uuid", "p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."review_pending"("p_workspace_id" "uuid", "p_limit" integer, "p_offset" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."schema_health"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."schema_health"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."schema_health"() TO "service_role";






REVOKE ALL ON FUNCTION "public"."secrets_maintain_lookup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."secrets_maintain_lookup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."seed_workspace_grids"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."seed_workspace_grids"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."seed_workspace_grids"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."seed_workspace_grids_on_create"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."seed_workspace_grids_on_create"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."seed_workspace_grids_on_create"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."seo_coverage_claim"("p_kind" "text", "p_subject" "text", "p_market" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."seo_coverage_claim"("p_kind" "text", "p_subject" "text", "p_market" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_created_by"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_created_by"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_created_by"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_share_token"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_share_token"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_share_token"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."shopping_catalog_overview"("p_workspace_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."shopping_catalog_overview"("p_workspace_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."shopping_catalog_overview"("p_workspace_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."should_send_snapshot_email"("p_email" "text", "p_email_type" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."should_send_snapshot_email"("p_email" "text", "p_email_type" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."should_send_snapshot_email"("p_email" "text", "p_email_type" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."site_health_issues"("p_workspace_id" "uuid", "p_site_id" "uuid", "p_check_id" "text", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."site_health_issues"("p_workspace_id" "uuid", "p_site_id" "uuid", "p_check_id" "text", "p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."site_health_issues"("p_workspace_id" "uuid", "p_site_id" "uuid", "p_check_id" "text", "p_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."site_health_overview"("p_workspace_id" "uuid", "p_site_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."site_health_overview"("p_workspace_id" "uuid", "p_site_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."site_health_overview"("p_workspace_id" "uuid", "p_site_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."site_health_sites_assign_slot"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."site_health_sites_assign_slot"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."site_health_sites_assign_slot"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."site_health_status"("p_workspace_id" "uuid", "p_site_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."site_health_status"("p_workspace_id" "uuid", "p_site_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."site_health_status"("p_workspace_id" "uuid", "p_site_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."stamp_enrichment_provenance"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."stamp_enrichment_provenance"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."stamp_enrichment_provenance"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_onboarding_to_jwt"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sync_onboarding_to_jwt"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_onboarding_to_jwt"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_prompt_models_for_org"("p_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sync_prompt_models_for_org"("p_org_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_prompt_models_for_org"("p_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_workspace_tracking_for_billing"("p_grace_days" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sync_workspace_tracking_for_billing"("p_grace_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_workspace_tracking_for_billing"("p_grace_days" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."thread_save_draft"("p_thread_id" "uuid", "p_workspace_id" "uuid", "p_draft" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."thread_save_draft"("p_thread_id" "uuid", "p_workspace_id" "uuid", "p_draft" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."thread_save_draft"("p_thread_id" "uuid", "p_workspace_id" "uuid", "p_draft" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."threads_decide"("p_thread_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text", "p_reply_url" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."threads_decide"("p_thread_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text", "p_reply_url" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."threads_decide"("p_thread_ids" "uuid"[], "p_workspace_id" "uuid", "p_action" "text", "p_reply_url" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."threads_queue"("p_workspace_id" "uuid", "p_statuses" "text"[], "p_search" "text", "p_mention_types" "text"[], "p_limit" integer, "p_offset" integer, "p_sort" "text", "p_dir" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."threads_queue"("p_workspace_id" "uuid", "p_statuses" "text"[], "p_search" "text", "p_mention_types" "text"[], "p_limit" integer, "p_offset" integer, "p_sort" "text", "p_dir" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."threads_queue"("p_workspace_id" "uuid", "p_statuses" "text"[], "p_search" "text", "p_mention_types" "text"[], "p_limit" integer, "p_offset" integer, "p_sort" "text", "p_dir" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."trg_sync_brand_profile"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."trg_sync_brand_profile"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."trg_sync_brand_profile"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."trg_sync_competitor"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."trg_sync_competitor"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."trg_sync_competitor"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_organization_subscription_polar"("p_org_id" "uuid", "p_user_id" "uuid", "p_plan_id" "uuid", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_polar_subscription_id" "text", "p_billing_period" "text", "p_checkout_email" "text", "p_polar_customer_id" "text", "p_polar_checkout_id" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_organization_subscription_polar"("p_org_id" "uuid", "p_user_id" "uuid", "p_plan_id" "uuid", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_polar_subscription_id" "text", "p_billing_period" "text", "p_checkout_email" "text", "p_polar_customer_id" "text", "p_polar_checkout_id" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_organization_subscription_polar"("p_org_id" "uuid", "p_user_id" "uuid", "p_plan_id" "uuid", "p_status" "text", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_polar_subscription_id" "text", "p_billing_period" "text", "p_checkout_email" "text", "p_polar_customer_id" "text", "p_polar_checkout_id" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_prompt_execution_count"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_prompt_execution_count"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_prompt_execution_count"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_prompt_tags"("p_workspace_id" "uuid", "p_prompt_ids" "uuid"[], "p_add" "uuid"[], "p_remove" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_prompt_tags"("p_workspace_id" "uuid", "p_prompt_ids" "uuid"[], "p_add" "uuid"[], "p_remove" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_prompt_tags"("p_workspace_id" "uuid", "p_prompt_ids" "uuid"[], "p_add" "uuid"[], "p_remove" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_updated_at_column"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_user_onboarding_metadata"("p_user_id" "uuid", "p_onboarding_complete" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_user_onboarding_metadata"("p_user_id" "uuid", "p_onboarding_complete" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_user_onboarding_metadata"("p_user_id" "uuid", "p_onboarding_complete" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."upsert_workspace_brand"("p_workspace_id" "uuid", "p_kind" "text", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upsert_workspace_brand"("p_workspace_id" "uuid", "p_kind" "text", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."upsert_workspace_brand"("p_workspace_id" "uuid", "p_kind" "text", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."upsert_workspace_merchant"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upsert_workspace_merchant"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."upsert_workspace_merchant"("p_workspace_id" "uuid", "p_name" "text", "p_domain" "text", "p_aliases" "text"[], "p_alias_domains" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."vendor_spend_since"("p_provider" "text", "p_since" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."vendor_spend_since"("p_provider" "text", "p_since" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vendor_spend_since"("p_provider" "text", "p_since" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."workspace_brand_aliases_relabel_branding"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."workspace_brand_aliases_relabel_branding"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."workspace_brand_aliases_relabel_branding"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."workspace_brands_relabel_branding"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."workspace_brands_relabel_branding"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."workspace_brands_relabel_branding"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."workspaces_lock_organization"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."workspaces_lock_organization"() TO "service_role";




































GRANT SELECT,INSERT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."admin_audit_log" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."agent_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_messages" TO "service_role";



GRANT ALL ON TABLE "public"."agent_results" TO "service_role";



GRANT ALL ON TABLE "public"."agent_run_sources" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."agent_threads" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_threads" TO "service_role";



GRANT ALL ON TABLE "public"."agent_tool_calls" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."agent_triggers" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_triggers" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."agents" TO "authenticated";
GRANT ALL ON TABLE "public"."agents" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ai_competitors" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_competitors" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ai_platform_grants" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_platform_grants" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ai_prompt_execution_dlq" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_prompt_execution_dlq" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ai_prompt_executions" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_prompt_executions" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ai_shopping_results" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_shopping_results" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ai_topics" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_topics" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."api_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."api_audit_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."api_audit_log_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."api_audit_log_id_seq" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."api_keys" TO "authenticated";
GRANT ALL ON TABLE "public"."api_keys" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("organization_id") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("name") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("key_prefix") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("scopes") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("last_used_at") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("expires_at") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("revoked_at") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("created_by") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT("workspace_ids") ON TABLE "public"."api_keys" TO "authenticated";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."api_usage_daily" TO "authenticated";
GRANT ALL ON TABLE "public"."api_usage_daily" TO "service_role";



GRANT ALL ON SEQUENCE "public"."api_usage_daily_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."api_usage_daily_id_seq" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."backlink_scan_runs" TO "authenticated";
GRANT ALL ON TABLE "public"."backlink_scan_runs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."backlink_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."backlink_settings" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."billing_addon_products" TO "authenticated";
GRANT ALL ON TABLE "public"."billing_addon_products" TO "service_role";



GRANT ALL ON TABLE "public"."bing_crawl_daily" TO "service_role";



GRANT ALL ON TABLE "public"."bing_pages" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."bing_site_configs" TO "authenticated";
GRANT ALL ON TABLE "public"."bing_site_configs" TO "service_role";



GRANT ALL ON TABLE "public"."bing_sync_status" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."brain_file_chunks" TO "authenticated";
GRANT ALL ON TABLE "public"."brain_file_chunks" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."brain_files" TO "authenticated";
GRANT ALL ON TABLE "public"."brain_files" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."brain_groups" TO "authenticated";
GRANT ALL ON TABLE "public"."brain_groups" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."brain_items" TO "authenticated";
GRANT ALL ON TABLE "public"."brain_items" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."brain_website_pages" TO "authenticated";
GRANT ALL ON TABLE "public"."brain_website_pages" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."brand_profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."brand_profiles" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."canvas_versions" TO "authenticated";
GRANT ALL ON TABLE "public"."canvas_versions" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."canvases" TO "authenticated";
GRANT ALL ON TABLE "public"."canvases" TO "service_role";



GRANT ALL ON TABLE "public"."chat_state_cache" TO "service_role";



GRANT ALL ON TABLE "public"."chat_state_lists" TO "service_role";



GRANT ALL ON SEQUENCE "public"."chat_state_lists_seq_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."chat_state_lists_seq_seq" TO "service_role";



GRANT ALL ON TABLE "public"."chat_state_locks" TO "service_role";



GRANT ALL ON TABLE "public"."chat_state_queues" TO "service_role";



GRANT ALL ON SEQUENCE "public"."chat_state_queues_seq_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."chat_state_queues_seq_seq" TO "service_role";



GRANT ALL ON TABLE "public"."chat_state_subscriptions" TO "service_role";



GRANT ALL ON TABLE "public"."citation_page_links" TO "service_role";



GRANT ALL ON TABLE "public"."citation_pages" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."cms_mappings" TO "authenticated";
GRANT ALL ON TABLE "public"."cms_mappings" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."cms_publish_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."cms_publish_logs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."comments" TO "authenticated";
GRANT ALL ON TABLE "public"."comments" TO "service_role";



GRANT DELETE ON TABLE "public"."connections" TO "authenticated";
GRANT ALL ON TABLE "public"."connections" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("workspace_id"),INSERT("workspace_id") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("provider"),INSERT("provider") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("name"),INSERT("name"),UPDATE("name") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("config"),INSERT("config"),UPDATE("config") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("is_active"),INSERT("is_active"),UPDATE("is_active") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("last_used_at"),INSERT("last_used_at"),UPDATE("last_used_at") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("updated_at"),UPDATE("updated_at") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("integration_type"),INSERT("integration_type"),UPDATE("integration_type") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("provider_category"),INSERT("provider_category"),UPDATE("provider_category") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("description"),INSERT("description"),UPDATE("description") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("features"),INSERT("features"),UPDATE("features") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("is_default"),INSERT("is_default"),UPDATE("is_default") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("usage_count"),INSERT("usage_count"),UPDATE("usage_count") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("secret_id") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("owner_user_id") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("owner_key") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("connected_by") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("transport") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("status") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("status_detail") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("status_changed_at") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("token_expires_at") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("account_label") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("tools_snapshot") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("tools_synced_at") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT("tool_permissions") ON TABLE "public"."connections" TO "authenticated";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."content_briefs" TO "authenticated";
GRANT ALL ON TABLE "public"."content_briefs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."content_idea_runs" TO "authenticated";
GRANT ALL ON TABLE "public"."content_idea_runs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."content_ideas" TO "authenticated";
GRANT ALL ON TABLE "public"."content_ideas" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."content_pages" TO "authenticated";
GRANT ALL ON TABLE "public"."content_pages" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."credit_grants" TO "authenticated";
GRANT ALL ON TABLE "public"."credit_grants" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."credit_holds" TO "authenticated";
GRANT ALL ON TABLE "public"."credit_holds" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."organizations" TO "authenticated";
GRANT ALL ON TABLE "public"."organizations" TO "service_role";



GRANT ALL ON TABLE "public"."credit_balance" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."credit_ledger" TO "authenticated";
GRANT ALL ON TABLE "public"."credit_ledger" TO "service_role";



GRANT ALL ON TABLE "public"."dataforseo_cache" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."documents" TO "authenticated";
GRANT ALL ON TABLE "public"."documents" TO "service_role";



GRANT ALL ON TABLE "public"."domain_contacts" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."edge_rules" TO "authenticated";
GRANT ALL ON TABLE "public"."edge_rules" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."email_preferences" TO "authenticated";
GRANT ALL ON TABLE "public"."email_preferences" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ga_property_conversion_events" TO "authenticated";
GRANT ALL ON TABLE "public"."ga_property_conversion_events" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."ga_sync_status" TO "authenticated";
GRANT ALL ON TABLE "public"."ga_sync_status" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."grid_columns" TO "authenticated";
GRANT ALL ON TABLE "public"."grid_columns" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."grid_views" TO "authenticated";
GRANT ALL ON TABLE "public"."grid_views" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."grids" TO "authenticated";
GRANT ALL ON TABLE "public"."grids" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gsc_branded_keywords" TO "authenticated";
GRANT ALL ON TABLE "public"."gsc_branded_keywords" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gsc_content_groups" TO "authenticated";
GRANT ALL ON TABLE "public"."gsc_content_groups" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gsc_indexing_daily" TO "authenticated";
GRANT ALL ON TABLE "public"."gsc_indexing_daily" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gsc_pages" TO "authenticated";
GRANT ALL ON TABLE "public"."gsc_pages" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gsc_site_configs" TO "authenticated";
GRANT ALL ON TABLE "public"."gsc_site_configs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gsc_sync_status" TO "authenticated";
GRANT ALL ON TABLE "public"."gsc_sync_status" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gsc_topic_clusters" TO "authenticated";
GRANT ALL ON TABLE "public"."gsc_topic_clusters" TO "service_role";



GRANT ALL ON TABLE "public"."install_pings" TO "service_role";



GRANT ALL ON TABLE "public"."install_update_contacts" TO "service_role";



GRANT ALL ON TABLE "public"."instance_settings" TO "service_role";



GRANT ALL ON TABLE "public"."lifecycle_email_log" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."link_prospects" TO "authenticated";
GRANT ALL ON TABLE "public"."link_prospects" TO "service_role";



GRANT ALL ON TABLE "public"."oauth_clients" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."org_addon_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."org_addon_subscriptions" TO "service_role";



GRANT ALL ON TABLE "public"."org_limit_overrides" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."organization_members" TO "authenticated";
GRANT ALL ON TABLE "public"."organization_members" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."organization_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."organization_subscriptions" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."organization_trials" TO "authenticated";
GRANT ALL ON TABLE "public"."organization_trials" TO "service_role";



GRANT ALL ON TABLE "public"."outreach_inbox_secrets" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."outreach_inboxes" TO "authenticated";
GRANT ALL ON TABLE "public"."outreach_inboxes" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."outreach_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."outreach_messages" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."outreach_suppressions" TO "authenticated";
GRANT ALL ON TABLE "public"."outreach_suppressions" TO "service_role";



GRANT ALL ON TABLE "public"."page_content" TO "service_role";



GRANT ALL ON TABLE "public"."page_outbound_links" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."perception_answers" TO "authenticated";
GRANT ALL ON TABLE "public"."perception_answers" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."perception_claim_overrides" TO "authenticated";
GRANT ALL ON TABLE "public"."perception_claim_overrides" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."perception_groups" TO "authenticated";
GRANT ALL ON TABLE "public"."perception_groups" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."perception_prompts" TO "authenticated";
GRANT ALL ON TABLE "public"."perception_prompts" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."perception_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."perception_settings" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."perception_terms" TO "authenticated";
GRANT ALL ON TABLE "public"."perception_terms" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."subscription_plan_base" TO "authenticated";
GRANT ALL ON TABLE "public"."subscription_plan_base" TO "service_role";
GRANT SELECT ON TABLE "public"."subscription_plan_base" TO "anon";



GRANT ALL ON TABLE "public"."plan_credit_entitlements" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."polar_checkouts" TO "authenticated";
GRANT ALL ON TABLE "public"."polar_checkouts" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."polar_customers" TO "authenticated";
GRANT ALL ON TABLE "public"."polar_customers" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."polar_events" TO "authenticated";
GRANT ALL ON TABLE "public"."polar_events" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."polar_orders" TO "authenticated";
GRANT ALL ON TABLE "public"."polar_orders" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."polar_refunds" TO "authenticated";
GRANT ALL ON TABLE "public"."polar_refunds" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."prompt_tags" TO "authenticated";
GRANT ALL ON TABLE "public"."prompt_tags" TO "service_role";



GRANT SELECT ON TABLE "public"."usage_events" TO "authenticated";
GRANT ALL ON TABLE "public"."usage_events" TO "service_role";



GRANT ALL ON TABLE "public"."provider_volume" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."record_agent_runs" TO "authenticated";
GRANT ALL ON TABLE "public"."record_agent_runs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."records" TO "authenticated";
GRANT ALL ON TABLE "public"."records" TO "service_role";



GRANT DELETE ON TABLE "public"."secrets" TO "authenticated";
GRANT ALL ON TABLE "public"."secrets" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."secrets" TO "authenticated";



GRANT SELECT("workspace_id") ON TABLE "public"."secrets" TO "authenticated";



GRANT SELECT("provider") ON TABLE "public"."secrets" TO "authenticated";



GRANT SELECT("key_name") ON TABLE "public"."secrets" TO "authenticated";



GRANT SELECT("created_by") ON TABLE "public"."secrets" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."secrets" TO "authenticated";



GRANT SELECT("updated_at") ON TABLE "public"."secrets" TO "authenticated";



GRANT ALL ON TABLE "public"."seo_coverage" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."seo_research_searches" TO "authenticated";
GRANT ALL ON TABLE "public"."seo_research_searches" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."shared_reports" TO "authenticated";
GRANT ALL ON TABLE "public"."shared_reports" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."shopping_catalog_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."shopping_catalog_categories" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."shopping_catalog_imports" TO "authenticated";
GRANT ALL ON TABLE "public"."shopping_catalog_imports" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."shopping_catalog_products" TO "authenticated";
GRANT ALL ON TABLE "public"."shopping_catalog_products" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."shopping_product_matches" TO "authenticated";
GRANT ALL ON TABLE "public"."shopping_product_matches" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."shopping_products" TO "authenticated";
GRANT ALL ON TABLE "public"."shopping_products" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."site_health_crawls" TO "authenticated";
GRANT ALL ON TABLE "public"."site_health_crawls" TO "service_role";



GRANT ALL ON SEQUENCE "public"."site_health_crawls_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."site_health_crawls_id_seq" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."site_health_evidence" TO "authenticated";
GRANT ALL ON TABLE "public"."site_health_evidence" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."site_health_fixes" TO "authenticated";
GRANT ALL ON TABLE "public"."site_health_fixes" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."site_health_issues" TO "authenticated";
GRANT ALL ON TABLE "public"."site_health_issues" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."site_health_page_analyses" TO "authenticated";
GRANT ALL ON TABLE "public"."site_health_page_analyses" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."site_health_pinned_urls" TO "authenticated";
GRANT ALL ON TABLE "public"."site_health_pinned_urls" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."site_health_sites" TO "authenticated";
GRANT ALL ON TABLE "public"."site_health_sites" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."sitemap_configs" TO "authenticated";
GRANT ALL ON TABLE "public"."sitemap_configs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."sitemap_sync_jobs" TO "authenticated";
GRANT ALL ON TABLE "public"."sitemap_sync_jobs" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."sitemap_urls" TO "authenticated";
GRANT ALL ON TABLE "public"."sitemap_urls" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."skills" TO "authenticated";
GRANT ALL ON TABLE "public"."skills" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."social_listening_pending_snapshots" TO "authenticated";
GRANT ALL ON TABLE "public"."social_listening_pending_snapshots" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."social_listening_serp_keywords" TO "authenticated";
GRANT ALL ON TABLE "public"."social_listening_serp_keywords" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."social_listening_thread_comments" TO "authenticated";
GRANT ALL ON TABLE "public"."social_listening_thread_comments" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."social_listening_thread_mentions" TO "authenticated";
GRANT ALL ON TABLE "public"."social_listening_thread_mentions" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."social_listening_threads" TO "authenticated";
GRANT ALL ON TABLE "public"."social_listening_threads" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."social_listening_tracked_keywords" TO "authenticated";
GRANT ALL ON TABLE "public"."social_listening_tracked_keywords" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."subscription_plan_prices" TO "authenticated";
GRANT ALL ON TABLE "public"."subscription_plan_prices" TO "service_role";
GRANT SELECT ON TABLE "public"."subscription_plan_prices" TO "anon";



GRANT ALL ON TABLE "public"."usage_feature_catalog" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."workspace_agent_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_agent_settings" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."workspaces" TO "authenticated";
GRANT ALL ON TABLE "public"."workspaces" TO "service_role";



GRANT ALL ON TABLE "public"."workspace_ai_spend" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."workspace_brand_aliases" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_brand_aliases" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."workspace_brands" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_brands" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."workspace_members" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_members" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."workspace_merchant_aliases" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_merchant_aliases" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."workspace_merchants" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_merchants" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";































