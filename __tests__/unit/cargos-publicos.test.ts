import { beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({ sancoes: [] as any[] }));
vi.mock("@/lib/supabase-admin", () => ({
	supabaseAdmin: { from: () => ({ select: () => ({ eq: async () => ({ data: banco.sancoes }) }) }) },
}));
vi.mock("@/app/api/investigar/ai_helpers", () => ({ traduzirJuridiquesSancoes: async () => null }));
vi.mock("@/app/api/investigar/scrapers/judiciario", () => ({ buscarProcessosDataJud: async () => {} }));
vi.mock("@/services/integrations/tcu/client", () => ({ buscarInabilitadosTCU: async () => [], buscarCadirregTCU: async () => [] }));

import { investigarPolitico } from "@/app/api/investigar/scrapers/osint-fiscal";
import { descreverCargo } from "@/lib/cargos-publicos";
import { reiniciarEstadoFonteHttp } from "@/lib/fonte-http";
import { cargosDosSocios, cargosPublicosDoSocio, cargosPublicosPorCpf } from "@/services/integrations/transparencia/cargos-publicos";

const CPF = "52998224725";
/** Linha como o Portal da Transparência devolve (nome com espaços à direita, CPF mascarado). */
const linha = (extra: Record<string, unknown> = {}) => ({
	cpf: "***.982.247-**", nome: "JOSE CARLOS DA SILVA            ", sigla_funcao: "PREFEI", descricao_funcao: "PREFEITO",
	cod_orgao: "TSE     ", nome_orgao: "BELO HORIZONTE-MG          ", dt_inicio_exercicio: "2021-01-01", dt_fim_exercicio: "2024-12-31", ...extra,
});
const responde = (dados: unknown) => vi.fn(async (_url: any, _init?: any) => new Response(JSON.stringify(dados), { status: 200, headers: { "content-type": "application/json" } }));
const urls = (f: ReturnType<typeof responde>) => f.mock.calls.map((c) => String(c[0]));

// As respostas da CGU ficam 6 h na memória: cada teste começa sem nenhuma.
beforeEach(reiniciarEstadoFonteHttp);

describe("cargos públicos (PEP da CGU)", () => {
	it("pelo CPF: lê os campos reais, do mais recente ao mais antigo", async () => {
		const fetchFn = responde([linha(), linha({ descricao_funcao: "Deputado Federal", nome_orgao: "Câmara dos Deputados   ", dt_inicio_exercicio: "2025-02-01", dt_fim_exercicio: "" })]);
		const cargos = await cargosPublicosPorCpf(CPF, { apiKey: "k", fetchFn });
		expect(urls(fetchFn)[0]).toContain(`cpf=${CPF}`);
		expect(cargos.map(descreverCargo)).toEqual(["Deputado Federal, Câmara dos Deputados (desde 2025)", "Prefeito, Belo Horizonte-MG (2021 a 2024)"]);
	});

	it("sócio: só vale nome completo igual E CPF igual (homônimos ficam de fora)", async () => {
		const fetchFn = responde([
			linha({ cpf: "***.111.222-**", descricao_funcao: "VEREADOR" }),
			linha({ nome: "JOSE CARLOS DA SILVA SANTOS", descricao_funcao: "SECRETARIO" }),
			linha(),
		]);
		const cargos = await cargosPublicosDoSocio("José Carlos da Silva", "***982247**", { apiKey: "k", fetchFn });
		expect(cargos.map((c) => c.funcao)).toEqual(["Prefeito"]);
	});

	it("sócio sem CPF para conferir, ou sem chave: nem consulta", async () => {
		const fetchFn = responde([linha()]);
		expect(await cargosPublicosDoSocio("José Carlos da Silva", "", { apiKey: "k", fetchFn })).toEqual([]);
		expect(await cargosPublicosDoSocio("José Carlos da Silva", "***982247**", { apiKey: "", fetchFn })).toEqual([]);
		expect(await cargosPublicosPorCpf("123", { apiKey: "k", fetchFn })).toEqual([]);
		expect(fetchFn).not.toHaveBeenCalled();
	});
});

describe("cargos dos sócios de uma empresa", () => {
	const socio = (nome_socio: string, qualificacao_socio: string, cnpj_cpf_do_socio = "***982247**") => ({ nome_socio, qualificacao_socio, cnpj_cpf_do_socio });

	it("empresa grande: até 15 pessoas, administradores primeiro, sem gastar consulta com sócio pessoa jurídica", async () => {
		const comuns = Array.from({ length: 40 }, (_, i) => socio(`FULANO NUMERO ${i}`, "Sócio"));
		const dono = socio("JOSE CARLOS DA SILVA", "Sócio-Administrador");
		const fetchFn = responde([linha()]);
		const mapa = await cargosDosSocios([socio("HOLDING PARTICIPACOES SA", "Sócio", "12345678000190"), ...comuns, dono], { apiKey: "k", fetchFn });
		expect(fetchFn).toHaveBeenCalledTimes(15);
		expect(urls(fetchFn).some((u) => u.includes("HOLDING"))).toBe(false);
		expect([...mapa.keys()]).toEqual([dono]);
	});
});

describe("ficha do político: cargos e sanções", () => {
	beforeEach(() => {
		vi.stubEnv("TRANSPARENCIA_API_KEY", "k");
		banco.sancoes = [];
	});

	const investigar = async (porBase: Record<string, unknown[]>) => {
		const f = vi.fn(async (url: any) => {
			const base = Object.keys(porBase).find((b) => String(url).includes(`/${b}?`));
			return new Response(JSON.stringify(base ? porBase[base] : []), { status: 200, headers: { "content-type": "application/json" } });
		});
		vi.stubGlobal("fetch", f);
		const nos: any[] = [];
		const ficha = await investigarPolitico(CPF, "José Carlos", "MG", "pessoa-1", (tipo: string, p: any) => tipo === "NODE_NOVO" && nos.push(p));
		return { ficha, nos, urls: f.mock.calls.map((c) => String(c[0])) };
	};

	it("ter cargo público não vira alerta nem sanção", async () => {
		const { ficha, nos } = await investigar({ peps: [linha()] });
		expect(ficha.cargosPublicos).toHaveLength(1);
		expect(ficha.alertasPessoais).toEqual([]);
		expect(ficha.sancoesCgu).toBe(false);
		expect(nos).toEqual([]);
	});

	it("sanção é sempre buscada pelo documento e descartada se o CPF for de outra pessoa", async () => {
		const { ficha, nos, urls: u } = await investigar({ ceaf: [{ punicao: { cpfPunidoFormatado: "***.111.222-**" } }] });
		expect(u.some((x) => x.includes("nomeSancionado"))).toBe(false);
		expect(ficha.sancoesCgu).toBe(false);
		expect(nos).toEqual([]);
	});

	it("com sanção na nossa base, ainda consulta as expulsões (CEAF) ao vivo", async () => {
		banco.sancoes = [{ tipo_sancao: "CEIS", orgao: "TRF1", descricao: "x" }];
		const { ficha, nos, urls: u } = await investigar({ ceaf: [{ punicao: { cpfPunidoFormatado: "***.982.247-**" } }] });
		expect(u.some((x) => x.includes("/ceis?"))).toBe(false);
		expect(nos.map((n) => n.id)).toEqual([`sancao-CEIS-${CPF}`, `sancao-ceaf-${CPF}`]);
		expect(ficha.sancoesCgu).toBe(true);
	});
});
