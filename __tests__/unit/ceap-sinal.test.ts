import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type DespesaCota, gravarDiferenca } from "../../scripts/etl/ceap-diferenca";
import { corrigirSinal, lerRegistros } from "../../scripts/etl/ceap-sync";
import { baseCeapFalsa } from "../helpers/base-ceap-falsa";

const nota = (valor: number): DespesaCota => ({
	id_deputado: 1, casa: "CAMARA", ano: 2026, cnpj_cpf_fornecedor: null, nome_fornecedor: "F",
	tipo_despesa: "TELEFONIA", valor_documento: valor, data_documento: null, url_documento: null,
});

describe("cota com o líquido de sinal trocado (Câmara, dezembro/2026)", () => {
	it("segue o sinal de vlrDocumento: gasto positivo, estorno negativo", () => {
		expect(corrigirSinal(-250, "250.0")).toBe(250);
		expect(corrigirSinal(-122.9, "385.49")).toBe(122.9); // com glosa
		expect(corrigirSinal(-2478.02, "-2478.02")).toBe(-2478.02); // estorno
		expect(corrigirSinal(1437.89, "1437.89")).toBe(1437.89); // formato normal
		expect(corrigirSinal(-10, undefined)).toBe(-10); // sem a coluna, não adivinha
		expect(corrigirSinal(null, "10")).toBeNull();
	});

	it("a leitura do CSV já entrega o valor certo", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ceap-sinal-"));
		try {
			const csv = path.join(dir, "a.csv");
			fs.writeFileSync(csv, "ideCadastro;numAno;vlrDocumento;vlrLiquido;txtCNPJCPF;txtFornecedor;txtDescricao;datEmissao;urlDocumento\n1;2026;250.0;-250.0;;F;TELEFONIA;;\n1;2026;-30.0;-30.0;;F;PASSAGEM;;\n");
			const valores: number[] = [];
			for await (const r of lerRegistros(csv, 2026)) valores.push(r.valor_documento);
			expect(valores).toEqual([250, -30]);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("salto de linhas não entra sozinho no Principal", async () => {
		const notas = Array.from({ length: 50 }, (_, i) => nota(i + 1));
		const db = baseCeapFalsa([]);
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, notas, 40)).rejects.toThrow("em 50 linhas (limite 40)");
		expect(db.gravacoes).toEqual([]);
		await expect(gravarDiferenca(db.client, "CAMARA", 2026, notas, Infinity)).resolves.toMatchObject({ inseridas: 50 });
	});
});
