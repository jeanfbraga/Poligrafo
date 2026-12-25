import { describe, expect, it } from "vitest";
import { problemaDaCargaCmrj } from "../../scripts/etl/cmrj-resultado";

describe("carga da cota da Câmara do Rio", () => {
	it("zero despesa é sempre erro, com ou sem mensagem do portal", () => {
		expect(problemaDaCargaCmrj(0, [])).toContain("Nenhuma despesa");
		expect(problemaDaCargaCmrj(0, ["auxilio-alimentacao"])).toContain("auxilio-alimentacao");
	});

	it("categoria com erro não passa por carga completa", () => {
		expect(problemaDaCargaCmrj(120, ["selos-e-correspondencias"])).toContain("Carga incompleta: 120");
	});

	it("tudo lido: sem problema", () => {
		expect(problemaDaCargaCmrj(120, [])).toBeNull();
	});
});
