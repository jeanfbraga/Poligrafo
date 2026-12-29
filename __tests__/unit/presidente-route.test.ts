import { beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({ linhas: [] as Record<string, any>[], erro: null as string | null, contagem: null as number | null }));

/** cpgf_despesas_cache em memória, com o corte de 1000 linhas do PostgREST. */
vi.mock("@/lib/supabase-admin", () => ({
	supabaseAdmin: {
		from: () => {
			const filtros: ((l: Record<string, any>) => boolean)[] = [];
			let contar = false;
			const achadas = () => banco.linhas.filter((l) => filtros.every((f) => f(l)));
			const falha = () => (banco.erro ? { message: banco.erro } : null);
			const q: any = {
				select: (_c: string, o?: { head?: boolean }) => ((contar = Boolean(o?.head)), q),
				eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
				like: (c: string, v: string) => (filtros.push((l) => String(l[c]).endsWith(v.slice(1))), q),
				order: () => q,
				range: async (de: number, ate: number) => ({ data: banco.erro ? null : achadas().slice(de, Math.min(ate + 1, de + 1000)), error: falha() }),
				then: (ok: (r: unknown) => void) => ok(contar ? { count: banco.contagem ?? achadas().length, error: falha() } : { data: achadas().slice(0, 1000), error: falha() }),
			};
			return q;
		},
	},
}));

import { GET } from "@/app/api/perfil/presidente/[id]/route";

const pedir = (id: string, busca = "") => GET(new Request(`http://localhost/api/perfil/presidente/${id}${busca}`), { params: Promise.resolve({ id }) });
const linha = (id: string, i: number, data: string, nome = "HOTEL X") => ({ id: i, id_presidente: id, nome_fornecedor: nome, cnpj_fornecedor: "00.000.000/0001-00", data_transacao: data, valor_transacao: "10.00" });

beforeEach(() => {
	banco.linhas = [
		...Array.from({ length: 2500 }, (_, i) => linha("dilma", i, i < 1200 ? "31/10/2015" : "01/02/2016")),
		linha("dilma", 9000, "02/02/2016", "SIGILOSO"),
		linha("lula", 9001, "09/01/2023"),
	];
	banco.erro = null;
	banco.contagem = null;
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("Presidente API Route", () => {
	it("404 para presidente fora da lista", async () => {
		const res = await pedir("fulano");
		expect(res.status).toBe(404);
		expect((await res.json()).error).toBe("Presidente não encontrado na base VIP.");
	});

	it("mandato certo e CPF parcial: o completo não sai do servidor", async () => {
		const res = await pedir("lula");
		expect(res.status).toBe(200);
		const texto = await res.text();
		const data = JSON.parse(texto);
		expect(data.perfil).toMatchObject({ id: "lula", mandato: expect.stringMatching(/^01\/01\/2023 - 04\/01\/20(27|31)$/) });
		expect(data.tse.cpf).toMatch(/^\*{3}\.\d{3}\.\d{3}-\*{2}$/);
		expect(texto).not.toMatch(/"\d{11}"/);
		expect((await (await pedir("bolsonaro")).json()).perfil.mandato).toBe("01/01/2019 - 31/12/2022");
	});

	it("soma TODOS os lançamentos, além das 1000 linhas de uma consulta, e guarda 1 dia na CDN", async () => {
		const res = await pedir("dilma");
		const { cpgf } = await res.json();
		expect(cpgf).toEqual({
			totalValor: 25_010, totalSigiloso: 10, countTotal: 2501, countSigiloso: 1, de: "31/10/2015", ate: "02/02/2016",
			meses: [{ mes: "2016-02", lancamentos: 1301, total: 13_010 }, { mes: "2015-10", lancamentos: 1200, total: 12_000 }],
		});
		expect(res.headers.get("Cache-Control")).toContain("s-maxage=86400");
	});

	it("banco fora do ar ou leitura incompleta: extrato nulo e sem cache, nunca R$ 0", async () => {
		banco.contagem = 3000;
		const parcial = await pedir("dilma");
		expect((await parcial.json()).cpgf).toBeNull();
		expect(parcial.headers.get("Cache-Control")).toBeNull();
		banco.erro = "timeout";
		expect((await (await pedir("dilma")).json()).cpgf).toBeNull();
		expect((await pedir("dilma", "?mes=2015-10")).status).toBe(503);
	});

	it("?mes devolve o mês inteiro com o favorecido; mês inválido é 400", async () => {
		const outubro = await (await pedir("dilma", "?mes=2015-10")).json();
		expect(outubro.lancamentos).toHaveLength(1200);
		expect(outubro.lancamentos[0]).toEqual({ data: "31/10/2015", nomeFornecedor: "HOTEL X", cnpj: "00.000.000/0001-00", valor: 10 });
		const fevereiro = await (await pedir("dilma", "?mes=2016-02")).json();
		expect(fevereiro.lancamentos.filter((l: any) => l.nomeFornecedor === null)).toHaveLength(1);
		expect((await pedir("dilma", "?mes=%25")).status).toBe(400);
		expect((await pedir("dilma", "?mes=")).status).toBe(400);
	});
});
