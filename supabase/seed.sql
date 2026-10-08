
-- Date exclusiv pentru dezvoltare locala.
-- Nu reprezinta documente legale oficiale.

insert into public.legal_documents (
  document_type,
  version,
  is_active
)
values
  ('terms', 'dev-0.1', true),
  ('privacy', 'dev-0.1', true)
on conflict (document_type, version)
do nothing;
