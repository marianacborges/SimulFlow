-- SimulFlow — banco da sincronização (Supabase). É o mesmo SQL aplicado no projeto "simulflow" (São Paulo).
-- Para criar uma equipe, rode no SQL Editor (troque o código) e coloque o mesmo código em
-- config/app.json › nuvem › equipe:
--   insert into public.sf_equipes (codigo_hash, nome) values (public.sf_hash('sfe_SEU_CODIGO'), 'SimulFlow');

-- Dados do SimulFlow compartilhados por equipe: uma linha por equipe, com todos os dados num jsonb
-- e um número de versão que sobe a cada gravação. Ninguém acessa a tabela direto (RLS sem políticas):
-- só pelas funções abaixo, que exigem o código da equipe (guardado aqui apenas como hash SHA-256).
create table public.sf_equipes (
  codigo_hash text primary key,
  nome text not null default 'Equipe',
  dados jsonb not null default '{}'::jsonb,
  versao bigint not null default 0,
  atualizado_por text,
  atualizado_em timestamptz not null default now()
);

alter table public.sf_equipes enable row level security;
revoke all on table public.sf_equipes from anon, authenticated;

create or replace function public.sf_hash(p_codigo text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_codigo, ''), 'UTF8')), 'hex');
$$;

-- Lê os dados e a versão da equipe.
create or replace function public.sf_ler(p_codigo text)
returns table (versao bigint, dados jsonb, atualizado_em timestamptz, atualizado_por text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.versao, e.dados, e.atualizado_em, e.atualizado_por
  from public.sf_equipes e
  where e.codigo_hash = public.sf_hash(p_codigo);
$$;

-- Só a versão (consulta leve, para saber se há novidade).
create or replace function public.sf_versao(p_codigo text)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select e.versao from public.sf_equipes e where e.codigo_hash = public.sf_hash(p_codigo);
$$;

-- Grava só se a versão na nuvem ainda for a que o aparelho viu (controle otimista).
-- Devolve {ok:true, versao} ou {ok:false, conflito:true, versao} (outro aparelho gravou antes).
create or replace function public.sf_gravar(p_codigo text, p_dados jsonb, p_versao bigint, p_aparelho text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  h text := public.sf_hash(p_codigo);
  nova bigint;
  atual bigint;
begin
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Dados inválidos';
  end if;
  if pg_catalog.octet_length(p_dados::text) > 8000000 then
    raise exception 'Dados grandes demais para sincronizar (limite de 8 MB)';
  end if;
  -- "dados || p_dados": as chaves que o aparelho não envia são mantidas (um aparelho com uma versão
  -- mais antiga do site não conhece as coleções novas e não pode apagá-las ao gravar).
  update public.sf_equipes e
     set dados = e.dados || p_dados,
         versao = e.versao + 1,
         atualizado_por = left(coalesce(p_aparelho, ''), 80),
         atualizado_em = now()
   where e.codigo_hash = h and e.versao = p_versao
  returning e.versao into nova;
  if nova is null then
    select e.versao into atual from public.sf_equipes e where e.codigo_hash = h;
    if atual is null then
      raise exception 'Equipe não encontrada';
    end if;
    return jsonb_build_object('ok', false, 'conflito', true, 'versao', atual);
  end if;
  -- Aviso em tempo real para os aparelhos abertos (o tópico vem do hash, não revela o código).
  begin
    perform realtime.send(jsonb_build_object('versao', nova, 'por', left(coalesce(p_aparelho, ''), 80)), 'versao', 'sf-' || left(h, 24), false);
  exception when others then
    null; -- sem tempo real, os aparelhos ainda consultam a versão de tempos em tempos
  end;
  return jsonb_build_object('ok', true, 'versao', nova);
end;
$$;

revoke all on function public.sf_hash(text) from public;
revoke all on function public.sf_ler(text) from public;
revoke all on function public.sf_versao(text) from public;
revoke all on function public.sf_gravar(text, jsonb, bigint, text) from public;
grant execute on function public.sf_ler(text) to anon, authenticated;
grant execute on function public.sf_versao(text) to anon, authenticated;
grant execute on function public.sf_gravar(text, jsonb, bigint, text) to anon, authenticated;
