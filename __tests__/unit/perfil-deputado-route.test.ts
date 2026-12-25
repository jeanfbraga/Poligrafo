import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CPF = "52998224725";
const tabelas: Record<string, unknown[]> = {};

vi.mock("@/lib/supabase-perfil", () => ({
	supabasePerfilAdmin: {
		from: (tabela: string) => {
			let filtroCpf: unknown;
			const linhas = () => (tabelas[tabela] ?? []).filter((l: any) => filtroCpf === undefined || l.cpf === filtroCpf);
			const q: any = {
				select: () => q, in: () => q, order: () => q, upsert: async () => ({ error: null }),
				eq: (c: string, v: unknown) => (c === "cpf" && (filtroCpf = v), q),
				range: async () => ({ data: linhas(), error: null }),
				maybeSingle: async () => ({ data: linhas()[0] ?? null, error: null }),
				then: (ok: any, falha: any) => Promise.resolve({ data: linhas(), error: null }).then(ok, falha),
			};
			return q;
		},
	},
}));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: () => { throw new Error("não usado"); } } }));

import { GET } from "../../src/app/api/perfil/deputado/[id]/route";

const camara = (dados: Record<string, unknown> | null) =>
	vi.fn(async (url: string) => {
		if (!dados) throw new Error("fetch failed");
		return new Response(JSON.stringify({ dados: String(url).endsWith("/historico") ? [] : dados }), { status: 200 });
	});
const pedir = async () => {
	const res = await GET(new Request("http://localhost/api/perfil/deputado/160541"), { params: Promise.resolve({ id: "160541" }) });
	return { cache: res.headers.get("cache-control"), texto: await res.clone().text(), json: await res.json() };
};

beforeEach(() => {
	vi.spyOn(console, "warn").mockImplementation(() => {});
	Object.assign(tabelas, {
		camara_perfil_politico_cache: [{ id_deputado: 160541, nome_civil: "Fulano", nome_eleitoral: "Fulano", partido: "X", uf: "AL", frentes: ["Frente"] }],
		camara_votos_detalhados: [{ id_votacao: "1", voto: "Sim", camara_votacoes_master: { data_votacao: "2026-01-01" } }],
		camara_producao_legislativa: [{ id_proposicao: "1", tipo: "PL", ano: 2026 }],
		camara_servidores_gabinete: [{ id: 1, nome: "Servidor" }],
		camara_cota_resumo_cache: [{ ano_referencia: 2026, mes_referencia: 1, valor_gasto: 1 }],
		tse_bens: [{ sq_candidato: "1", ano_eleicao: 2022, cpf: CPF, nome: "FULANO", valor_total: "1500", bens: [{ t: "Casa", d: "Casa", v: 1500 }] }],
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("GET /api/perfil/deputado/[id]", () => {
	// 12/10 a 25/12/2026: a rota procurava o CPF numa tabela que não o guarda e todo perfil
	// saía "sem declaração no TSE".
	it("acha os bens pelo CPF que a Câmara publica, sem mandar o CPF ao navegador", async () => {
		vi.stubGlobal("fetch", camara({ cpf: CPF, ultimoStatus: {} }));
		const r = await pedir();
		expect(r.json.tse).toMatchObject({ patrimonioTotal: 1500, anoEleicao: 2022 });
		expect(r.json.tse_indisponivel).toBe(false);
		expect(r.texto).not.toContain(CPF);
		expect(r.cache).toContain("s-maxage=3600");
	});

	it("deputado sem declaração na base: tse nulo, mas a consulta foi feita", async () => {
		tabelas.tse_bens = [];
		vi.stubGlobal("fetch", camara({ cpf: CPF, ultimoStatus: {} }));
		const r = await pedir();
		expect(r.json).toMatchObject({ tse: null, tse_indisponivel: false });
	});

	it("Câmara fora do ar: avisa que o TSE não foi consultado e não guarda em cache", async () => {
		vi.stubGlobal("fetch", camara(null));
		const r = await pedir();
		expect(r.json).toMatchObject({ tse: null, tse_indisponivel: true });
		expect(r.json.perfil.nome_civil).toBe("Fulano");
		expect(r.cache).toBeNull();
	});

	it("lista vazia (banco pode estar fora do ar) não fica em cache", async () => {
		tabelas.camara_votos_detalhados = [];
		vi.stubGlobal("fetch", camara({ cpf: CPF, ultimoStatus: {} }));
		expect((await pedir()).cache).toBeNull();
	});
});
