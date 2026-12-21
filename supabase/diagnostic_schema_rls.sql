-- Diagnostic non destructif du schema FEUILLES D'EMARGEMENT
-- A executer dans Supabase > SQL Editor, puis copier le resultat.
SELECT
  table_name,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'bailleurs','residences','contacts','residence_contacts',
    'referentiels','transmissions','documents_transmission',
    'historique','profils'
  )
ORDER BY table_name, ordinal_position;

-- Etat RLS des tables metier
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'bailleurs','residences','contacts','residence_contacts',
    'referentiels','transmissions','documents_transmission',
    'historique','profils'
  )
ORDER BY c.relname;

-- Policies actuellement en place
SELECT
  schemaname, tablename, policyname, permissive,
  roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname IN ('public','storage')
ORDER BY schemaname, tablename, policyname;

-- Definition de la fonction d'administration si elle existe
SELECT
  p.proname,
  pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'est_administrateur';
