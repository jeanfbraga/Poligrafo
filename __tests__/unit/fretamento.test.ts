import { describe, expect, it } from "vitest";
import { fallbackL4HeuristicaMatematica, regexFretamento } from "../../src/services/ai/heuristics-engine";

describe("fretamento de aeronave × aluguel de carro", () => {
	it("só aeronave e táxi aéreo; a rubrica de veículos e de embarcações não", () => {
		for (const t of ["LOCAÇÃO OU FRETAMENTO DE AERONAVES", "ALFA TÁXI AÉREO LTDA", "ALFA TAXI AEREO LTDA"]) expect(regexFretamento.test(t)).toBe(true);
		for (const t of ["LOCAÇÃO OU FRETAMENTO DE VEÍCULOS AUTOMOTORES", "LOCAÇÃO OU FRETAMENTO DE EMBARCAÇÕES", "SERVIÇO DE TÁXI, PEDÁGIO E ESTACIONAMENTO"]) expect(regexFretamento.test(t)).toBe(false);
	});

	it("nota alta de locadora de carros não recebe texto de fretamento de aeronave", () => {
		const despesa = { cnpjCpfFornecedor: "06983735000169", nomeFornecedor: "LOCADORA LTDA", tipoDespesa: "LOCAÇÃO OU FRETAMENTO DE VEÍCULOS AUTOMOTORES", valorDocumento: 60000 };
		expect(JSON.stringify((fallbackL4HeuristicaMatematica as any)([despesa], [], "RR"))).not.toMatch(/fretamento de aeronave/i);
	});
});
