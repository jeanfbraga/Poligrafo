import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Sites cujo robots.txt proíbe robôs (Disallow: /). O DOU tem caminho oficial: o INLABS. */
const PROIBIDOS = ["www.in.gov.br", "docigp.alerj.rj.gov.br"];

/** Arquivo que só mostra o link para a pessoa abrir, sem consultar. */
const SO_LINK = [path.join("src", "services", "integrations", "alerj", "despesas-base.ts")];

function arquivosDe(pasta: string): string[] {
	return fs.readdirSync(pasta, { recursive: true, encoding: "utf8" })
		.filter((f) => /\.(ts|tsx|mjs|js)$/.test(f))
		.map((f) => path.join(pasta, f));
}

describe("fontes que não aceitam robôs", () => {
	it("nenhum código do site ou das cargas consulta esses endereços", () => {
		const raiz = path.resolve(__dirname, "../..");
		const usos = ["src", "scripts"]
			.flatMap((p) => arquivosDe(path.join(raiz, p)))
			.filter((f) => !SO_LINK.some((l) => f.endsWith(l)))
			.filter((f) => PROIBIDOS.some((host) => fs.readFileSync(f, "utf8").includes(host)));
		expect(usos).toEqual([]);
	});
});
