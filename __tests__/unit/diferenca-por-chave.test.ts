import { describe, expect, it } from "vitest";
import { type DespesaAlesp, lerDespesa, TABELA_ALESP } from "../../scripts/etl/alesp-despesas";
import { gravarDiferencaPorChave } from "../../scripts/etl/diferenca-por-chave";

const linha = (extra: Partial<DespesaAlesp> = {}): DespesaAlesp => ({
	matricula: "300513", deputado: "Leci Brandão", ano: 2026, mes: 11, tipo: "A - COMBUSTÍVEIS", fornecedor: "POSTO", documento: "51950657000150", valor: 425.89, quantidade: 1, ...extra,
});

/** Banco falso: devolve NUMERIC como texto, em páginas curtas, e anota cada escrita. */
function bancoFalso(base: DespesaAlesp[], pagina = 2) {
	const escritas: string[] = [];
	const cliente = {
		from: () => ({
			select: () => {
				const q: any = { eq: () => q, order: () => q, range: async (de: number) => ({ data: base.slice(de, de + pagina).map((l) => ({ ...l, valor: l.valor.toFixed(2) })), error: null }) };
				return q;
			},
			upsert: async (lote: DespesaAlesp[]) => { escritas.push(`gravar ${lote.map((l) => l.documento)}`); return { error: null }; },
			delete: () => {
				const q: any = { eq: () => q, in: async (_c: string, docs: string[]) => { escritas.push(`remover ${docs}`); return { error: null }; } };
				return q;
			},
		}),
	};
	return { cliente: cliente as never, escritas };
}

describe("gravação por diferença (ALESP e cota agrupada)", () => {
	const muitas = Array.from({ length: 40 }, (_, i) => linha({ documento: `doc${i}` }));

	it("nada mudou: nenhuma escrita, mesmo com o banco devolvendo páginas curtas e valor em texto", async () => {
		const { cliente, escritas } = bancoFalso(muitas);
		expect(await gravarDiferencaPorChave(cliente, TABELA_ALESP, muitas)).toEqual({ mantidas: 40, gravadas: 0, removidas: 0 });
		expect(escritas).toEqual([]);
	});

	it("grava o novo e o alterado antes de remover quem saiu", async () => {
		const { cliente, escritas } = bancoFalso(muitas);
		const arquivo = [linha({ documento: "doc0", valor: 1 }), ...muitas.slice(1, 39), linha({ documento: "novo" })];
		expect(await gravarDiferencaPorChave(cliente, TABELA_ALESP, arquivo)).toEqual({ mantidas: 38, gravadas: 2, removidas: 1 });
		expect(escritas).toEqual(["gravar doc0,novo", "remover doc39"]);
	});

	it("arquivo que apagaria mais de 5% da base não grava nada", async () => {
		const { cliente, escritas } = bancoFalso(muitas);
		await expect(gravarDiferencaPorChave(cliente, TABELA_ALESP, muitas.slice(0, 30))).rejects.toThrow("apagaria 10 das 40 linhas de alesp_despesas: arquivo incompleto, base preservada");
		expect(escritas).toEqual([]);
	});
});

describe("formato novo do arquivo da ALESP (dadosabertos.al.sp.gov.br)", () => {
	const bloco = (cpf: string, cnpj: string) =>
		`<despesa><id>1</id><ano>2026</ano><matricula>300513</matricula><mes>11</mes><valor>425.89</valor>${cpf}${cnpj}<deputado>Leci Brandão</deputado><tipo>A - COMBUSTÍVEIS</tipo><tipoFornecedor>PJ</tipoFornecedor><fornecedor>POSTO</fornecedor></despesa>`;

	it("etiquetas em minúsculas, com CNPJ ou CPF em campos separados", () => {
		expect(lerDespesa(bloco("<cpf/>", "<cnpj>51950657000150</cnpj>"))).toEqual(linha());
		expect(lerDespesa(bloco("<cpf>529.982.247-25</cpf>", "<cnpj/>"))?.documento).toBe("52998224725");
	});
});
