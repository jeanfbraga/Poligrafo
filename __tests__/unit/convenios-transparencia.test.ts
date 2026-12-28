import { beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarEstadoFonteHttp } from "@/lib/fonte-http";
import { buscarConveniosEntidade, resumirConvenios } from "@/services/integrations/transparencia/convenios-client";

const CNPJ = "21835111000198";
/** Campos como o Portal da Transparência devolve (resposta real de 28/12/2026, resumida). */
const linha = (cnpjFormatado = "21.835.111/0001-98", extra: Record<string, unknown> = {}) => ({
	dataInicioVigencia: "2013-12-27", dataFinalVigencia: "2016-02-29",
	dimConvenio: { codigo: "793046", objeto: "Promocao Internacional do Municipio", numero: "00029/2013" },
	situacao: "PRESTAÇÃO DE CONTAS APROVADA",
	convenente: { cpfFormatado: "", cnpjFormatado, nome: "BELOTUR" },
	orgao: { nome: "Instituto Brasileiro de Turismo" },
	valor: 374534.57, valorLiberado: 300000, ...extra,
});

/** Receita devolve a razão social; a CGU, uma página de convênios por chamada. */
function fontes(paginas: unknown[][]) {
	const urls: string[] = [];
	const fetchFn = vi.fn(async (url: any) => {
		const u = String(url);
		urls.push(u);
		const corpo = u.includes("/convenios?") ? (paginas[Number(new URL(u).searchParams.get("pagina")) - 1] ?? []) : { cnpj: CNPJ, razao_social: "EMPRESA MUNICIPAL DE TURISMO SA BELOTUR", qsa: [] };
		return new Response(JSON.stringify(corpo), { status: 200, headers: { "content-type": "application/json" } });
	});
	return { fetchFn, cgu: () => urls.filter((u) => u.includes("/convenios?")) };
}

describe("convênios federais de uma entidade (CGU)", () => {
	beforeEach(reiniciarEstadoFonteHttp);

	it("busca pela razão social da Receita (a CGU não filtra por CNPJ) e lê os campos reais", async () => {
		const f = fontes([[linha()]]);
		const r = await buscarConveniosEntidade(CNPJ, { apiKey: "k", fetchFn: f.fetchFn });
		expect(f.cgu()).toHaveLength(1);
		expect(new URL(f.cgu()[0]).searchParams.get("convenente")).toBe("EMPRESA MUNICIPAL DE TURISMO SA BELOTUR");
		expect(f.cgu()[0]).not.toContain("cnpj=");
		expect(r).toEqual([{
			numero: "793046", objeto: "Promocao Internacional do Municipio", orgao: "Instituto Brasileiro de Turismo", valor: 374534.57,
			valorLiberado: 300000, situacao: "PRESTAÇÃO DE CONTAS APROVADA", inicio: "2013-12-27", fim: "2016-02-29",
		}]);
	});

	it("entidade com o mesmo nome e outro CNPJ fica de fora; filial entra", async () => {
		const f = fontes([[linha("99.888.777/0001-66"), linha("21.835.111/0002-79"), linha("")]]);
		expect(await buscarConveniosEntidade(CNPJ, { apiKey: "k", fetchFn: f.fetchFn })).toHaveLength(1);
	});

	it("segue as páginas cheias e para na primeira incompleta", async () => {
		const f = fontes([Array(15).fill(linha()), [linha()], [linha()]]);
		expect(await buscarConveniosEntidade(CNPJ, { apiKey: "k", fetchFn: f.fetchFn })).toHaveLength(16);
		expect(f.cgu()).toHaveLength(2);
	});

	it("no teto de 3 páginas para de consultar e diz 'ou mais'", async () => {
		const cheia = Array(15).fill(linha());
		const f = fontes([cheia, cheia, cheia, cheia]);
		const r = resumirConvenios(await buscarConveniosEntidade(CNPJ, { apiKey: "k", fetchFn: f.fetchFn }));
		expect(f.cgu()).toHaveLength(3);
		expect(r?.descricao).toBe("45 ou mais convênios federais");
	});

	it("sem chave ou sem CNPJ completo, nem consulta", async () => {
		const f = fontes([[linha()]]);
		expect(await buscarConveniosEntidade(CNPJ, { apiKey: "", fetchFn: f.fetchFn })).toEqual([]);
		expect(await buscarConveniosEntidade("INSTITUTO BRASIL", { apiKey: "k", fetchFn: f.fetchFn })).toEqual([]);
		expect(f.fetchFn).not.toHaveBeenCalled();
	});

	it("resumo: soma, quantidade e os anos de verdade", async () => {
		const f = fontes([[linha(), linha(undefined, { dataInicioVigencia: "2021-03-01", valor: 100 })]]);
		const r = resumirConvenios(await buscarConveniosEntidade(CNPJ, { apiKey: "k", fetchFn: f.fetchFn }));
		expect(r).toEqual({ descricao: "2 convênios federais", valorTotal: 374634.57, periodo: "2013 a 2021" });
		expect(resumirConvenios([])).toBeNull();
	});
});
