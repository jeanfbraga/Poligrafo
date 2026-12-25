import { describe, expect, it } from "vitest";
import { anosDaCarga, type DespesaCota, gravarDiferenca } from "../../scripts/etl/ceap-diferenca";
import { baseCeapFalsa, type LinhaFalsa } from "../helpers/base-ceap-falsa";

const nota = (valor: number, extra: Partial<DespesaCota> = {}): DespesaCota => ({
	id_deputado: 1, casa: "CAMARA", ano: 2026, cnpj_cpf_fornecedor: "12345678000190", nome_fornecedor: "Fornecedor",
	tipo_despesa: "Passagem", valor_documento: valor, data_documento: "2026-01-01T00:00:00", url_documento: null, ...extra,
});
const naBase = (...notas: DespesaCota[]): LinhaFalsa[] => notas.map((n, i) => ({ ...n, id: i + 1 }));
const valores = (linhas: LinhaFalsa[]) => linhas.map((l) => l.valor_documento).sort((a, b) => a - b);

describe("gravarDiferenca — só mexe no que mudou", () => {
	it("mantém o igual, remove o que saiu do arquivo e insere o que entrou", async () => {
		const db = baseCeapFalsa(naBase(nota(10), nota(20), nota(30)));
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, [nota(10), nota(30), nota(40)])).resolves.toEqual({ mantidas: 2, removidas: 1, inseridas: 1 });
		expect(valores(db.linhas)).toEqual([10, 30, 40]);
		expect(db.linhas.filter((l) => l.valor_documento !== 40).map((l) => l.id)).toEqual([1, 3]);
	});

	it("conta repetições: linhas idênticas no arquivo oficial são notas diferentes", async () => {
		const db = baseCeapFalsa(naBase(nota(10), nota(10), nota(10)));
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, [nota(10), nota(10)])).resolves.toMatchObject({ mantidas: 2, removidas: 1 });
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, [nota(10), nota(10), nota(10), nota(10)])).resolves.toMatchObject({ mantidas: 2, inseridas: 2 });
		expect(valores(db.linhas)).toEqual([10, 10, 10, 10]);
	});

	it("valor em texto ou com casas a mais é o mesmo valor da base (NUMERIC 14,2)", async () => {
		const db = baseCeapFalsa(naBase(nota("42.50" as unknown as number)));
		await gravarDiferenca(db.client, "CAMARA", 2026, [nota(42.5)]);
		expect(db.gravacoes).toEqual([]);
	});

	it("não toca na outra casa nem em outro ano", async () => {
		const db = baseCeapFalsa(naBase(nota(1), nota(2, { casa: "SENADO" }), nota(3, { ano: 2025 })));
		await gravarDiferenca(db.client, "CAMARA", 2026, []);
		expect(valores(db.linhas)).toEqual([2, 3]);
	});

	it("lê todas as páginas mesmo quando o servidor devolve menos que o pedido", async () => {
		const notas = Array.from({ length: 25 }, (_, i) => nota(i + 1));
		const db = baseCeapFalsa(naBase(...notas), { maxPorPagina: 10 });
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, notas)).resolves.toEqual({ mantidas: 25, removidas: 0, inseridas: 0 });
	});

	it("divide em lotes: 200 por remoção, 1000 por inserção", async () => {
		const db = baseCeapFalsa(naBase(...Array.from({ length: 450 }, (_, i) => nota(i + 1))));
		await gravarDiferenca(db.client, "CAMARA", 2026, Array.from({ length: 2100 }, (_, i) => nota(i + 1000)));
		expect(db.gravacoes.map((g) => [g.tipo, g.quantidade])).toEqual([
			["remover", 200], ["remover", 200], ["remover", 50],
			["inserir", 1000], ["inserir", 1000], ["inserir", 100],
		]);
	});

	it("base ilegível: não grava nada (senão duplicaria o ano)", async () => {
		const db = baseCeapFalsa(naBase(nota(1)), { erroAoLer: "timeout" });
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, [nota(2)])).rejects.toThrow("timeout");
		expect(db.gravacoes).toEqual([]);
	});

	it("remoção falhou: não insere (gasto em dobro é pior que nota faltando)", async () => {
		const db = baseCeapFalsa(naBase(nota(1)), { erroAoRemover: "somente leitura" });
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, [nota(2)])).rejects.toThrow("somente leitura");
		expect(valores(db.linhas)).toEqual([1]);
	});
});

describe("anosDaCarga", () => {
	it("ano atual e anterior sempre; os encerrados só no começo do mês ou com --todos", () => {
		expect(anosDaCarga(new Date(2026, 11, 25))).toEqual([2025, 2026]);
		expect(anosDaCarga(new Date(2026, 11, 1))).toEqual([2024, 2025, 2026]);
		expect(anosDaCarga(new Date(2026, 11, 25), true)).toEqual([2024, 2025, 2026]);
	});

	it("respeita a janela de 4 anos da limpeza: em 2028 não recarrega 2024", () => {
		expect(anosDaCarga(new Date(2028, 0, 1))).toEqual([2025, 2026, 2027, 2028]);
	});
});
