import { describe, expect, it } from "vitest";
import { ConferenciaDaCota } from "../../scripts/etl/ceap-conferencia";
import { type DespesaCota, gravarDiferenca } from "../../scripts/etl/ceap-diferenca";
import { baseCeapFalsa } from "../helpers/base-ceap-falsa";

const nota = (valor: number, tipo = "TELEFONIA"): DespesaCota => ({
	id_deputado: 1, casa: "CAMARA", ano: 2026, cnpj_cpf_fornecedor: null, nome_fornecedor: "F",
	tipo_despesa: tipo, valor_documento: valor, data_documento: null, url_documento: null,
});
const varias = (n: number, valor: (i: number) => number, tipo?: string) => Array.from({ length: n }, (_, i) => nota(valor(i), tipo));
const naBase = (notas: DespesaCota[]) => baseCeapFalsa(notas.map((n, i) => ({ ...n, id: i + 1 })));

function conferir(valores: number[]) {
	const c = new ConferenciaDaCota();
	for (const v of valores) c.contar(v, "TELEFONIA");
	return () => c.exigirSinal();
}

describe("conferência do arquivo da cota antes de gravar", () => {
	it("recusa valores invertidos e soma negativa; aceita os estornos normais e ano recém-aberto", () => {
		expect(conferir(Array.from({ length: 200 }, () => -10))).toThrow("200 de 200 valores negativos");
		expect(conferir([...Array.from({ length: 180 }, () => 1), ...Array.from({ length: 20 }, () => -100)])).toThrow("sinal suspeito");
		// 2024 na Câmara: 5% de estornos.
		expect(conferir(Array.from({ length: 200 }, (_, i) => (i % 20 === 0 ? -10 : 10)))).not.toThrow();
		expect(conferir([-10, -20, 5])).not.toThrow();
	});

	it("arquivo com o sinal trocado não remove nem insere nada na base", async () => {
		const db = naBase(varias(300, (i) => i + 1));
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, varias(300, (i) => -(i + 1)))).rejects.toThrow("Base preservada");
		expect(db.gravacoes).toEqual([]);
		expect(db.linhas).toHaveLength(300);
	});

	it("arquivo sem uma categoria grande da base não grava; categoria pequena pode sair", async () => {
		const telefonia = varias(300, (i) => i + 1);
		const grande = naBase([...telefonia, ...varias(120, (i) => i + 1, "PASSAGEM AÉREA - SIGEPA")]);
		await expect(gravarDiferenca(grande.client, "CAMARA", 2026, telefonia)).rejects.toThrow("PASSAGEM AÉREA - SIGEPA (120 linhas na base)");
		expect(grande.gravacoes).toEqual([]);
		const pequena = naBase([...telefonia, ...varias(5, (i) => i + 1, "SERVIÇOS POSTAIS")]);
		await expect(gravarDiferenca(pequena.client, "CAMARA", 2026, telefonia)).resolves.toEqual({ mantidas: 300, removidas: 5, inseridas: 0 });
	});

	it("depois de uma carga ruim, o arquivo certo volta a entrar", async () => {
		const db = naBase(varias(300, (i) => -(i + 1)));
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, varias(300, (i) => i + 1))).resolves.toMatchObject({ removidas: 300, inseridas: 300 });
	});
});
