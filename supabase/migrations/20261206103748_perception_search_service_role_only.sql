-- The perception similarity lookups are called only by the background perception run, as the
-- service role. Signed-in users never call them, so they lose the execute grant. Orchly Cloud's
-- database already has these grants; this brings every other install in line with it.
revoke execute on function public.perception_nearest_groups(uuid, text, extensions.vector, integer) from authenticated;
revoke execute on function public.perception_nearest_terms(uuid, text, extensions.vector, integer) from authenticated;
