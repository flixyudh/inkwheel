-- Parent permission page after KWS parent verification (Parent Verification proves the parent is
-- an adult; the parent then chooses the six permissions on Inkwheel's own page).
alter table consent add column if not exists parent_token_hash text;
alter table consent add column if not exists parent_token_expires timestamptz;
alter table consent add column if not exists kws_transaction_id text;
create index if not exists consent_parent_token_idx on consent (parent_token_hash);

