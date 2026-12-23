-- Read-only, catalog only (no application rows). Run before the migration and keep the output; run again to compare.
WITH t AS (
  SELECT c.* FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p')
), f AS (
  SELECT p.* FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('rls_auto_enable','update_updated_at')
)
SELECT jsonb_build_object(
  'run_as', current_user,
  'tables', (SELECT jsonb_object_agg(t.relname, jsonb_build_object('owner', pg_get_userbyid(t.relowner), 'rls', t.relrowsecurity,
    'grants', (SELECT jsonb_agg(x.g ORDER BY x.g) FROM (SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END || ':' || a.privilege_type
      || CASE WHEN a.is_grantable THEN '*' ELSE '' END AS g FROM aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) a) x),
    'column_grants', (SELECT jsonb_agg(attname || '=' || attacl::text ORDER BY attnum) FROM pg_attribute WHERE attrelid = t.oid AND attnum > 0 AND NOT attisdropped AND cardinality(attacl) > 0))) FROM t),
  'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.tablename, p.policyname) FROM pg_policies p WHERE p.schemaname = 'public'),
  'functions', (SELECT jsonb_object_agg(f.proname, jsonb_build_object('owner', pg_get_userbyid(f.proowner), 'config', f.proconfig, 'body_md5', md5(f.prosrc),
    'grants', (SELECT jsonb_agg(x.g ORDER BY x.g) FROM (SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END AS g
      FROM aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a) x))) FROM f),
  'default_table_grants', (SELECT jsonb_agg(x.g ORDER BY x.g) FROM (SELECT pg_get_userbyid(d.defaclrole) || '>' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END || ':' || a.privilege_type AS g
    FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a WHERE d.defaclobjtype = 'r' AND d.defaclnamespace IN (0, 'public'::regnamespace)) x)
) AS snapshot;
