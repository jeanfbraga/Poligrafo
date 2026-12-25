import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type LancamentoDoCartao, lerCartaoDoPortal, lerValor } from "../../scripts/etl/cpgf-portal";
import { gravarCartao, sincronizar } from "../../scripts/etl/cpgf-sync";
import { baseCeapFalsa } from "../helpers/base-ceap-falsa";

const CPGF = "Cartão de Pagamento do Governo Federal - CPGF";
const CPCC = "Cartão de Pagamento de Compras Centralizadas - CPCC";
const PERIODO = { inicio: "01/01/2023", fim: "31/12/2026" };

const gasto = (valor: number, extra: Partial<LancamentoDoCartao> = {}): LancamentoDoCartao => ({
	id_presidente: "lula", nome_fornecedor: "POSTO", cnpj_fornecedor: "00.000.000/0001-00", data_transacao: "01/10/2026", valor_transacao: valor, tipo_cartao: CPGF, ...extra,
});
const gastos = (n: number, extra: Partial<LancamentoDoCartao> = {}) => Array.from({ length: n }, (_, i) => gasto(i + 1, extra));
/** O banco em memória da cota filtra por qualquer coluna: serve para esta tabela também. */
const base = (linhas: LancamentoDoCartao[], opcoes?: Parameters<typeof baseCeapFalsa>[1]) => baseCeapFalsa(linhas.map((l, i) => ({ ...l, id: i + 1 })) as any, opcoes);
const valores = (db: ReturnType<typeof base>) => (db.linhas as any[]).map((l) => l.valor_transacao).sort((a, b) => a - b);

const doPortal = (valor: string, extra: object = {}) => ({ dataTransacao: "01/10/2026", valorTransacao: valor, tipoCartao: { descricao: CPGF }, estabelecimento: { id: 1, nome: "POSTO", cnpjFormatado: "00.000.000/0001-00" }, ...extra });
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });

/** Cada item é a resposta da próxima chamada; o último se repete. */
function portal(...respostas: (() => Response | Promise<Response>)[]) {
	const buscar = vi.fn(async (_url: any, _init?: any) => (respostas.length > 1 ? respostas.shift()! : respostas[0])());
	const esperar = vi.fn(async (_ms: number) => {});
	return { buscar, esperar, ler: () => lerCartaoDoPortal("lula", PERIODO, { chave: "segredo", buscar: buscar as any, esperar }) };
}

beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("leitura do Portal", () => {
	it("lê até a página vazia ou o 400 do fim, com a chave só no cabeçalho", async () => {
		for (const fim of [() => json([]), () => json({}, 400)]) {
			const p = portal(() => json([doPortal("1.234,56"), doPortal("200,00", { estabelecimento: { id: -1 } })]), () => json([doPortal("7,5")]), fim);
			await expect(p.ler()).resolves.toEqual([
				gasto(1234.56),
				gasto(200, { nome_fornecedor: "SIGILOSO", cnpj_fornecedor: "SIGILOSO" }),
				gasto(7.5),
			]);
			expect(p.buscar.mock.calls.map(([url]) => new URL(url).searchParams.get("pagina"))).toEqual(["1", "2", "3"]);
			expect(p.buscar.mock.calls[0][0]).not.toContain("segredo");
			expect(p.buscar.mock.calls[0][1].headers).toEqual({ "chave-api-dados": "segredo" });
		}
	});

	it("falha passageira é repetida; o limite de requisições espera mais", async () => {
		const p = portal(() => json({}, 429), () => json({}, 503), () => Promise.reject(new Error("rede")), () => json([doPortal("1,00")]), () => json([]));
		await expect(p.ler()).resolves.toHaveLength(1);
		expect(p.esperar.mock.calls.map(([ms]) => ms).slice(0, 3)).toEqual([30_000, 8000, 18_000]);
	});

	it("página que não volta derruba a leitura: nunca devolve só o que já leu", async () => {
		const erros = [() => json({}, 500), () => json({}, 403), () => json({ erro: "x" }), () => Promise.reject(new Error("rede"))];
		for (const erro of erros) {
			const p = portal(() => json([doPortal("1,00")]), erro);
			await expect(p.ler()).rejects.toThrow("Página 2 falhou 6 vezes");
		}
	});

	it("valor ou data em outro formato derruba a leitura, em vez de virar 0 ou 100 vezes mais", async () => {
		expect([lerValor("1.234.567,89"), lerValor("300"), lerValor("-12,30"), lerValor(286.79)]).toEqual([1234567.89, 300, -12.3, 286.79]);
		for (const ruim of ["286.79", "", null, undefined, "R$ 1,00"]) expect(() => lerValor(ruim)).toThrow("formato inesperado");
		await expect(portal(() => json([doPortal("1,00", { dataTransacao: "2026-10-01" })])).ler()).rejects.toThrow("Data em formato inesperado");
	});
});

describe("gravação da diferença", () => {
	it("mantém o igual, remove o que saiu, insere o que entrou e conta repetições", async () => {
		const db = base([gasto(10), gasto(10), gasto(20), ...gastos(200, { nome_fornecedor: "OUTRO" }), gasto(99, { id_presidente: "dilma" })]);
		const lidos = [gasto(10), gasto(10), gasto(10), gasto(30), ...gastos(200, { nome_fornecedor: "OUTRO" })];
		await expect(gravarCartao(db.client, "lula", lidos)).resolves.toEqual({ mantidos: 202, removidos: 1, inseridos: 2 });
		expect(db.gravacoes).toEqual([{ tipo: "remover", quantidade: 1 }, { tipo: "inserir", quantidade: 2 }]);
		expect((db.linhas as any[]).some((l) => l.id_presidente === "dilma")).toBe(true);
		await expect(gravarCartao(db.client, "lula", lidos)).resolves.toEqual({ mantidos: 204, removidos: 0, inseridos: 0 });
		expect(db.gravacoes).toHaveLength(2);
	});

	it("simulação compara e não grava", async () => {
		const db = base(gastos(5));
		await expect(gravarCartao(db.client, "lula", gastos(8), true)).resolves.toEqual({ mantidos: 5, removidos: 0, inseridos: 3 });
		expect(db.gravacoes).toEqual([]);
	});

	it.each([
		["leitura curta", gastos(980), "Leitura incompleta: 980 lançamentos, e a base tem 1000"],
		["leitura vazia", [], "Leitura incompleta: 0"],
		["sinal trocado", gastos(1000).map((l) => ({ ...l, valor_transacao: -l.valor_transacao })), "sinal suspeito"],
		["tudo sigiloso", gastos(1000, { nome_fornecedor: "SIGILOSO" }), "Sigilosos foram de 0% para 100%"],
		["tipo de cartão sumiu", gastos(1000, { tipo_cartao: CPCC }), "sem categoria que existe na base"],
	])("%s não grava nada", async (_caso, lidos, erro) => {
		const db = base(gastos(1000));
		await expect(gravarCartao(db.client, "lula", lidos)).rejects.toThrow(erro);
		expect(db.gravacoes).toEqual([]);
		expect(valores(db)).toEqual(gastos(1000).map((l) => l.valor_transacao));
	});

	it("base ilegível não grava nada; remoção recusada não insere", async () => {
		const ilegivel = base(gastos(3), { erroAoLer: "timeout" });
		await expect(gravarCartao(ilegivel.client, "lula", gastos(4))).rejects.toThrow("timeout");
		expect(ilegivel.gravacoes).toEqual([]);
		const presa = base([...gastos(200), gasto(999)], { erroAoRemover: "negado" });
		await expect(gravarCartao(presa.client, "lula", [...gastos(200), gasto(500)])).rejects.toThrow("negado");
		expect(presa.gravacoes).toEqual([]);
	});
});

it("presidente com falha fica como estava, os outros são gravados e a execução acusa", async () => {
	const db = base([...gastos(3), ...gastos(3, { id_presidente: "dilma" })]);
	const falhas = await sincronizar(db.client, async (id) => {
		if (id === "lula") throw new Error("Página 9 falhou");
		return gastos(4, { id_presidente: id });
	});
	expect(falhas).toEqual(["lula"]);
	const porPresidente = (id: string) => (db.linhas as any[]).filter((l) => l.id_presidente === id).length;
	expect(["lula", "bolsonaro", "dilma", "temer"].map(porPresidente)).toEqual([3, 4, 4, 4]);
});
