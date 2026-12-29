import { afterEach, describe, expect, it, vi } from "vitest";
import * as roteador from "../../src/app/api/investigar/municipios/router";

/**
 * A base própria de Aracaju saiu em 28/12/2026: gravava o CNPJ da prefeitura como se fosse o do
 * fornecedor e era consultada por qualquer pedaço do nome do vereador. Os contratos do órgão vêm do PNCP.
 */
describe("Municipal Router: Sergipe (SE)", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("vereador de Aracaju ou do interior: nenhuma consulta e nenhum contrato pelo nome", async () => {
		const rede = vi.fn(async () => new Response("[]"));
		vi.stubGlobal("fetch", rede);
		for (const municipio of ["aracaju", "lagarto"]) {
			expect(await roteador.buscarDespesasMunicipalMestre("SE", "12345678900", "Levi Oliveira", municipio, "CAMARA_MUNICIPAL_LOCAL")).toEqual([]);
		}
		expect(rede).not.toHaveBeenCalled();
		expect(roteador.TCES_APOSENTADOS.SE).toContain("404");
	});

	it("a varredura de municípios no TSE ao vivo saiu (o vereador vem da base de eleitos)", () => {
		expect("buscarMunicipalMestre" in roteador).toBe(false);
	});
});
