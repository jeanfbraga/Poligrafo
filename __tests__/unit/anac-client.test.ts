import { beforeEach, describe, expect, it, vi } from "vitest";

const consulta = vi.hoisted(() => {
	const q: Record<string, any> = {};
	for (const m of ["from", "select", "eq", "order"]) q[m] = vi.fn(() => q);
	q.limit = vi.fn();
	return q;
});
vi.mock("../../src/lib/supabase-admin", () => ({ supabaseAdmin: consulta }));

import { construirCard } from "../../src/components/nodes/card-model";
import { noAeronave } from "../../src/services/core/no-aeronave";
import { aeronaveCitada, aeronavesDaEmpresa, aeronavesDaPessoa } from "../../src/services/integrations/anac/client";

const CPF = "52998224725"; // a ANAC mostra 529XXXXXX25
const aviao = (prefixo: string, nome: string) => ({ prefixo, proprietario_documento: "52925", proprietario_nome: nome, modelo: "210N", fabricante: "CESSNA", situacao: "REGULAR" });
const responder = (data: unknown[] | null, error: unknown = null) => consulta.limit.mockResolvedValueOnce({ data, error });

beforeEach(() => vi.clearAllMocks());

describe("aeronaves da ANAC", () => {
	it("pessoa: dígitos visíveis do CPF e nome completo; sobrenome igual não basta (caso Albuquerque, 28/12/2026)", async () => {
		responder([aviao("PTAAA", "JOSÉ FRANCISCO LOPES DE ALBUQUERQUE"), aviao("PTLTW", "FERNANDO REGIS DE ALBUQUERQUE FILHO")]);
		const r = await aeronavesDaPessoa(CPF, ["José Francisco Lopes de Albuquerque", "Albuquerque"]);
		expect(consulta.eq).toHaveBeenCalledWith("proprietario_documento", "52925");
		expect(r.map((a) => a.prefixo)).toEqual(["PTAAA"]);
	});

	it("sem CPF válido não consulta: nome sozinho nunca liga um aviao a alguém", async () => {
		expect(await aeronavesDaPessoa(null, ["José Francisco Lopes de Albuquerque"])).toEqual([]);
		expect(consulta.from).not.toHaveBeenCalled();
	});

	it("empresa: CNPJ inteiro; documento de outro tamanho não consulta", async () => {
		responder([aviao("PSKMO", "EMPRESA LTDA")]);
		expect(await aeronavesDaEmpresa("24.542.953/0003-01")).toHaveLength(1);
		expect(consulta.eq).toHaveBeenCalledWith("proprietario_documento", "24542953000301");
		expect(await aeronavesDaEmpresa("123")).toEqual([]);
		expect(consulta.from).toHaveBeenCalledTimes(1);
	});

	it("matrícula citada só com hífen", async () => {
		responder([aviao("PRABC", "X")]);
		expect((await aeronaveCitada("voo pr-abc"))?.prefixo).toBe("PRABC");
		expect(consulta.eq).toHaveBeenCalledWith("prefixo", "PRABC");
		expect(await aeronaveCitada("HOTEL PRAIA E PRATA")).toBeNull();
	});

	it("base fora do ar: lista vazia e aviso no log", async () => {
		const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
		responder(null, new Error("DB timeout"));
		expect(await aeronavesDaEmpresa("24542953000301")).toEqual([]);
		expect(aviso).toHaveBeenCalledWith("[ANAC] Erro ao buscar aeronaves no Supabase:", "DB timeout");
		aviso.mockRestore();
	});

	it("na tela é aeronave registrada, sem R$ 0,00; contrato sem valor diz 'Não informado'", () => {
		const card = construirCard("CONTRATO", noAeronave("anac", "pessoa-1", aviao("PTAAA", "FULANO")).data);
		expect(card).toMatchObject({ tag: "Aeronave registrada", fonte: "ANAC · Registro Aeronáutico", chave: { label: "Matrícula", valor: "PTAAA" } });
		expect(JSON.stringify(card)).not.toContain("R$");
		// Dossiê guardado no formato antigo.
		expect(construirCard("CONTRATO", { label: "AERONAVE PTLTW", valor: 0, codigo: "PTLTW", ano: "RAB/ANAC" }).chave.valor).toBe("PTLTW");
		expect(construirCard("CONTRATO", { label: "C", valor: 0 }).chave.valor).toBe("Não informado");
	});
});
