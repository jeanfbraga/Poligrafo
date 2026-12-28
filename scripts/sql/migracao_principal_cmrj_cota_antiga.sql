-- ===============================================================================
-- BANCO PRINCIPAL — remove a leitura antiga da cota da Câmara do Rio (28/12/2026)
-- ===============================================================================
-- Rodar com: npm run sql:principal -- --arquivo scripts/sql/migracao_principal_cmrj_cota_antiga.sql
-- Depois:    npm run sql:principal -- --sql "VACUUM (FULL, ANALYZE) public.cmrj_despesas"
--
-- 67.005 linhas sem data (2.405 valores repetidos a cada carga, ligados ao vereador pelo primeiro
-- nome). As certas têm data e vêm de scripts/etl/cmrj-planilha.ts. Apagadas com OK do dono, depois
-- de conferidas (quantidade, soma e ids) com a cópia local
-- .tmp_debug/backup/cmrj-despesas-2026-12-28.ndjson.gz.
-- ===============================================================================

DO $$
DECLARE
    apagadas INTEGER;
BEGIN
    DELETE FROM public.cmrj_despesas WHERE data_despesa IS NULL AND extraido_por = 'l4-xlsx-parse';
    GET DIAGNOSTICS apagadas = ROW_COUNT;
    IF apagadas NOT IN (0, 67005) THEN
        RAISE EXCEPTION 'Esperava apagar 67005 linhas, seriam %: nada foi apagado', apagadas;
    END IF;
END $$;
