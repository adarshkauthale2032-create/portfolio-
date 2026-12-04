-- AI portfolio assistant: initial schema.
-- Safe to re-run: every statement is idempotent.
--
-- Access model: the FastAPI backend talks to Supabase with the service-role key
-- (server side only). Row Level Security is enabled on every table with no
-- policies for anon/authenticated, so the public anon key can neither read
-- nor write chat history or the knowledge base.

create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Anonymous chat history: one completed question/answer exchange per row.
-- No names, emails, phone numbers, IP addresses or auth data are stored.
-- ---------------------------------------------------------------------------
create table if not exists public.chat_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid        not null,
  question        text        not null check (char_length(question) between 1 and 4000),
  answer          text        not null check (char_length(answer) <= 32000),
  created_at      timestamptz not null default now()
);

create index if not exists chat_messages_conversation_created_idx
  on public.chat_messages (conversation_id, created_at desc);

alter table public.chat_messages enable row level security;
revoke all on table public.chat_messages from anon, authenticated;

-- ---------------------------------------------------------------------------
-- RAG knowledge base. The embedding dimension (768) must match the embedding
-- model configured in EMBEDDING_MODEL / EMBEDDING_DIMENSIONS (nomic-embed-text).
-- ---------------------------------------------------------------------------
create table if not exists public.portfolio_documents (
  id         uuid primary key default gen_random_uuid(),
  content    text        not null,
  embedding  extensions.vector(768) not null,
  metadata   jsonb       not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists portfolio_documents_embedding_idx
  on public.portfolio_documents using hnsw (embedding extensions.vector_cosine_ops);
create index if not exists portfolio_documents_metadata_idx
  on public.portfolio_documents using gin (metadata);
create unique index if not exists portfolio_documents_chunk_hash_idx
  on public.portfolio_documents ((metadata->>'chunk_hash'));

alter table public.portfolio_documents enable row level security;
revoke all on table public.portfolio_documents from anon, authenticated;

-- Semantic search used by the backend RAG service.
create or replace function public.match_portfolio_documents(
  query_embedding      extensions.vector(768),
  match_count          int   default 5,
  similarity_threshold float default 0.5,
  filter               jsonb default '{}'::jsonb
)
returns table (id uuid, content text, metadata jsonb, similarity float)
language sql stable
set search_path = public, extensions
as $$
  select d.id, d.content, d.metadata,
         1 - (d.embedding <=> query_embedding) as similarity
  from public.portfolio_documents d
  where d.metadata @> filter
    and 1 - (d.embedding <=> query_embedding) >= similarity_threshold
  order by d.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 20);
$$;

revoke all on function public.match_portfolio_documents(extensions.vector, int, float, jsonb) from public, anon, authenticated;
grant execute on function public.match_portfolio_documents(extensions.vector, int, float, jsonb) to service_role;
