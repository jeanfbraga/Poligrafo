-- =============================================================================
-- POLÍGRAFO — Schema Completo do Banco de Dados (Supabase / PostgreSQL)
-- =============================================================================
-- Execute este arquivo inteiro no SQL Editor do Supabase para criar toda a
-- infraestrutura que o código da aplicação espera.
--
-- Requisitos: Supabase com PostgreSQL 15+
-- Idempotente: pode ser executado múltiplas vezes sem erro (IF NOT EXISTS).
-- =============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- EXTENSÕES
-- ─────────────────────────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_trgm; -- Busca fuzzy (ILIKE otimizado)

-- ═══════════════════════════════════════════════════════════════════════════════
-- 0. MODELO CANÔNICO UNIFICADO (Escalabilidade Nacional: Federal, Estadual e Municipal)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 0.1 politicos — Cadastro Unificado de Agentes Públicos
CREATE TABLE IF NOT EXISTS public.politicos (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cpf                TEXT UNIQUE,
    nome_civil         TEXT NOT NULL,
    nome_urna          TEXT,
    data_nascimento    DATE,
    uf_naturalidade    TEXT,
    foto_url           TEXT,
    biografia          TEXT,
    created_at         TIMESTAMPTZ DEFAULT NOW(),
    updated_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_politicos_nome_civil ON public.politicos USING gin (nome_civil gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_politicos_nome_urna ON public.politicos USING gin (nome_urna gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_politicos_cpf ON public.politicos (cpf);

ALTER TABLE public.politicos ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'politicos_select' AND tablename = 'politicos') THEN
        CREATE POLICY politicos_select ON public.politicos FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'politicos_service' AND tablename = 'politicos') THEN
        CREATE POLICY politicos_service ON public.politicos FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- 0.2 orgaos_publicos — Entidades da Administração Pública
CREATE TABLE IF NOT EXISTS public.orgaos_publicos (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    esfera             TEXT NOT NULL, -- 'FEDERAL', 'ESTADUAL', 'MUNICIPAL'
    poder              TEXT NOT NULL, -- 'EXECUTIVO', 'LEGISLATIVO', 'JUDICIARIO'
    uf                 TEXT,
    municipio          TEXT,
    nome               TEXT NOT NULL,
    sigla              TEXT,
    cnpj               TEXT,
    created_at         TIMESTAMPTZ DEFAULT NOW(),

    CONSTRAINT uq_orgaos_esfera_municipio UNIQUE (esfera, poder, uf, municipio, sigla)
);

CREATE INDEX IF NOT EXISTS idx_orgaos_uf_municipio ON public.orgaos_publicos (uf, municipio);
CREATE INDEX IF NOT EXISTS idx_orgaos_nome ON public.orgaos_publicos USING gin (nome gin_trgm_ops);

ALTER TABLE public.orgaos_publicos ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'orgaos_select' AND tablename = 'orgaos_publicos') THEN
        CREATE POLICY orgaos_select ON public.orgaos_publicos FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'orgaos_service' AND tablename = 'orgaos_publicos') THEN
        CREATE POLICY orgaos_service ON public.orgaos_publicos FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- 0.3 mandatos — Vínculo de Mandato entre Político e Órgão
CREATE TABLE IF NOT EXISTS public.mandatos (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    politico_id        UUID REFERENCES public.politicos(id) ON DELETE CASCADE,
    orgao_id           UUID REFERENCES public.orgaos_publicos(id) ON DELETE CASCADE,
    cargo              TEXT NOT NULL, -- 'PRESIDENTE', 'DEPUTADO_FEDERAL', 'SENADOR', 'GOVERNADOR', 'PREFEITO', 'VEREADOR'
    partido            TEXT,
    ano_inicio         INT NOT NULL,
    ano_fim            INT,
    situacao           TEXT DEFAULT 'TITULAR', -- 'TITULAR', 'SUPLENTE', 'AFASTADO'
    gabinete           TEXT,
    created_at         TIMESTAMPTZ DEFAULT NOW(),

    CONSTRAINT uq_mandato_politico_cargo_ano UNIQUE (politico_id, orgao_id, cargo, ano_inicio)
);

CREATE INDEX IF NOT EXISTS idx_mandatos_politico ON public.mandatos (politico_id);
CREATE INDEX IF NOT EXISTS idx_mandatos_orgao ON public.mandatos (orgao_id);
CREATE INDEX IF NOT EXISTS idx_mandatos_cargo ON public.mandatos (cargo);

ALTER TABLE public.mandatos ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'mandatos_select' AND tablename = 'mandatos') THEN
        CREATE POLICY mandatos_select ON public.mandatos FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'mandatos_service' AND tablename = 'mandatos') THEN
        CREATE POLICY mandatos_service ON public.mandatos FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- 0.4 despesas_publicas — Registro Canônico Unificado de Despesas
CREATE TABLE IF NOT EXISTS public.despesas_publicas (
    id                    BIGSERIAL PRIMARY KEY,
    politico_id           UUID REFERENCES public.politicos(id) ON DELETE SET NULL,
    mandato_id            UUID REFERENCES public.mandatos(id) ON DELETE SET NULL,
    orgao_id              UUID REFERENCES public.orgaos_publicos(id) ON DELETE SET NULL,
    tipo_despesa          TEXT NOT NULL,
    fornecedor_nome       TEXT,
    fornecedor_cnpj_cpf   TEXT,
    valor                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    data_despesa          TEXT,
    categoria_despesa     TEXT,
    descricao             TEXT,
    numero_documento      TEXT,
    fonte_url             TEXT,
    extraido_por          TEXT DEFAULT 'ETL_CANONICO',
    created_at            TIMESTAMPTZ DEFAULT NOW(),

    CONSTRAINT uq_despesa_publica UNIQUE (orgao_id, politico_id, fornecedor_cnpj_cpf, valor, data_despesa, numero_documento)
);

CREATE INDEX IF NOT EXISTS idx_despesas_politico ON public.despesas_publicas (politico_id);
CREATE INDEX IF NOT EXISTS idx_despesas_mandato ON public.despesas_publicas (mandato_id);
CREATE INDEX IF NOT EXISTS idx_despesas_orgao ON public.despesas_publicas (orgao_id);
CREATE INDEX IF NOT EXISTS idx_despesas_fornecedor_nome ON public.despesas_publicas USING gin (fornecedor_nome gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_despesas_fornecedor_doc ON public.despesas_publicas (fornecedor_cnpj_cpf);
CREATE INDEX IF NOT EXISTS idx_despesas_data ON public.despesas_publicas (data_despesa);

ALTER TABLE public.despesas_publicas ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'despesas_publicas_select' AND tablename = 'despesas_publicas') THEN
        CREATE POLICY despesas_publicas_select ON public.despesas_publicas FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'despesas_publicas_service' AND tablename = 'despesas_publicas') THEN
        CREATE POLICY despesas_publicas_service ON public.despesas_publicas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ═══════════════════════════════════════════════════════════════════════════════
-- 1. TABELAS BASE (INVESTIGAÇÃO & CACHES ESPECÍFICOS)
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.1 pesquisas — Cache de investigações (grafo serializado em JSONB)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pesquisas (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    termo_busca   TEXT NOT NULL,
    cpf_raiz      TEXT,
    grafo_dados   JSONB,
    atualizado_em TIMESTAMPTZ DEFAULT NOW(),
    created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- Chave da gravação do dossiê (upsert por termo_busca): sem ela o cache de 24 h não é salvo.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pesquisas_termo
    ON public.pesquisas (termo_busca);
CREATE INDEX IF NOT EXISTS idx_pesquisas_atualizado
    ON public.pesquisas (atualizado_em DESC);

ALTER TABLE public.pesquisas ENABLE ROW LEVEL SECURITY;

-- Leitura pública (anon/authenticated), escrita apenas via service_role
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'pesquisas_select' AND tablename = 'pesquisas') THEN
        CREATE POLICY pesquisas_select ON public.pesquisas FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'pesquisas_service' AND tablename = 'pesquisas') THEN
        CREATE POLICY pesquisas_service ON public.pesquisas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- Trigger para atualizar atualizado_em automaticamente
CREATE OR REPLACE FUNCTION public.set_atualizado_em()
RETURNS TRIGGER AS $$
BEGIN
    NEW.atualizado_em = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_pesquisas_atualizado ON public.pesquisas;
CREATE TRIGGER trg_pesquisas_atualizado
    BEFORE UPDATE ON public.pesquisas
    FOR EACH ROW EXECUTE FUNCTION public.set_atualizado_em();

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.2 contagem_pesquisas — Telemetria "Mais Investigados" (Dashboard)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.contagem_pesquisas (
    id              BIGSERIAL PRIMARY KEY,
    nome            TEXT NOT NULL,
    id_politico     TEXT NOT NULL,
    casa            TEXT NOT NULL DEFAULT 'GLOBAL',
    ref             TEXT,
    quantidade      BIGINT NOT NULL DEFAULT 0,
    ultima_pesquisa TIMESTAMPTZ DEFAULT NOW(),
    partido         TEXT,
    uf              TEXT,
    cargo           TEXT,
    foto_url        TEXT,

    CONSTRAINT uq_contagem_pesquisas UNIQUE (nome, id_politico)
);

ALTER TABLE public.contagem_pesquisas ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'contagem_pesquisas_select' AND tablename = 'contagem_pesquisas') THEN
        CREATE POLICY contagem_pesquisas_select ON public.contagem_pesquisas FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'contagem_pesquisas_service' AND tablename = 'contagem_pesquisas') THEN
        CREATE POLICY contagem_pesquisas_service ON public.contagem_pesquisas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.3 ceap_despesas_cache — Cota para Exercício da Atividade Parlamentar
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ceap_despesas_cache (
    id                  BIGSERIAL PRIMARY KEY,
    id_deputado         INTEGER NOT NULL,
    ano                 INTEGER NOT NULL,
    cnpj_cpf_fornecedor TEXT,
    nome_fornecedor     TEXT,
    tipo_despesa        TEXT,
    valor_documento     NUMERIC(14,2) NOT NULL DEFAULT 0,
    data_documento      TEXT,
    url_documento       TEXT,
    atualizado_em       TIMESTAMPTZ DEFAULT NOW(),
    casa                TEXT DEFAULT 'CAMARA'
);

CREATE INDEX IF NOT EXISTS idx_ceap_id_deputado ON public.ceap_despesas_cache (id_deputado);
CREATE INDEX IF NOT EXISTS idx_ceap_ano ON public.ceap_despesas_cache (ano);
-- Filtro ano/casa e paginação ordenada por ID usados na limpeza em lotes do CEAP.
CREATE INDEX IF NOT EXISTS idx_ceap_ano_casa_id ON public.ceap_despesas_cache (ano, casa, id);

ALTER TABLE public.ceap_despesas_cache ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'ceap_select' AND tablename = 'ceap_despesas_cache') THEN
        CREATE POLICY ceap_select ON public.ceap_despesas_cache FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'ceap_service' AND tablename = 'ceap_despesas_cache') THEN
        CREATE POLICY ceap_service ON public.ceap_despesas_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.3.1 cpgf_despesas_cache — Cartão de Pagamento do Governo Federal (CPGF)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cpgf_despesas_cache (
    id                  BIGSERIAL PRIMARY KEY,
    id_presidente       TEXT NOT NULL,
    nome_fornecedor     TEXT,
    cnpj_fornecedor     TEXT,
    data_transacao      TEXT,
    valor_transacao     NUMERIC(14,2) NOT NULL DEFAULT 0,
    tipo_cartao         TEXT,
    created_at          TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cpgf_id_presidente ON public.cpgf_despesas_cache (id_presidente);
CREATE INDEX IF NOT EXISTS idx_cpgf_data ON public.cpgf_despesas_cache (data_transacao);

ALTER TABLE public.cpgf_despesas_cache ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cpgf_select' AND tablename = 'cpgf_despesas_cache') THEN
        CREATE POLICY cpgf_select ON public.cpgf_despesas_cache FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cpgf_service' AND tablename = 'cpgf_despesas_cache') THEN
        CREATE POLICY cpgf_service ON public.cpgf_despesas_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.4 tse_bens_historico — Bens declarados ao TSE (resolução de CPF)
-- APOSENTADA (scripts/sql/migracao_principal_aposenta_tse_bens_historico.sql):
-- os bens vêm de tse_bens (seção 1.23). Mantida aqui só para restauração.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tse_bens_historico (
    id              BIGSERIAL PRIMARY KEY,
    cpf_candidato   TEXT NOT NULL,
    nome_candidato  TEXT,
    ano_eleicao     INTEGER,
    valor_total     NUMERIC(14,2) DEFAULT 0,
    descricao_bens  JSONB
);

CREATE INDEX IF NOT EXISTS idx_tse_cpf ON public.tse_bens_historico (cpf_candidato);
CREATE INDEX IF NOT EXISTS idx_tse_nome ON public.tse_bens_historico USING gin (nome_candidato gin_trgm_ops);
CREATE UNIQUE INDEX IF NOT EXISTS uq_idx_tse_bens_cpf_ano ON public.tse_bens_historico (cpf_candidato, ano_eleicao);

ALTER TABLE public.tse_bens_historico ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tse_bens_select' AND tablename = 'tse_bens_historico') THEN
        CREATE POLICY tse_bens_select ON public.tse_bens_historico FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tse_bens_service' AND tablename = 'tse_bens_historico') THEN
        CREATE POLICY tse_bens_service ON public.tse_bens_historico FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.5 tse_doadores_cache — Cache de doadores de campanha (bypass WAF do TSE)
-- APOSENTADA em 08/10/2026 (scripts/sql/migracao_principal_aposenta_tse_doadores.sql):
-- os doadores vêm de tse_campanha_contas (Banco de Perfil). Mantida aqui só para restauração.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tse_doadores_cache (
    id             BIGSERIAL PRIMARY KEY,
    nome_politico  TEXT NOT NULL,
    uf             TEXT NOT NULL,
    doadores       TEXT[],
    created_at     TIMESTAMPTZ DEFAULT NOW(),

    CONSTRAINT uq_tse_doadores UNIQUE (nome_politico, uf)
);

ALTER TABLE public.tse_doadores_cache ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tse_doadores_select' AND tablename = 'tse_doadores_cache') THEN
        CREATE POLICY tse_doadores_select ON public.tse_doadores_cache FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tse_doadores_service' AND tablename = 'tse_doadores_cache') THEN
        CREATE POLICY tse_doadores_service ON public.tse_doadores_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.6 emendas_pix — Emendas PIX (Transferências Especiais)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.emendas_pix (
    id                  TEXT PRIMARY KEY,
    ano                 INTEGER NOT NULL,
    autor               TEXT NOT NULL,
    uf_destino          TEXT,
    municipio_destino   TEXT,
    valor_custeio       NUMERIC(14,2) DEFAULT 0,
    valor_investimento  NUMERIC(14,2) DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_emendas_autor ON public.emendas_pix (autor);
CREATE INDEX IF NOT EXISTS idx_emendas_uf ON public.emendas_pix (uf_destino);

ALTER TABLE public.emendas_pix ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'emendas_select' AND tablename = 'emendas_pix') THEN
        CREATE POLICY emendas_select ON public.emendas_pix FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'emendas_service' AND tablename = 'emendas_pix') THEN
        CREATE POLICY emendas_service ON public.emendas_pix FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.7 cmrj_despesas — Cota de Gabinete da Câmara Municipal do RJ
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cmrj_despesas (
    id                    BIGSERIAL PRIMARY KEY,
    vereador_nome         TEXT NOT NULL,
    fornecedor_nome       TEXT,
    fornecedor_cnpj_cpf   TEXT,
    valor                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    data_despesa          TEXT,
    categoria_despesa     TEXT,
    descricao             TEXT,
    fonte_arquivo         TEXT,
    extraido_por          TEXT,

    CONSTRAINT uq_cmrj_despesa UNIQUE (vereador_nome, fornecedor_cnpj_cpf, valor, data_despesa, categoria_despesa)
);

CREATE INDEX IF NOT EXISTS idx_cmrj_vereador ON public.cmrj_despesas USING gin (vereador_nome gin_trgm_ops);

ALTER TABLE public.cmrj_despesas ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cmrj_despesas_select' AND tablename = 'cmrj_despesas') THEN
        CREATE POLICY cmrj_despesas_select ON public.cmrj_despesas FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cmrj_despesas_service' AND tablename = 'cmrj_despesas') THEN
        CREATE POLICY cmrj_despesas_service ON public.cmrj_despesas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.8 cmrj_vereador_gabinete — Mapeamento Vereador ↔ Gabinete
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cmrj_vereador_gabinete (
    id               BIGSERIAL PRIMARY KEY,
    nome_urna        TEXT NOT NULL UNIQUE,
    gabinete_numero  TEXT NOT NULL,
    suplente         BOOLEAN DEFAULT FALSE,
    substituiu       TEXT
);

ALTER TABLE public.cmrj_vereador_gabinete ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cmrj_gabinete_select' AND tablename = 'cmrj_vereador_gabinete') THEN
        CREATE POLICY cmrj_gabinete_select ON public.cmrj_vereador_gabinete FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cmrj_gabinete_service' AND tablename = 'cmrj_vereador_gabinete') THEN
        CREATE POLICY cmrj_gabinete_service ON public.cmrj_vereador_gabinete FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.9 cmrj_servidores — Relação de Servidores da CMRJ
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cmrj_servidores (
    id               BIGSERIAL PRIMARY KEY,
    nome             TEXT NOT NULL,
    vinculo          TEXT,
    simbolo          TEXT,
    cargo            TEXT,
    lotacao          TEXT,
    data_ingresso    TEXT,
    data_publicacao  TEXT,
    num_resolucao    TEXT
);

CREATE INDEX IF NOT EXISTS idx_cmrj_serv_nome ON public.cmrj_servidores USING gin (nome gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_cmrj_serv_lotacao ON public.cmrj_servidores (lotacao);

ALTER TABLE public.cmrj_servidores ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cmrj_servidores_select' AND tablename = 'cmrj_servidores') THEN
        CREATE POLICY cmrj_servidores_select ON public.cmrj_servidores FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cmrj_servidores_service' AND tablename = 'cmrj_servidores') THEN
        CREATE POLICY cmrj_servidores_service ON public.cmrj_servidores FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.9.1 aracaju_despesas — Despesas e Contratos de Aracaju (CMA e Prefeitura)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.aracaju_despesas (
    id                    BIGSERIAL PRIMARY KEY,
    orgao                 TEXT NOT NULL DEFAULT 'CMA', -- 'CMA' ou 'PREFEITURA'
    parlamentar_nome      TEXT,                        -- Nome do vereador / gestor quando aplicável
    fornecedor_nome       TEXT,
    fornecedor_cnpj_cpf   TEXT,
    valor                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    data_despesa          TEXT,
    categoria_despesa     TEXT,
    descricao             TEXT,
    numero_documento      TEXT,
    fonte_url             TEXT,
    extraido_por          TEXT DEFAULT 'ETL_ARACAJU',
    created_at            TIMESTAMPTZ DEFAULT NOW(),

    CONSTRAINT uq_aracaju_despesa UNIQUE (orgao, parlamentar_nome, fornecedor_cnpj_cpf, valor, data_despesa, numero_documento)
);

CREATE INDEX IF NOT EXISTS idx_aracaju_parlamentar ON public.aracaju_despesas USING gin (parlamentar_nome gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_aracaju_fornecedor ON public.aracaju_despesas USING gin (fornecedor_nome gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_aracaju_cnpj ON public.aracaju_despesas (fornecedor_cnpj_cpf);
CREATE INDEX IF NOT EXISTS idx_aracaju_orgao ON public.aracaju_despesas (orgao);

ALTER TABLE public.aracaju_despesas ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'aracaju_despesas_select' AND tablename = 'aracaju_despesas') THEN
        CREATE POLICY aracaju_despesas_select ON public.aracaju_despesas FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'aracaju_despesas_service' AND tablename = 'aracaju_despesas') THEN
        CREATE POLICY aracaju_despesas_service ON public.aracaju_despesas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.10 camara_frequencia — Presença em Sessões Deliberativas (Câmara Federal)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.camara_frequencia (
    id                          BIGSERIAL PRIMARY KEY,
    id_deputado                 INTEGER NOT NULL,
    presencas                   INTEGER NOT NULL DEFAULT 0,
    ausencias_nao_justificadas  INTEGER NOT NULL DEFAULT 0,
    ausencias_justificadas      INTEGER NOT NULL DEFAULT 0,
    condicao_eleitoral          TEXT DEFAULT 'Titular',
    situacao                    TEXT DEFAULT 'Exercício',
    ano                         INTEGER NOT NULL,

    CONSTRAINT uq_frequencia UNIQUE (id_deputado, ano)
);
CREATE INDEX IF NOT EXISTS idx_frequencia_condicao_situacao ON public.camara_frequencia (condicao_eleitoral, situacao);

ALTER TABLE public.camara_frequencia ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'frequencia_select' AND tablename = 'camara_frequencia') THEN
        CREATE POLICY frequencia_select ON public.camara_frequencia FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'frequencia_service' AND tablename = 'camara_frequencia') THEN
        CREATE POLICY frequencia_service ON public.camara_frequencia FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.11 camara_votacoes — Participação em Votações (Câmara Federal)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.camara_votacoes (
    id                      BIGSERIAL PRIMARY KEY,
    id_deputado             INTEGER NOT NULL,
    votos_registrados       INTEGER NOT NULL DEFAULT 0,
    ausencias_em_votacoes   INTEGER NOT NULL DEFAULT 0,
    ano                     INTEGER NOT NULL,

    CONSTRAINT uq_votacoes UNIQUE (id_deputado, ano)
);

ALTER TABLE public.camara_votacoes ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'votacoes_select' AND tablename = 'camara_votacoes') THEN
        CREATE POLICY votacoes_select ON public.camara_votacoes FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'votacoes_service' AND tablename = 'camara_votacoes') THEN
        CREATE POLICY votacoes_service ON public.camara_votacoes FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;



-- ─────────────────────────────────────────────────────────────────────────────
-- 1.13 anac_rab — Registro Aeronáutico Brasileiro (ANAC)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.anac_rab (
    id                      BIGSERIAL PRIMARY KEY,
    prefixo                 TEXT NOT NULL UNIQUE,
    proprietario_documento  TEXT,
    proprietario_nome       TEXT,
    modelo                  TEXT,
    situacao                TEXT,
    fabricante              TEXT,
    created_at              TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_anac_proprietario ON public.anac_rab USING gin (proprietario_nome gin_trgm_ops);

ALTER TABLE public.anac_rab ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'anac_select' AND tablename = 'anac_rab') THEN
        CREATE POLICY anac_select ON public.anac_rab FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'anac_service' AND tablename = 'anac_rab') THEN
        CREATE POLICY anac_service ON public.anac_rab FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1.14 spu_imoveis — Imóveis da União (Secretaria de Patrimônio da União)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.spu_imoveis (
    id              BIGSERIAL PRIMARY KEY,
    uf              TEXT,
    municipio_nome  TEXT,
    endereco        TEXT UNIQUE,
    tipo_imovel     TEXT,
    area_m2         NUMERIC(14,2) DEFAULT 0,
    valor_imovel    NUMERIC(14,2) DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_spu_municipio ON public.spu_imoveis USING gin (municipio_nome gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_spu_uf ON public.spu_imoveis (uf);

ALTER TABLE public.spu_imoveis ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'spu_select' AND tablename = 'spu_imoveis') THEN
        CREATE POLICY spu_select ON public.spu_imoveis FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'spu_service' AND tablename = 'spu_imoveis') THEN
        CREATE POLICY spu_service ON public.spu_imoveis FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 1.15 cgu_sancoes_cache — Sanções Administrativas e PEP (CGU)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cgu_sancoes_cache (
    id              BIGSERIAL PRIMARY KEY,
    cpf_cnpj        TEXT NOT NULL,
    nome            TEXT,
    tipo_sancao     TEXT NOT NULL, -- CEIS, CNEP, CEAF, PEP
    data_inicio     TEXT,
    data_fim        TEXT,
    orgao           TEXT,
    descricao       TEXT,
    created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cgu_sancoes_cpf ON public.cgu_sancoes_cache (cpf_cnpj);
CREATE INDEX IF NOT EXISTS idx_cgu_sancoes_nome ON public.cgu_sancoes_cache USING gin (nome gin_trgm_ops);

ALTER TABLE public.cgu_sancoes_cache ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cgu_sancoes_select' AND tablename = 'cgu_sancoes_cache') THEN
        CREATE POLICY cgu_sancoes_select ON public.cgu_sancoes_cache FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cgu_sancoes_service' AND tablename = 'cgu_sancoes_cache') THEN
        CREATE POLICY cgu_sancoes_service ON public.cgu_sancoes_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;


-- ═══════════════════════════════════════════════════════════════════════════════
-- 2. VIEWS DO DASHBOARD
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 2.1 dashboard_ceap_top10 — Top 10 deputados por gasto CEAP (ano corrente)
--     MATERIALIZED — atualizada via RPC refresh_ceap_materialized_views após ETL
-- ─────────────────────────────────────────────────────────────────────────────
DROP MATERIALIZED VIEW IF EXISTS public.dashboard_ceap_top10;
CREATE MATERIALIZED VIEW public.dashboard_ceap_top10 AS
SELECT id_deputado, SUM(valor_documento) AS total_gasto
FROM public.ceap_despesas_cache
WHERE ano = EXTRACT(YEAR FROM CURRENT_DATE)::int
GROUP BY id_deputado
ORDER BY total_gasto DESC
LIMIT 10;

-- Leitura pública (dado agregado e público exibido no dashboard) — igual às
-- demais MVs CEAP abaixo. A rota /api/dashboard/home usa a anon key.
GRANT SELECT ON public.dashboard_ceap_top10 TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2.2 dashboard_ceap_total — Total de gastos CEAP por ano (>= 2024)
--     MATERIALIZED no banco real — refrescada após ETL
-- ─────────────────────────────────────────────────────────────────────────────
DROP MATERIALIZED VIEW IF EXISTS public.dashboard_ceap_total;
CREATE MATERIALIZED VIEW public.dashboard_ceap_total AS
SELECT ano, SUM(valor_documento) AS total_gasto
FROM public.ceap_despesas_cache
WHERE ano >= 2024
GROUP BY ano;

GRANT SELECT ON public.dashboard_ceap_total TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2.3 dashboard_ceap_categorias — Top 5 tipos de despesa CEAP (>= 2024)
--     MATERIALIZED no banco real — refrescada após ETL
-- ─────────────────────────────────────────────────────────────────────────────
DROP MATERIALIZED VIEW IF EXISTS public.dashboard_ceap_categorias;
CREATE MATERIALIZED VIEW public.dashboard_ceap_categorias AS
SELECT tipo_despesa, SUM(valor_documento) AS total_gasto
FROM public.ceap_despesas_cache
WHERE ano >= 2024
GROUP BY tipo_despesa
ORDER BY total_gasto DESC
LIMIT 5;

GRANT SELECT ON public.dashboard_ceap_categorias TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2.4 dashboard_ceap_2025_deputados — Todos os deputados com gasto (>= 2025)
--     MATERIALIZED no banco real — usada no mapa de calor por UF
-- ─────────────────────────────────────────────────────────────────────────────
DROP MATERIALIZED VIEW IF EXISTS public.dashboard_ceap_2025_deputados;
CREATE MATERIALIZED VIEW public.dashboard_ceap_2025_deputados AS
SELECT id_deputado, SUM(valor_documento) AS total_gasto
FROM public.ceap_despesas_cache
WHERE ano >= 2025
GROUP BY id_deputado
ORDER BY total_gasto DESC;

GRANT SELECT ON public.dashboard_ceap_2025_deputados TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2.5 dashboard_emendas_top10 — Top 10 autores de emendas PIX
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.dashboard_emendas_top10
WITH (security_invoker = true) AS
SELECT autor, SUM(valor_investimento) AS total_pix
FROM public.emendas_pix
GROUP BY autor
ORDER BY total_pix DESC
LIMIT 10;

GRANT SELECT ON public.dashboard_emendas_top10 TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2.6 dashboard_emendas_uf — Emendas PIX agrupadas por UF de destino
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.dashboard_emendas_uf
WITH (security_invoker = true) AS
SELECT uf_destino, SUM(valor_investimento) AS total_pix
FROM public.emendas_pix
GROUP BY uf_destino
ORDER BY total_pix DESC;

GRANT SELECT ON public.dashboard_emendas_uf TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2.7 dashboard_pesquisas_top10 — Top 50 políticos mais investigados
--     Colunas reais da contagem_pesquisas: nome, id_politico, casa, ref, quantidade
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.dashboard_pesquisas_top10
WITH (security_invoker = true) AS
SELECT
    nome AS termo,
    id_politico AS id_deputado,
    casa,
    ref,
    quantidade,
    partido,
    uf,
    cargo,
    foto_url
FROM public.contagem_pesquisas
WHERE quantidade > 0
ORDER BY quantidade DESC
LIMIT 50;

GRANT SELECT ON public.dashboard_pesquisas_top10 TO anon, authenticated, service_role;


-- ═══════════════════════════════════════════════════════════════════════════════
-- 3. FUNÇÕES RPC
-- ═══════════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 3.1 incrementar_pesquisa — Upsert + incremento atômico no contador
--     Chamado em: src/services/core/investigador-principal.ts
--
-- Estrutura real do banco: colunas quantidade/ultima_pesquisa, UNIQUE (nome, ref)
-- SET search_path fixo evita search_path hijacking (função é SECURITY DEFINER)
-- ─────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.incrementar_pesquisa(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
CREATE FUNCTION public.incrementar_pesquisa(
    p_nome        TEXT,
    p_id_politico TEXT,
    p_casa        TEXT DEFAULT 'GLOBAL',
    p_ref         TEXT DEFAULT NULL,
    p_partido     TEXT DEFAULT NULL,
    p_uf          TEXT DEFAULT NULL,
    p_cargo       TEXT DEFAULT NULL,
    p_foto_url    TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.contagem_pesquisas (nome, id_politico, casa, ref, quantidade, ultima_pesquisa, partido, uf, cargo, foto_url)
    VALUES (p_nome, p_id_politico, p_casa, p_ref, 1, now(), p_partido, p_uf, p_cargo, p_foto_url)
    ON CONFLICT (nome, ref)
    DO UPDATE SET
        quantidade      = public.contagem_pesquisas.quantidade + 1,
        ultima_pesquisa = now(),
        id_politico     = COALESCE(EXCLUDED.id_politico, public.contagem_pesquisas.id_politico),
        casa            = COALESCE(EXCLUDED.casa, public.contagem_pesquisas.casa),
        partido         = COALESCE(EXCLUDED.partido, public.contagem_pesquisas.partido),
        uf              = COALESCE(EXCLUDED.uf, public.contagem_pesquisas.uf),
        cargo           = COALESCE(EXCLUDED.cargo, public.contagem_pesquisas.cargo),
        foto_url        = COALESCE(EXCLUDED.foto_url, public.contagem_pesquisas.foto_url);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.incrementar_pesquisa(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.incrementar_pesquisa(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.incrementar_pesquisa(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3.2 refresh_ceap_materialized_views — Atualiza views materializadas CEAP
--     Chamado em: scripts/etl/ceap-sync.ts após carga de dados
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.refresh_ceap_materialized_views()
RETURNS VOID AS $$
BEGIN
    REFRESH MATERIALIZED VIEW public.dashboard_ceap_top10;
    REFRESH MATERIALIZED VIEW public.dashboard_ceap_total;
    REFRESH MATERIALIZED VIEW public.dashboard_ceap_categorias;
    REFRESH MATERIALIZED VIEW public.dashboard_ceap_2025_deputados;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET statement_timeout = '10min';

REVOKE EXECUTE ON FUNCTION public.refresh_ceap_materialized_views() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.refresh_ceap_materialized_views() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_ceap_materialized_views() TO service_role;


-- ═══════════════════════════════════════════════════════════════════════════════
-- 4. STORAGE BUCKET
-- ═══════════════════════════════════════════════════════════════════════════════

-- Bucket público para fotos oficiais dos parlamentares
-- Usado em: scripts/etl/fotos-sync.ts e no enriquecimento do dashboard
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'fotos-politicos',
    'fotos-politicos',
    true,
    5242880, -- 5 MB
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

-- Policy de leitura pública para o bucket
DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM storage.policies
        WHERE name = 'fotos_public_read' AND bucket_id = 'fotos-politicos'
    ) THEN
        INSERT INTO storage.policies (name, bucket_id, operation, definition)
        VALUES (
            'fotos_public_read',
            'fotos-politicos',
            'SELECT',
            '(true)'
        );
    END IF;
EXCEPTION WHEN undefined_table THEN
    -- storage.policies pode não existir em todas as versões do Supabase.
    -- Nesse caso, crie a policy de leitura manualmente via Dashboard.
    RAISE NOTICE 'storage.policies não disponível — crie a policy de leitura via Dashboard do Supabase.';
END $$;


-- ═══════════════════════════════════════════════════════════════════════════════
-- PERFIL DOS DEPUTADOS
-- ═══════════════════════════════════════════════════════════════════════════════
-- Depois de executar este script, popule as tabelas com as cargas listadas no README
-- ("Popule os dados com ETLs"). A primeira é a de eleitos, que alimenta a busca por nome.

-- ----------------------------------------------------------------------------------------------------
-- 1.15 camara_perfil_politico_cache
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.camara_perfil_politico_cache (
    id              BIGSERIAL PRIMARY KEY,
    id_deputado     INTEGER NOT NULL UNIQUE,
    nome_civil      TEXT,
    nome_eleitoral  TEXT,
    partido         TEXT,
    uf              TEXT,
    profissoes      JSONB DEFAULT '[]'::jsonb,
    frentes         JSONB DEFAULT '[]'::jsonb,
    comissoes       JSONB DEFAULT '[]'::jsonb,
    data_atualizacao TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);
ALTER TABLE public.camara_perfil_politico_cache ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'perfil_select' AND tablename = 'camara_perfil_politico_cache') THEN
        CREATE POLICY perfil_select ON public.camara_perfil_politico_cache FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'perfil_service' AND tablename = 'camara_perfil_politico_cache') THEN
        CREATE POLICY perfil_service ON public.camara_perfil_politico_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.15.5 camara_votacoes_master
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.camara_votacoes_master (
    id_votacao      TEXT PRIMARY KEY,
    id_proposicao   INTEGER,
    projeto_nome    TEXT NOT NULL,
    projeto_tema    TEXT,
    data_votacao    TIMESTAMP WITH TIME ZONE
);
ALTER TABLE public.camara_votacoes_master ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'votacoes_master_select' AND tablename = 'camara_votacoes_master') THEN
        CREATE POLICY votacoes_master_select ON public.camara_votacoes_master FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'votacoes_master_service' AND tablename = 'camara_votacoes_master') THEN
        CREATE POLICY votacoes_master_service ON public.camara_votacoes_master FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.16 camara_votos_detalhados
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.camara_votos_detalhados (
    id              BIGSERIAL PRIMARY KEY,
    id_deputado     INTEGER NOT NULL,
    id_votacao      TEXT NOT NULL REFERENCES public.camara_votacoes_master(id_votacao) ON DELETE CASCADE,
    voto            TEXT NOT NULL,
    CONSTRAINT uq_votos_deputado UNIQUE (id_deputado, id_votacao)
);
ALTER TABLE public.camara_votos_detalhados ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'votos_select' AND tablename = 'camara_votos_detalhados') THEN
        CREATE POLICY votos_select ON public.camara_votos_detalhados FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'votos_service' AND tablename = 'camara_votos_detalhados') THEN
        CREATE POLICY votos_service ON public.camara_votos_detalhados FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.17 camara_producao_legislativa
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.camara_producao_legislativa (
    id                BIGSERIAL PRIMARY KEY,
    id_deputado       INTEGER NOT NULL,
    id_proposicao     TEXT NOT NULL,
    tipo              TEXT NOT NULL,
    numero            INTEGER,
    ano               INTEGER,
    titulo            TEXT NOT NULL,
    ementa            TEXT,
    texto_integral    TEXT,
    data_apresentacao TIMESTAMP WITH TIME ZONE,
    CONSTRAINT uq_producao_deputado UNIQUE (id_deputado, id_proposicao)
);
ALTER TABLE public.camara_producao_legislativa ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'producao_select' AND tablename = 'camara_producao_legislativa') THEN
        CREATE POLICY producao_select ON public.camara_producao_legislativa FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'producao_service' AND tablename = 'camara_producao_legislativa') THEN
        CREATE POLICY producao_service ON public.camara_producao_legislativa FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.18 camara_proposicoes_detalhes_cache
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.camara_proposicoes_detalhes_cache (
    id_proposicao     TEXT PRIMARY KEY,
    sigla_tipo        TEXT,
    numero            INTEGER,
    ano               INTEGER,
    titulo            TEXT NOT NULL,
    ementa            TEXT,
    texto_integral    TEXT,
    data_apresentacao TIMESTAMP WITH TIME ZONE,
    autores_json      JSONB,
    tramitacoes_json  JSONB,
    situacao          TEXT,
    despacho          TEXT,
    regime            TEXT,
    apreciacao        TEXT,
    atualizado_em     TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.camara_proposicoes_detalhes_cache ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'proposicoes_detalhes_select' AND tablename = 'camara_proposicoes_detalhes_cache') THEN
        CREATE POLICY proposicoes_detalhes_select ON public.camara_proposicoes_detalhes_cache FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'proposicoes_detalhes_service' AND tablename = 'camara_proposicoes_detalhes_cache') THEN
        CREATE POLICY proposicoes_detalhes_service ON public.camara_proposicoes_detalhes_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.19 camara_servidores_gabinete
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.camara_servidores_gabinete (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    deputado_id INTEGER NOT NULL REFERENCES public.camara_perfil_politico_cache(id_deputado) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    cargo TEXT,
    data_nomeacao DATE,
    salario NUMERIC,
    atualizado_em TIMESTAMPTZ DEFAULT NOW(),
    periodo TEXT
);
CREATE INDEX IF NOT EXISTS idx_servidores_deputado ON public.camara_servidores_gabinete (deputado_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_servidores_gabinete_vinculo
    ON public.camara_servidores_gabinete (deputado_id, upper(nome), coalesce(cargo, ''), coalesce(periodo, ''));

ALTER TABLE public.camara_servidores_gabinete ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'servidores_gabinete_select' AND tablename = 'camara_servidores_gabinete') THEN
        CREATE POLICY servidores_gabinete_select ON public.camara_servidores_gabinete FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'servidores_gabinete_service' AND tablename = 'camara_servidores_gabinete') THEN
        CREATE POLICY servidores_gabinete_service ON public.camara_servidores_gabinete FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.20 camara_cota_resumo_cache
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.camara_cota_resumo_cache (
    deputado_id INTEGER NOT NULL REFERENCES public.camara_perfil_politico_cache(id_deputado) ON DELETE CASCADE,
    mes_referencia INTEGER NOT NULL,
    ano_referencia INTEGER NOT NULL,
    valor_teto NUMERIC NOT NULL,
    valor_gasto NUMERIC NOT NULL,
    fatias_json JSONB NOT NULL,
    atualizado_em TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (deputado_id, ano_referencia, mes_referencia)
);
CREATE INDEX IF NOT EXISTS idx_cota_resumo_deputado ON public.camara_cota_resumo_cache (deputado_id);

ALTER TABLE public.camara_cota_resumo_cache ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cota_resumo_select' AND tablename = 'camara_cota_resumo_cache') THEN
        CREATE POLICY cota_resumo_select ON public.camara_cota_resumo_cache FOR SELECT TO anon, authenticated USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'cota_resumo_service' AND tablename = 'camara_cota_resumo_cache') THEN
        CREATE POLICY cota_resumo_service ON public.camara_cota_resumo_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.21 ÍNDICES DE PERFORMANCE (Tabelas de Perfil)
-- ----------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_votos_deputado ON public.camara_votos_detalhados (id_deputado);
CREATE INDEX IF NOT EXISTS idx_producao_deputado ON public.camara_producao_legislativa (id_deputado);

-- Constraints de FK para tabelas já existentes
DO $$ BEGIN
    ALTER TABLE public.camara_votos_detalhados ADD CONSTRAINT fk_votos_perfil FOREIGN KEY (id_deputado) REFERENCES public.camara_perfil_politico_cache(id_deputado) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TABLE public.camara_producao_legislativa ADD CONSTRAINT fk_producao_perfil FOREIGN KEY (id_deputado) REFERENCES public.camara_perfil_politico_cache(id_deputado) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- =====================================================================
-- TABELAS DA INVESTIGAÇÃO (eleitos, bens, campanha, sócios, cota agrupada, assembleias)
-- =====================================================================
-- Em produção ficam no segundo projeto Supabase (Banco de Perfil). Com um projeto só, ficam aqui.
-- Várias guardam CPF: nenhuma tem leitura pública, só a chave de serviço lê.

-- ----------------------------------------------------------------------------------------------------
-- 1.22 tse_eleitos — Eleitos e suplentes (base da busca por nome). Carga: npm run sync:tse-eleitos
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tse_eleitos (
    id                  BIGSERIAL PRIMARY KEY,
    sq_candidato        TEXT NOT NULL,
    ano_eleicao         INTEGER NOT NULL,
    cd_cargo            TEXT NOT NULL,          -- 1 pres., 3 gov., 5 sen., 6 dep. fed., 7 dep. est., 8 distrital, 11 pref., 13 ver.
    ds_cargo            TEXT,
    sg_uf               TEXT NOT NULL,
    sg_ue               TEXT,                   -- código TSE da unidade eleitoral (município ou UF)
    nm_ue               TEXT,                   -- nome do município (ou da UF)
    municipio_slug      TEXT,                   -- "sao-paulo" (mesmo slug das refs municipais)
    cd_municipio_ibge   TEXT,                   -- via mapa TSE↔IBGE (resultados.tse.jus.br)
    nm_candidato        TEXT NOT NULL,
    nm_urna_candidato   TEXT,
    nr_cpf_candidato    TEXT,                   -- só com dígito verificador válido; senão NULL
    sg_partido          TEXT,
    ds_sit_tot_turno    TEXT,                   -- ELEITO, ELEITO POR QP, ELEITO POR MÉDIA, SUPLENTE
    nomes_busca         TEXT NOT NULL,          -- nome + nome de urna, sem acento e em minúsculas
    cpf_fonte           TEXT,                   -- de onde veio o CPF quando não é do próprio arquivo
    atualizado_em       TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    CONSTRAINT tse_eleitos_sq_ano UNIQUE (sq_candidato, ano_eleicao)
);

CREATE INDEX IF NOT EXISTS idx_tse_eleitos_nomes_trgm ON public.tse_eleitos USING gin (nomes_busca gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_tse_eleitos_cpf ON public.tse_eleitos (nr_cpf_candidato) WHERE nr_cpf_candidato IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tse_eleitos_uf_cargo ON public.tse_eleitos (sg_uf, cd_cargo);

ALTER TABLE public.tse_eleitos ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tse_eleitos_service' AND tablename = 'tse_eleitos') THEN
        CREATE POLICY tse_eleitos_service ON public.tse_eleitos FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;
ALTER TABLE public.tse_eleitos ADD COLUMN IF NOT EXISTS cpf_fonte TEXT;

-- ----------------------------------------------------------------------------------------------------
-- 1.23 tse_bens — Bens declarados ao TSE. Substitui tse_bens_historico. Carga: npm run sync:tse-bens
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tse_bens (
    sq_candidato   TEXT NOT NULL,
    ano_eleicao    INTEGER NOT NULL,
    cpf            TEXT,                          -- da base de eleitos ou do arquivo de candidatos do ano
    nome           TEXT NOT NULL,
    cd_cargo       TEXT,
    sg_uf          TEXT,
    valor_total    NUMERIC NOT NULL DEFAULT 0,
    bens           JSONB NOT NULL DEFAULT '[]',   -- [{ t: tipo, d: descrição, v: valor }] (chaves curtas: menos espaço)
    atualizado_em  TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    PRIMARY KEY (sq_candidato, ano_eleicao)
);

CREATE INDEX IF NOT EXISTS idx_tse_bens_cpf ON public.tse_bens (cpf) WHERE cpf IS NOT NULL;

ALTER TABLE public.tse_bens ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tse_bens_service' AND tablename = 'tse_bens') THEN
        CREATE POLICY tse_bens_service ON public.tse_bens FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.24 tse_campanha_contas — Doadores e fornecedores de campanha. Substitui tse_doadores_cache. Carga: npm run sync:tse-campanha
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tse_campanha_contas (
    id              BIGSERIAL PRIMARY KEY,
    sq_candidato    TEXT NOT NULL,          -- liga com tse_eleitos.sq_candidato
    ano_eleicao     INTEGER NOT NULL,
    tipo            TEXT NOT NULL CHECK (tipo IN ('DOADOR', 'FORNECEDOR')),
    documento       TEXT NOT NULL,          -- CPF (doador) ou CNPJ (fornecedor), só dígitos e válido
    nome            TEXT,
    valor_total     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    quantidade      INTEGER NOT NULL DEFAULT 0,
    origem          TEXT,                   -- origem da receita / tipo de despesa mais frequente
    atualizado_em   TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    CONSTRAINT tse_campanha_contas_chave UNIQUE (sq_candidato, ano_eleicao, tipo, documento)
);

ALTER TABLE public.tse_campanha_contas ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'tse_campanha_contas_service' AND tablename = 'tse_campanha_contas') THEN
        CREATE POLICY tse_campanha_contas_service ON public.tse_campanha_contas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.25 socios_politicos — Empresas de que o eleito é sócio (QSA da Receita). Carga: npm run sync:socios-politicos
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.socios_politicos (
    cpf_politico        TEXT NOT NULL,              -- CPF do eleito (tse_eleitos), só dígitos
    cnpj_basico         TEXT NOT NULL,              -- 8 primeiros dígitos do CNPJ
    cnpj                TEXT NOT NULL,              -- CNPJ da matriz (básico + 0001 + DV)
    nome_politico       TEXT NOT NULL,              -- como no QSA, maiúsculas sem acento
    razao_social        TEXT,
    natureza_juridica   TEXT,
    qualificacao_socio  TEXT,                       -- Sócio, Sócio-Administrador, Presidente...
    data_entrada        DATE,
    capital_social      NUMERIC(18, 2),
    referencia          TEXT NOT NULL,              -- mês do arquivo da Receita (AAAA-MM)
    atualizado_em       TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    PRIMARY KEY (cpf_politico, cnpj_basico)
);

CREATE INDEX IF NOT EXISTS idx_socios_politicos_nome ON public.socios_politicos (nome_politico);

ALTER TABLE public.socios_politicos ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'socios_politicos_service' AND tablename = 'socios_politicos') THEN
        CREATE POLICY socios_politicos_service ON public.socios_politicos FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.26 ceap_fornecedores_ano — Cota da Câmara e do Senado somada por fornecedor. Carga: npm run sync:ceap-fornecedores
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ceap_fornecedores_ano (
    casa            TEXT NOT NULL CHECK (casa IN ('CAMARA', 'SENADO')),
    id_parlamentar  INTEGER NOT NULL,             -- id da Câmara (ideCadastro) ou código do senador
    ano             INTEGER NOT NULL,
    documento       TEXT NOT NULL,                -- CNPJ/CPF do fornecedor, só dígitos
    tipo_despesa    TEXT NOT NULL,
    fornecedor      TEXT,
    valor_total     NUMERIC(14, 2) NOT NULL,
    notas           INTEGER NOT NULL,
    primeira_data   DATE,
    ultima_data     DATE,
    atualizado_em   TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    PRIMARY KEY (casa, id_parlamentar, ano, documento, tipo_despesa)
);

ALTER TABLE public.ceap_fornecedores_ano ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'ceap_fornecedores_ano_service' AND tablename = 'ceap_fornecedores_ano') THEN
        CREATE POLICY ceap_fornecedores_ano_service ON public.ceap_fornecedores_ano FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.27 pncp_contratos_cache — Contratos do PNCP por órgão, guardados pela própria investigação (sem carga)
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pncp_contratos_cache (
    cnpj_orgao     TEXT PRIMARY KEY,                -- só dígitos
    consultado_em  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now()),
    total          INTEGER NOT NULL DEFAULT 0,
    contratos      JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_pncp_contratos_cache_consultado ON public.pncp_contratos_cache (consultado_em);

ALTER TABLE public.pncp_contratos_cache ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'pncp_contratos_cache_service' AND tablename = 'pncp_contratos_cache') THEN
        CREATE POLICY pncp_contratos_cache_service ON public.pncp_contratos_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.28 alesp_despesas — Despesas de gabinete da ALESP. Carga: npm run sync:alesp
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.alesp_despesas (
    id            BIGSERIAL PRIMARY KEY,
    matricula     TEXT NOT NULL,
    deputado      TEXT NOT NULL,
    ano           INTEGER NOT NULL,
    mes           INTEGER NOT NULL,
    tipo          TEXT NOT NULL,
    fornecedor    TEXT,
    documento     TEXT NOT NULL DEFAULT '',
    valor         NUMERIC(14, 2) NOT NULL DEFAULT 0,
    quantidade    INTEGER NOT NULL DEFAULT 1,
    atualizado_em TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    CONSTRAINT alesp_despesas_chave UNIQUE (matricula, ano, mes, tipo, documento)
);

-- Lista de deputados (para achar a matrícula pelo nome sem baixar 80 mil linhas).
CREATE OR REPLACE VIEW public.alesp_deputados AS
SELECT matricula, max(deputado) AS deputado, min(ano) AS primeiro_ano, max(ano) AS ultimo_ano,
       max(make_date(ano, greatest(least(coalesce(mes, 1), 12), 1), 1)) AS ultimo_mes
  FROM public.alesp_despesas
 GROUP BY matricula;

ALTER TABLE public.alesp_despesas ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'alesp_despesas_service' AND tablename = 'alesp_despesas') THEN
        CREATE POLICY alesp_despesas_service ON public.alesp_despesas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- ----------------------------------------------------------------------------------------------------
-- 1.29 alerj_despesas — Despesas de gabinete da ALERJ. Carga: npm run sync:alerj
-- ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.alerj_despesas (
    lancamento_id     BIGINT PRIMARY KEY,           -- id do lançamento no DOCIGP
    deputado_id       INTEGER NOT NULL,             -- id do deputado no DOCIGP
    deputado          TEXT NOT NULL,                -- "Nome Civil (Apelido)"
    ano               INTEGER NOT NULL,
    mes               INTEGER NOT NULL,
    data              DATE,
    valor             NUMERIC(14, 2) NOT NULL,      -- gasto (valor positivo)
    objeto            TEXT,
    centro_custo      TEXT,
    documento         TEXT NOT NULL DEFAULT '',     -- CPF/CNPJ do fornecedor, só dígitos
    fornecedor        TEXT,
    numero_documento  TEXT,
    qtd_documentos    INTEGER NOT NULL DEFAULT 0,
    atualizado_em     TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_alerj_despesas_deputado ON public.alerj_despesas (deputado_id, ano);

CREATE OR REPLACE VIEW public.alerj_deputados AS
SELECT deputado_id, max(deputado) AS deputado, min(ano) AS primeiro_ano, max(ano) AS ultimo_ano,
       max(make_date(ano, greatest(least(coalesce(mes, 1), 12), 1), 1)) AS ultimo_mes
  FROM public.alerj_despesas
 GROUP BY deputado_id;

ALTER TABLE public.alerj_despesas ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'alerj_despesas_service' AND tablename = 'alerj_despesas') THEN
        CREATE POLICY alerj_despesas_service ON public.alerj_despesas FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- =====================================================================
-- SEÇÃO FINAL — SEM LEITURA PÚBLICA (08/10/2026)
-- =====================================================================
-- Roda por último: remove as políticas de leitura para anon/authenticated criadas acima e tira
-- as permissões públicas. Só o servidor lê, pela chave de serviço. A chave anon é pública por
-- natureza e daria acesso direto às tabelas (inclusive CPFs). Detalhes em
-- scripts/sql/migracao_bancos_sem_leitura_publica.sql.

DO $$
DECLARE r record;
BEGIN
	FOR r IN
		SELECT tablename, policyname FROM pg_policies
		WHERE schemaname = 'public' AND roles && ARRAY['anon', 'authenticated', 'public']::name[]
	LOOP
		EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
	END LOOP;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, public;

DO $$
DECLARE f record;
BEGIN
	FOR f IN
		SELECT p.oid::regprocedure AS assinatura FROM pg_proc p
		JOIN pg_namespace n ON n.oid = p.pronamespace
		WHERE n.nspname = 'public' AND p.proname IN ('incrementar_pesquisa', 'refresh_ceap_materialized_views')
	LOOP
		EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM public, anon, authenticated', f.assinatura);
		EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.assinatura);
	END LOOP;
	IF to_regprocedure('public.set_atualizado_em()') IS NOT NULL THEN
		ALTER FUNCTION public.set_atualizado_em() SET search_path = public, pg_temp;
	END IF;
END $$;
