-- Read-only verification for a deployed project. Returns no contact, location, key or session values.
SELECT s.schema_version,
  (SELECT count(*) FROM pg_tables
   WHERE schemaname='waymate_private' AND rowsecurity
     AND tablename IN ('state','records','commands')) AS protected_tables,
  (SELECT count(*) FROM pg_indexes WHERE schemaname='waymate_private'
    AND indexname IN ('records_pkey','commands_pkey','state_pkey','records_owner','scheduled_work')) AS expected_indexes,
  (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
    AND has_schema_privilege(rolname,'waymate_private','usage')) AS exposed_roles,
  s.key_check IS NOT NULL AS storage_initialized
FROM waymate_private.state AS s
WHERE s.singleton;
