import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Aeronave, lerAeronaves, salvarAeronaves, semPrefixoRepetido } from "../../scripts/etl/anac-sync";

const aeronave = (prefixo: string, extra: Partial<Aeronave> = {}): Aeronave => ({ prefixo, proprietario_documento: "1", proprietario_nome: "DONO", modelo: "M", fabricante: "F", situacao: "REGULAR", ...extra });

/** Recusa o lote com chave repetida, como o Postgres. */
function base(erroNoLote?: number) {
	const gravadas = new Map<string, Aeronave>();
	let lotes = 0;
	const upsert = async (lote: Aeronave[]) => {
		lotes++;
		if (lotes === erroNoLote || new Set(lote.map((a) => a.prefixo)).size !== lote.length) return { error: { message: "ON CONFLICT DO UPDATE command cannot affect row a second time" } };
		for (const a of lote) gravadas.set(a.prefixo, a);
		return { error: null };
	};
	return { client: { from: () => ({ upsert }) } as any, gravadas, lotes: () => lotes };
}

beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("carga da ANAC", () => {
	it("prefixo repetido não derruba o lote: fica o regular; empate, o último", async () => {
		expect(semPrefixoRepetido([aeronave("PTA", { proprietario_nome: "ATUAL" }), aeronave("PTA", { situacao: "CANCELADA", proprietario_nome: "ANTIGO" })])).toEqual([aeronave("PTA", { proprietario_nome: "ATUAL" })]);
		expect(semPrefixoRepetido([aeronave("PTB", { situacao: "CANCELADA" }), aeronave("PTB")])).toEqual([aeronave("PTB")]);
		expect(semPrefixoRepetido([aeronave("PTC", { proprietario_nome: "A" }), aeronave("PTC", { proprietario_nome: "B" })])[0].proprietario_nome).toBe("B");
		const db = base();
		const todas = Array.from({ length: 1200 }, (_, i) => aeronave(`P${i}`));
		await expect(salvarAeronaves(db.client, [...todas, ...todas.slice(0, 40)], 1000)).resolves.toBe(1200);
		expect([db.gravadas.size, db.lotes()]).toEqual([1200, 3]);
	});

	it("lote recusado reprova a carga, mas os outros são gravados; arquivo curto não grava nada", async () => {
		const todas = Array.from({ length: 1200 }, (_, i) => aeronave(`P${i}`));
		const comFalha = base(2);
		await expect(salvarAeronaves(comFalha.client, todas, 1000)).rejects.toThrow("1 lote(s) não foram gravados");
		expect(comFalha.gravadas.size).toBe(700);
		const curta = base();
		await expect(salvarAeronaves(curta.client, todas)).rejects.toThrow("Base preservada");
		expect(curta.lotes()).toBe(0);
	});

	it("lê o CSV oficial: pula a linha de data, tira o proprietário do JSON e ignora quem não tem", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anac-teste-"));
		const csv = path.join(dir, "a.csv");
		const dono = '"[{""NOME"":""EMPRESA X"",""DOCUMENTO"":""11.222.333/0001-81""}]"';
		fs.writeFileSync(csv, `Atualizado em: 2026-12-20\nMARCAS;PROPRIETARIOS;DS_MODELO;NM_FABRICANTE;DT_CANC\nPTAAA;${dono};172;CESSNA;\nPTBBB;${dono};;;010120\nPTCCC;;172;CESSNA;\n`);
		await expect(lerAeronaves(csv)).resolves.toEqual([
			{ prefixo: "PTAAA", proprietario_documento: "11222333000181", proprietario_nome: "EMPRESA X", modelo: "172", fabricante: "CESSNA", situacao: "REGULAR" },
			{ prefixo: "PTBBB", proprietario_documento: "11222333000181", proprietario_nome: "EMPRESA X", modelo: "DESCONHECIDO", fabricante: "DESCONHECIDO", situacao: "CANCELADA" },
		]);
		fs.rmSync(dir, { recursive: true, force: true });
	});
});
