-- ===============================================================================
-- MIGRAÇÃO — BANCO PRINCIPAL: recupera o espaço dos índices inchados da cota
-- ===============================================================================
-- Em 25/12/2026 o Principal tinha 479 MB (limite do plano gratuito: 500 MB; acima dele o banco
-- fica só leitura). Nenhum DADO é apagado. A causa foi corrigida em scripts/etl/ceap-diferenca.ts:
-- a carga apagava e regravava todos os anos da cota a cada 3 dias, e os índices não encolhem.
--
--   ceap_despesas_cache: 137 MB de índices para 642 mil linhas; refeitos, ~45 MB (estimativa).
--   anac_rab e cmrj_servidores: índice GIN repetido (mesma coluna, mesmo operador).
--
-- Rodar UM comando por vez, fora do horário das cargas: cada REINDEX cria o índice novo antes de
-- soltar o antigo, e os três juntos passariam de 500 MB por alguns segundos. O REINDEX bloqueia a
-- gravação na tabela (e a leitura pelo índice) enquanto roda.
--
-- Para desfazer os DROP:
--   CREATE INDEX idx_anac_rab_nome ON public.anac_rab USING gin (proprietario_nome gin_trgm_ops);
--   CREATE INDEX idx_cmrj_servidores_nome_trgm ON public.cmrj_servidores USING gin (nome gin_trgm_ops);
-- ===============================================================================

DROP INDEX IF EXISTS public.idx_anac_rab_nome;             -- = idx_anac_proprietario
DROP INDEX IF EXISTS public.idx_cmrj_servidores_nome_trgm; -- = idx_cmrj_serv_nome
REINDEX INDEX public.ceap_despesas_cache_pkey;
REINDEX INDEX public.idx_ceap_ano_casa_id;
REINDEX INDEX public.idx_ceap_deputado_ano;
