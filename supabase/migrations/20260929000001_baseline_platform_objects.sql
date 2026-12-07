-- Objects in schemas Supabase manages (auth.users triggers, storage buckets and policies, pg_cron
-- jobs) and function grants a schema dump leaves out. Runs after the baseline.

set search_path = "$user", public, extensions;
drop trigger if exists claim_instance_owner on auth.users;
CREATE TRIGGER claim_instance_owner AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION claim_instance_owner();

drop trigger if exists create_profile_on_signup on auth.users;
CREATE TRIGGER create_profile_on_signup AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION create_profile_for_user();

drop trigger if exists enforce_instance_signup on auth.users;
CREATE TRIGGER enforce_instance_signup BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION enforce_instance_signup();

drop trigger if exists on_auth_user_created on auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();

drop trigger if exists trigger_create_email_preference on auth.users;
CREATE TRIGGER trigger_create_email_preference AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION create_email_preference_on_signup();
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('agent-results', 'agent-results', false, 52428800, null),
  ('ai-responses', 'ai-responses', false, 26214400, null),
  ('attachments', 'attachments', true, 10485760, null),
  ('documents', 'documents', false, null, null),
  ('knowledge-base-documents', 'knowledge-base-documents', false, 10485760, '{application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,text/plain,text/markdown,text/csv}'::text[]),
  ('site-health-crawls', 'site-health-crawls', false, 52428800, '{application/gzip}'::text[])
on conflict (id) do nothing;
drop policy if exists "attachments: members delete own" on storage.objects;
create policy "attachments: members delete own" on storage.objects as permissive for delete to authenticated
  using (((bucket_id = 'attachments'::text) AND private.owns_storage_path(bucket_id, name)));

drop policy if exists "attachments: members read own" on storage.objects;
create policy "attachments: members read own" on storage.objects as permissive for select to authenticated
  using (((bucket_id = 'attachments'::text) AND private.owns_storage_path(bucket_id, name)));

drop policy if exists "attachments: members update own" on storage.objects;
create policy "attachments: members update own" on storage.objects as permissive for update to authenticated
  using (((bucket_id = 'attachments'::text) AND private.owns_storage_path(bucket_id, name)))
  with check (((bucket_id = 'attachments'::text) AND private.owns_storage_path(bucket_id, name)));

drop policy if exists "attachments: members upload own" on storage.objects;
create policy "attachments: members upload own" on storage.objects as permissive for insert to authenticated
  with check (((bucket_id = 'attachments'::text) AND private.owns_storage_path(bucket_id, name)));

drop policy if exists "documents: members delete own logo" on storage.objects;
create policy "documents: members delete own logo" on storage.objects as permissive for delete to authenticated
  using (((bucket_id = 'documents'::text) AND private.owns_storage_path(bucket_id, name)));

drop policy if exists "documents: members read own logo" on storage.objects;
create policy "documents: members read own logo" on storage.objects as permissive for select to authenticated
  using (((bucket_id = 'documents'::text) AND private.owns_storage_path(bucket_id, name)));

drop policy if exists "documents: members update own logo" on storage.objects;
create policy "documents: members update own logo" on storage.objects as permissive for update to authenticated
  using (((bucket_id = 'documents'::text) AND private.owns_storage_path(bucket_id, name)))
  with check (((bucket_id = 'documents'::text) AND private.owns_storage_path(bucket_id, name)));

drop policy if exists "documents: members upload own logo" on storage.objects;
create policy "documents: members upload own logo" on storage.objects as permissive for insert to authenticated
  with check (((bucket_id = 'documents'::text) AND private.owns_storage_path(bucket_id, name)));
select cron.schedule('deactivate-expired-trials', '0 * * * *', 'SELECT deactivate_expired_trials();');
select cron.schedule('grant-due-plan-credits', '5 * * * *', 'select public.grant_due_plan_credits();');
select cron.schedule('prune-agent-run-sources', '40 4 * * *', 'delete from public.agent_run_sources where created_at < now() - interval ''30 days''');
select cron.schedule('prune-ai-prompt-execution-dlq', '50 4 * * *', 'call public.prune_by_age(''public.ai_prompt_execution_dlq'', ''created_at'', interval ''30 days'')');
select cron.schedule('prune-ai-prompt-executions', '10 5 * * *', 'call public.prune_by_age(''public.ai_prompt_executions'', ''created_at'', interval ''180 days'')');
select cron.schedule('prune-global-knowledge', '20 4 * * 0', 'select public.prune_global_knowledge(30);');
select cron.schedule('prune-usage-events', '30 5 1 * *', 'call public.prune_by_age(''public.usage_events'', ''created_at'', interval ''13 months'')');
select cron.schedule('purge-cron-run-history', '20 2 * * *', 'delete from cron.job_run_details where start_time < now() - interval ''7 days''');
select cron.schedule('workspace-tracking-billing-sync', '30 3 * * *', 'select public.sync_workspace_tracking_for_billing(15);');
revoke all on function brain_nearest_items(uuid,vector,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function brain_nearest_items(uuid,vector,uuid,integer) to authenticated;
grant execute on function brain_nearest_items(uuid,vector,uuid,integer) to service_role;
revoke all on function match_page_content(uuid,vector,integer) from public, anon, authenticated, service_role;
grant execute on function match_page_content(uuid,vector,integer) to authenticated;
grant execute on function match_page_content(uuid,vector,integer) to service_role;
revoke all on function perception_nearest_groups(uuid,text,vector,integer) from public, anon, authenticated, service_role;
grant execute on function perception_nearest_groups(uuid,text,vector,integer) to authenticated;
grant execute on function perception_nearest_groups(uuid,text,vector,integer) to service_role;
revoke all on function perception_nearest_terms(uuid,text,vector,integer) from public, anon, authenticated, service_role;
grant execute on function perception_nearest_terms(uuid,text,vector,integer) to authenticated;
grant execute on function perception_nearest_terms(uuid,text,vector,integer) to service_role;
revoke all on function search_brand_brain(uuid,vector,text,uuid,integer,double precision) from public, anon, authenticated, service_role;
grant execute on function search_brand_brain(uuid,vector,text,uuid,integer,double precision) to authenticated;
grant execute on function search_brand_brain(uuid,vector,text,uuid,integer,double precision) to service_role;
