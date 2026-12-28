import { describe, expect, it } from "vitest";
import { acharVereador, type CotaMensalCmrj, gravarPlanilhaCmrj, lerPlanilhaCmrj } from "../../scripts/etl/cmrj-planilha";

const CADASTRO = ["Carlo Caiado", "Dr. Gilberto", "Dr. Rogerio Amorim", "Felipe Boró", "Rafael Aloisio Freitas", "Rafael Satiê", "Zico"].map((nome_urna) => ({ nome_urna }));
const ORIGEM = { categoria: "abastecimento-e-manutencao", href: "https://x/2025/file" };

// Recorte da planilha oficial de 2025: litros na 3ª coluna, meses como data do Excel.
const PLANILHA = [
	[],
	[null, null, null, 2025],
	[null, "Valores ref. A.N.P. ", null, 5.91, 6.01],
	[null, "Vereadores", null, 45658, 45689],
	[null, "Carlo Caiado", 800, 5910, 3742.71],
	[null, "Carlos Bolsonaro", 1000, 5910, 5071.36],
	[null, "Dr. Rogério Amorim", 1000, 5910, 0],
	[null, "Felipe Michel", 1000, 5910, "      -------"],
	[null, "Rafael Saltie", null, 5910, 6010],
	[null, "Zico Bacana", 1000, 5910, 6010],
	[null, "Total", null, 319140, 272629.89],
	[null, "Zico", 1000, 1, 1],
];

describe("planilha da cota da Câmara do Rio", () => {
	it("nome inteiro: Carlos Bolsonaro não é Carlo Caiado, um Dr. não é o outro, Zico Bacana não é Zico", () => {
		expect(acharVereador("Carlos Bolsonaro", CADASTRO)).toBeNull();
		expect(acharVereador("Dr. Rogério Amorim", CADASTRO)?.nome_urna).toBe("Dr. Rogerio Amorim");
		expect(acharVereador("Dr. Carlos Eduardo", CADASTRO)).toBeNull();
		expect(acharVereador("Zico Bacana", CADASTRO)).toBeNull();
		expect(acharVereador(" Zico ", CADASTRO)?.nome_urna).toBe("Zico");
		expect(acharVereador("Rafael Saltie", CADASTRO)?.nome_urna).toBe("Rafael Satiê");
		expect(acharVereador("", CADASTRO)).toBeNull();
	});

	it("um valor por vereador e mês; litros, traços, zero, total e quem não está no cadastro ficam fora", () => {
		const r = lerPlanilhaCmrj(PLANILHA, CADASTRO, ORIGEM);
		expect(r?.despesas.map((d) => [d.vereador_nome, d.data_despesa, d.valor])).toEqual([
			["Carlo Caiado", "2025-01-01", 5910],
			["Carlo Caiado", "2025-02-01", 3742.71],
			["Dr. Rogerio Amorim", "2025-01-01", 5910],
			["Rafael Satiê", "2025-01-01", 5910],
			["Rafael Satiê", "2025-02-01", 6010],
		]);
		expect(r?.semCadastro).toEqual(["Carlos Bolsonaro", "Felipe Michel", "Zico Bacana"]);
		expect(r?.despesas[1].descricao).toBe("Cota de abastecimento e manutenção de 02/2025");
	});

	it("planilha sem o cabeçalho de vereadores e meses não é lida", () => {
		expect(lerPlanilhaCmrj([["Vereadores", "Total"], ["Zico", 100]], CADASTRO, ORIGEM)).toBeNull();
		expect(lerPlanilhaCmrj([], CADASTRO, ORIGEM)).toBeNull();
	});
});

describe("gravação da cota da Câmara do Rio", () => {
	function bancoFalso(base: (CotaMensalCmrj & { id: string })[]) {
		const escritas: string[] = [];
		const filtros: unknown[][] = [];
		const cliente = {
			from: () => ({
				select: () => {
					const q: any = { eq: (...f: unknown[]) => { filtros.push(f); return q; }, order: () => q, range: async (de: number, ate: number) => ({ data: base.slice(de, ate + 1), error: null }) };
					return q;
				},
				delete: () => ({ in: async (_c: string, ids: string[]) => { escritas.push(`remover ${ids}`); return { error: null }; } }),
				insert: async (l: CotaMensalCmrj[]) => { escritas.push(`inserir ${l.map((d) => `${d.vereador_nome} ${d.data_despesa}`)}`); return { error: null }; },
			}),
		};
		return { cliente: cliente as never, escritas, filtros };
	}
	const cotas = lerPlanilhaCmrj(PLANILHA, CADASTRO, ORIGEM)?.despesas ?? [];

	it("segunda carga igual não grava nada; só olha as linhas da leitura nova", async () => {
		const { cliente, escritas, filtros } = bancoFalso(cotas.map((d, i) => ({ ...d, id: `id${i}` })));
		expect(await gravarPlanilhaCmrj(cliente, ORIGEM.href, cotas)).toEqual({ mantidas: 5, inseridas: 0, removidas: 0 });
		expect(escritas).toEqual([]);
		expect(filtros).toContainEqual(["extraido_por", "planilha-mensal"]);
	});

	it("valor corrigido na planilha troca a linha do mês", async () => {
		const { cliente, escritas } = bancoFalso(cotas.map((d, i) => ({ ...d, id: `id${i}`, valor: i === 0 ? 1 : d.valor })));
		expect(await gravarPlanilhaCmrj(cliente, ORIGEM.href, cotas)).toEqual({ mantidas: 4, inseridas: 1, removidas: 1 });
		expect(escritas).toEqual(["remover id0", "inserir Carlo Caiado 2025-01-01"]);
	});
});
