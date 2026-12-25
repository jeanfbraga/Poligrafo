import { vi } from "vitest";
import type { DespesaCota } from "../../scripts/etl/ceap-diferenca";

export type LinhaFalsa = DespesaCota & { id: number };

/** ceap_despesas_cache em memória: filtra, ordena, pagina e grava como o PostgREST. */
export function baseCeapFalsa(iniciais: LinhaFalsa[] = [], opcoes: { maxPorPagina?: number; erroAoLer?: string; erroAoRemover?: string; erroAoInserir?: string } = {}) {
	const linhas = [...iniciais];
	const gravacoes: { tipo: "remover" | "inserir"; quantidade: number }[] = [];
	let proximoId = Math.max(0, ...linhas.map((l) => l.id)) + 1;
	const erro = (message?: string) => (message ? { message } : null);

	const from = vi.fn(() => {
		const filtros: ((l: LinhaFalsa) => boolean)[] = [];
		let remover = false;
		const q = {
			select: () => q,
			delete: () => ((remover = true), q),
			eq: (c: keyof LinhaFalsa, v: unknown) => (filtros.push((l) => l[c] === v), q),
			gt: (c: "id", v: number) => (filtros.push((l) => l[c] > v), q),
			order: () => q,
			limit: async (n: number) => {
				if (opcoes.erroAoLer) return { data: null, error: erro(opcoes.erroAoLer) };
				const achadas = linhas.filter((l) => filtros.every((f) => f(l))).sort((a, b) => a.id - b.id);
				return { data: achadas.slice(0, Math.min(n, opcoes.maxPorPagina ?? n)), error: null };
			},
			in: async (_c: "id", ids: number[]) => {
				if (!remover) throw new Error("in() só é usado na remoção");
				if (opcoes.erroAoRemover) return { error: erro(opcoes.erroAoRemover) };
				const saem = linhas.filter((l) => ids.includes(l.id) && filtros.every((f) => f(l)));
				for (const l of saem) linhas.splice(linhas.indexOf(l), 1);
				gravacoes.push({ tipo: "remover", quantidade: saem.length });
				return { error: null };
			},
			insert: async (lote: DespesaCota[]) => {
				if (opcoes.erroAoInserir) return { error: erro(opcoes.erroAoInserir) };
				for (const d of lote) linhas.push({ ...d, id: proximoId++ });
				gravacoes.push({ tipo: "inserir", quantidade: lote.length });
				return { error: null };
			},
		};
		return q;
	});
	const rpc = vi.fn().mockResolvedValue({ error: null });
	return { client: { from, rpc } as any, from, rpc, linhas, gravacoes };
}
