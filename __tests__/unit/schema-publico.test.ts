import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Quem instala o projeto cria o banco só com supabase/schema.sql. Tabela usada no código e
 * ausente dali quebra a instalação sem aviso (em 28/12/2026 faltavam oito, a de eleitos entre elas).
 */
const RAIZ = path.resolve(__dirname, "../..");
const SCHEMA = fs.readFileSync(path.join(RAIZ, "supabase/schema.sql"), "utf8");

function tabelasDoCodigo(): string[] {
	const nomes = ["src", "scripts"].flatMap((pasta) =>
		fs.readdirSync(path.join(RAIZ, pasta), { recursive: true, encoding: "utf8" })
			.filter((f) => /\.(ts|tsx|mjs)$/.test(f))
			.flatMap((f) => [...fs.readFileSync(path.join(RAIZ, pasta, f), "utf8")
				.matchAll(/\.(?:from|rpc)\(\s*["']([a-z_0-9]+)["']/g)].map((m) => m[1])));
	return [...new Set(nomes)].sort();
}

const criada = (nome: string) =>
	new RegExp(`CREATE (?:OR REPLACE )?(?:TABLE|VIEW|MATERIALIZED VIEW|FUNCTION)(?: IF NOT EXISTS)? public\\.${nome}\\b`).test(SCHEMA);

describe("schema público (supabase/schema.sql)", () => {
	it("cria toda tabela, visão e função que o código usa", () => {
		const usadas = tabelasDoCodigo();
		expect(usadas.length).toBeGreaterThan(20);
		expect(usadas.filter((nome) => !criada(nome))).toEqual([]);
	});

	it("tira a leitura pública por último, depois de criar todas as tabelas", () => {
		const semLeitura = SCHEMA.indexOf("SEM LEITURA PÚBLICA");
		expect(semLeitura).toBeGreaterThan(SCHEMA.lastIndexOf("CREATE TABLE"));
	});
});
