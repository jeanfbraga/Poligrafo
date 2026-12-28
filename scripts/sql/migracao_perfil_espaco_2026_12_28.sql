-- ===============================================================================
-- BANCO DE PERFIL — espaço (28/12/2026): 524 MB, acima dos 500 MB do plano gratuito
-- ===============================================================================
-- Rodar com: npm run sql:perfil -- --arquivo scripts/sql/migracao_perfil_espaco_2026_12_28.sql
-- Depois, um comando por vez (VACUUM não roda junto com outros):
--   npm run sql:perfil -- --sql "VACUUM (FULL, ANALYZE) public.<tabela>"
--   tabelas: ceap_fornecedores_ano, camara_votos_detalhados, tse_campanha_contas,
--            alesp_despesas, tse_eleitos, camara_producao_legislativa, camara_votacoes_master
--
-- Nenhum dado sai daqui. Os três índices são da coluna `id`, que nenhum código lê; quem garante
-- a unicidade e atende as consultas é a chave natural, que continua:
--   camara_votos_detalhados  uq_votos_deputado (id_deputado, id_votacao)
--   tse_campanha_contas      tse_campanha_contas_chave (sq_candidato, ano_eleicao, tipo, documento)
--   alesp_despesas           alesp_despesas_chave (matricula, ano, mes, tipo, documento)
--
-- Desfazer: ALTER TABLE public.<tabela> ADD PRIMARY KEY (id);
-- ===============================================================================

ALTER TABLE public.camara_votos_detalhados DROP CONSTRAINT IF EXISTS camara_votos_detalhados_pkey;
ALTER TABLE public.tse_campanha_contas DROP CONSTRAINT IF EXISTS tse_campanha_contas_pkey;
ALTER TABLE public.alesp_despesas DROP CONSTRAINT IF EXISTS alesp_despesas_pkey;
