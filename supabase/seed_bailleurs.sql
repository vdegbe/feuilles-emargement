-- Initialisation des bailleurs connus pour FEUILLES D'EMARGEMENT
-- A executer une seule fois dans Supabase > SQL Editor.
INSERT INTO public.bailleurs (nom)
VALUES
  ('1001 Vies Habitat'),
  ('Emmaüs Habitat'),
  ('HÉNÉO'),
  ('IRP'),
  ('RLF'),
  ('RIVP'),
  ('TMH'),
  ('SEQENS'),
  ('Valophis')
ON CONFLICT (nom) DO UPDATE SET actif = TRUE;
