import { describe, expect, it } from "vitest";
import { mesmoAutor } from "../../src/services/core/autor-emenda";
import { confirmarVinculoSocietario, nomesDeReferencia } from "../../src/services/core/socio-confirmacao";

describe("homônimos (caso Albuquerque, 28/12/2026)", () => {
	it("emenda: só o nome inteiro; o parêntese do Portal não conta", () => {
		expect(mesmoAutor("ALBUQUERQUE", "Albuquerque")).toBe(true);
		for (const outro of ["NIVALDO ALBUQUERQUE", "AJ ALBUQUERQUE", "BETO ALBUQUERQUE", "", undefined]) expect(mesmoAutor(outro, "Albuquerque")).toBe(false);
		expect(mesmoAutor("TIAGO DIMAS (EX-PARLAMENTAR LAZARO BOTELHO, NOS TERMOS ART. 78 LDO 2025)", "Tiago Dimas")).toBe(true);
		expect(mesmoAutor("JOAO CARLOS BACELAR", "João Carlos Bacelar")).toBe(true);
	});

	it("sócio: nome de urna de uma palavra não liga o político a empresa alheia", () => {
		const nomes = nomesDeReferencia(["José Francisco Lopes de Albuquerque", "Albuquerque"]);
		expect(confirmarVinculoSocietario({ razao_social: "ALBUQUERQUE TAXI AEREO LTDA", qsa: [] }, nomes, null).confirmado).toBe(false);
		expect(confirmarVinculoSocietario({ qsa: [{ nome_socio: "MARCELO LINS DE ALBUQUERQUE" }] }, nomes, null).confirmado).toBe(false);
		expect(confirmarVinculoSocietario({ qsa: [{ nome_socio: "JOSE FRANCISCO LOPES DE ALBUQUERQUE" }] }, nomes, null).confirmado).toBe(true);
	});
});

describe("dossiê guardado antes da correção", () => {
	it("não é reaproveitado; depois dela volta a valer a janela de 24 h", async () => {
		const { inicioDoCache } = await import("../../src/services/core/investigacao/cache");
		expect(inicioDoCache(Date.parse("2026-12-28T19:00:00Z"))).toBe("2026-12-28T18:00:00.000Z");
		expect(inicioDoCache(Date.parse("2027-01-10T12:00:00Z"))).toBe("2027-01-09T12:00:00.000Z");
	});
});
