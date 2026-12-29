import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-perfil", () => ({ supabasePerfilAdmin: {} }));

import { candidatoDaAssembleia, deputadosDaAssembleiaNaBase, juntarComAssembleia, ultimoMesCoberto } from "@/services/integrations/assembleias/deputados-base";
import { interpretarRef } from "@/services/core/alvo-ref";

const AGORA = new Date("2026-10-12T12:00:00Z");

function cliente(data: unknown, error: { message: string } | null = null) {
	const visoes: string[] = [];
	return {
		visoes,
		c: { from: (v: string) => (visoes.push(v), { select: async () => ({ data, error }) }) } as never,
	};
}

// alerj_deputados (DOCIGP) em 12/10/2026: o TSE marca Rodrigo Bacellar "NÃO ELEITO" em 2022,
// então ele não está em tse_eleitos, e o DivulgaCand recusa a Vercel.
const ALERJ = [
	{ deputado: "Rodrigo Da Silva Bacellar (Rodrigo Bacellar)", ultimo_ano: 2026 },
	{ deputado: "Rodrigo Amorim Dos Santos (Rodrigo Amorim)", ultimo_ano: 2026 },
	{ deputado: "Fulano Antigo Bacellar", ultimo_ano: 2022 },
];

describe("deputado estadual pela lista da própria assembleia", () => {
	it("acha pelo nome de urna e monta a ref da ALERJ que o pipe entende (sem documento)", async () => {
		const { c, visoes } = cliente(ALERJ);
		const r = await deputadosDaAssembleiaNaBase("ALERJ", "Rodrigo Bacellar", AGORA, c);
		expect(visoes).toEqual(["alerj_deputados"]);
		expect(r).toEqual([candidatoDaAssembleia("ALERJ", "Rodrigo Da Silva Bacellar (Rodrigo Bacellar)")]);
		expect(r[0]).toMatchObject({ uf: "RJ", casa: "ALERJ", cargo: "Deputado Estadual (RJ)", id: "RODRIGO DA SILVA BACELLAR" });
		expect(interpretarRef(r[0].ref)).toEqual({ tipo: "ASSEMBLEIA", uf: "RJ", casa: "ALERJ", nome: "RODRIGO DA SILVA BACELLAR", doc: "" });
	});

	it("nome parcial lista os que batem; quem saiu antes do ano passado fica de fora", async () => {
		const { c } = cliente(ALERJ);
		const r = await deputadosDaAssembleiaNaBase("ALERJ", "Rodrigo", AGORA, c);
		expect(r.map((x) => x.id)).toEqual(["RODRIGO DA SILVA BACELLAR", "RODRIGO AMORIM DOS SANTOS"]);
		expect((await deputadosDaAssembleiaNaBase("ALERJ", "Bacellar", AGORA, c)).map((x) => x.id)).toEqual(["RODRIGO DA SILVA BACELLAR"]);
	});

	it("ALESP usa a lista da ALESP; base fora do ar = [] com aviso no log", async () => {
		const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
		const { c, visoes } = cliente(null, { message: "timeout" });
		expect(await deputadosDaAssembleiaNaBase("ALESP", "André do Prado", AGORA, c)).toEqual([]);
		expect(visoes).toEqual(["alesp_deputados"]);
		expect(aviso).toHaveBeenCalledWith("[ALESP] Lista de deputados indisponível (timeout); seguindo sem ela.");
		aviso.mockRestore();
	});

	it("sem verba há mais de 3 meses: o cargo diz desde quando (sem afirmar que saiu, porque a base do RJ parou), e sem mandato atual na ordenação", async () => {
		// Bacellar: diploma cassado pelo TSE em 2026; última verba 03/2026, base da ALERJ até 07/2026.
		const linhas = [
			{ deputado: "Rodrigo Da Silva Bacellar (Rodrigo Bacellar)", ultimo_ano: 2026, ultimo_mes: "2026-03-01" },
			{ deputado: "Carlos Augusto Nogueira Pinto (Delegado Carlos Augusto)", ultimo_ano: 2026, ultimo_mes: "2026-07-01" },
			{ deputado: "Rodrigo Amorim Dos Santos (Rodrigo Amorim)", ultimo_ano: 2026, ultimo_mes: "2026-06-01" },
			{ deputado: "Carlos Minc", ultimo_ano: 2026, ultimo_mes: "2026-07-01" },
		];
		const r = await deputadosDaAssembleiaNaBase("ALERJ", "Rodrigo", AGORA, cliente(linhas).c);
		expect(r.map((x) => [x.id, x.cargo, x.emExercicio])).toEqual([
			["RODRIGO DA SILVA BACELLAR", "Deputado Estadual (RJ) — sem verba de gabinete desde 03/2026", false],
			["RODRIGO AMORIM DOS SANTOS", "Deputado Estadual (RJ)", undefined],
		]);
		const { mandatoAtual, ordenarCandidatos } = await import("@/services/core/busca-candidatos");
		expect(mandatoAtual(r[0])).toBe(false);
		expect(ordenarCandidatos(r, "Rodrigo", "RJ").map((x) => x.id)).toEqual(["RODRIGO AMORIM DOS SANTOS", "RODRIGO DA SILVA BACELLAR"]);
	});

	it("um lançamento isolado no mês mais novo não marca os outros (caso real do RJ em 28/12/2026)", async () => {
		const linhas = ["2026-09-01", "2026-07-01", "2026-07-01", "2026-07-01", "2026-05-01"].map((ultimo_mes, i) => ({ deputado: `Deputado Numero ${"ABCDE"[i]}zinho`, ultimo_ano: 2026, ultimo_mes }));
		expect(ultimoMesCoberto(linhas)).toBe("2026-07-01");
		expect(ultimoMesCoberto([])).toBeNull();
		const [quem] = await deputadosDaAssembleiaNaBase("ALERJ", "Deputado Numero Ezinho", new Date("2026-12-28T12:00:00Z"), cliente(linhas).c);
		expect([quem.cargo, quem.emExercicio]).toEqual(["Deputado Estadual (RJ)", undefined]);
	});

	it("na legislatura nova (02/2027), a lista antiga não apresenta ninguém como deputado", async () => {
		const linhas = [{ deputado: "Carlos Minc", ultimo_ano: 2026, ultimo_mes: "2026-08-01" }];
		const achar = (dia: string) => deputadosDaAssembleiaNaBase("ALERJ", "Carlos Minc", new Date(dia), cliente(linhas).c);
		expect(await achar("2027-01-31T12:00:00Z")).toHaveLength(1);
		expect(await achar("2027-02-01T12:00:00Z")).toEqual([]);
	});

	it("cargo do dossiê: ex-deputado só quando a verba parou; em exercício ou nome ambíguo, o de sempre", async () => {
		const { cargoForaDoExercicio } = await import("@/services/integrations/assembleias/deputados-base");
		const linhas = [
			{ deputado: "Rodrigo Da Silva Bacellar (Rodrigo Bacellar)", ultimo_ano: 2026, ultimo_mes: "2026-03-01" },
			{ deputado: "Rodrigo Amorim Dos Santos (Rodrigo Amorim)", ultimo_ano: 2026, ultimo_mes: "2026-07-01" },
		];
		expect(await cargoForaDoExercicio("ALERJ", "RODRIGO DA SILVA BACELLAR", AGORA, cliente(linhas).c)).toBe("Deputado Estadual (RJ) — sem verba de gabinete desde 03/2026");
		expect(await cargoForaDoExercicio("ALESP", "RODRIGO DA SILVA BACELLAR", AGORA, cliente(linhas).c)).toBe("Ex-deputado estadual (SP) — sem verba de gabinete desde 03/2026");
		expect(await cargoForaDoExercicio("ALERJ", "RODRIGO AMORIM DOS SANTOS", AGORA, cliente(linhas).c)).toBeNull();
		expect(await cargoForaDoExercicio("ALERJ", "Rodrigo", AGORA, cliente(linhas).c)).toBeNull();
	});

	it("base de eleitos + assembleia: a mesma pessoa não aparece duas vezes (a da base traz o CPF) e leva a marca de fora do exercício", () => {
		const daBase = [
			{ ...candidatoDaAssembleia("ALERJ", "RODRIGO DA SILVA BACELLAR"), ref: "ALERJ:DEPUTADO_ESTADUAL:RODRIGO%20DA%20SILVA%20BACELLAR:08661032792" },
			// Vereador homônimo de outra casa: nunca casa com o deputado.
			{ nome: "RODRIGO AMORIM DOS SANTOS", ref: "RJ:VEREADOR:rio-de-janeiro:SQ-1", casa: "CAMARA_MUNICIPAL_RJ", cargo: "Vereador em Rio de Janeiro", uf: "RJ", id: "1" },
		];
		const daAssembleia = [
			candidatoDaAssembleia("ALERJ", "Rodrigo Da Silva Bacellar (Rodrigo Bacellar)", "2026-03-01"),
			candidatoDaAssembleia("ALERJ", "Rodrigo Amorim Dos Santos (Rodrigo Amorim)"),
		];
		const r = juntarComAssembleia<any>(daBase, daAssembleia);
		expect(r.map((x) => x.ref)).toEqual([daBase[0].ref, daBase[1].ref, daAssembleia[1].ref]);
		expect(r[0]).toMatchObject({ cargo: "Deputado Estadual (RJ) — sem verba de gabinete desde 03/2026", emExercicio: false });
		expect(r[1].cargo).toBe("Vereador em Rio de Janeiro");
	});
});
