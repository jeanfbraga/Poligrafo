import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-perfil", () => ({ supabasePerfilAdmin: {} }));

import { BASE_ATE, despesasAlerjParaOPipe } from "@/services/integrations/alerj/despesas-base";

const DEPUTADO = { deputado_id: 12, deputado: "Carlos Minc", ultimo_ano: 2026 };
const AGORA = new Date("2026-12-28T12:00:00Z");

async function rodar(resposta: unknown) {
	const eventos: [string, any][] = [];
	const itens = await despesasAlerjParaOPipe("Carlos Minc", (t, p) => eventos.push([t, p]), AGORA, async () => resposta as never);
	return { itens, eventos };
}

describe("despesas da ALERJ pela base guardada", () => {
	it("diz até quando a base vai e por quê; com mais de 300, avisa que são as maiores", async () => {
		const poucas = await rodar({ deputado: DEPUTADO, despesas: Array(12).fill({}) });
		expect(poucas.itens).toHaveLength(12);
		expect(poucas.eventos).toEqual([["STATUS", { msg: `[ALERJ] 12 despesa(s) de gabinete de Carlos Minc desde 2025. Nossa base vai até ${BASE_ATE}: o portal da ALERJ não aceita consulta automática.` }]]);
		const muitas = await rodar({ deputado: DEPUTADO, despesas: Array(300).fill({}) });
		expect(muitas.itens).toHaveLength(60);
		expect(muitas.eventos[0][1].msg).toContain("[ALERJ] As 300 maiores despesas de gabinete de Carlos Minc");
	});

	it("base fora do ar e nome não identificado viram avisos diferentes, nunca 'sem gastos'", async () => {
		expect((await rodar(null)).eventos[0][1].msg).toContain("indisponível");
		const semNome = await rodar({ deputado: null, despesas: [] });
		expect(semNome.eventos[0][0]).toBe("API_WARNING");
		expect(semNome.eventos[0][1].mensagem).toContain("não foi identificado");
	});
});
