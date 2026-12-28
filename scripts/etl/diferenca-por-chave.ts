/**
 * Gravação por DIFERENÇA nas bases agregadas do Banco de Perfil (`ceap_fornecedores_ano` e
 * `alesp_despesas`): compara o arquivo oficial com a base e só toca no que mudou. Até 28/12/2026
 * essas cargas regravavam tudo toda semana; as linhas mortas levaram o banco a 524 MB, acima dos
 * 500 MB do plano gratuito.
 *
 * Grava antes de apagar: se parar no meio, sobra uma linha antiga em vez de faltar gasto. A
 * próxima execução completa o que faltou.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type ClientePerfil = Pick<SupabaseClient, "from">;

export interface ResultadoGravacao {
	mantidas: number;
	gravadas: number;
	removidas: number;
}

type Valor = string | number | null;

export interface TabelaPorChave<T extends { documento: string }> {
	tabela: string;
	/** Colunas da chave única, com `documento` por último. */
	chave: (keyof T & string)[];
	/** Demais colunas gravadas. */
	conteudo: (keyof T & string)[];
	/** Colunas NUMERIC: o banco devolve texto, com 2 casas. */
	decimais: (keyof T & string)[];
	/** Parte da base que o arquivo cobre (ex.: casa e ano). */
	filtro?: Record<string, string | number>;
	/** Acima desta fração da base, o arquivo é considerado incompleto e nada é gravado. */
	maxRemocao?: number;
}

const LOTE = 1000;
/** Os documentos vão na URL do PostgREST: lotes curtos. */
const LOTE_EXCLUSAO = 200;

function assinatura<T extends { documento: string }>(t: TabelaPorChave<T>, linha: T, colunas: (keyof T & string)[]): string {
	return JSON.stringify(colunas.map((c) => (t.decimais.includes(c) ? Number(linha[c]).toFixed(2) : String(linha[c] ?? ""))));
}

/** Lê até a página vazia: página curta não prova que acabou. */
async function lerBase<T extends { documento: string }>(cliente: ClientePerfil, t: TabelaPorChave<T>): Promise<Map<string, T>> {
	const base = new Map<string, T>();
	for (let de = 0; ; ) {
		let q = cliente.from(t.tabela).select([...t.chave, ...t.conteudo].join(","));
		for (const [coluna, valor] of Object.entries(t.filtro ?? {})) q = q.eq(coluna, valor);
		for (const coluna of t.chave) q = q.order(coluna);
		const { data, error } = await q.range(de, de + LOTE - 1);
		if (error) throw new Error(`Falha ao ler ${t.tabela}: ${error.message}`);
		const linhas = (data ?? []) as unknown as T[];
		if (!linhas.length) return base;
		for (const l of linhas) base.set(assinatura(t, l, t.chave), l);
		de += linhas.length;
	}
}

async function gravar<T extends { documento: string }>(cliente: ClientePerfil, t: TabelaPorChave<T>, linhas: T[]): Promise<void> {
	for (let i = 0; i < linhas.length; i += LOTE) {
		const { error } = await cliente.from(t.tabela).upsert(linhas.slice(i, i + LOTE), { onConflict: t.chave.join(",") });
		if (error) throw new Error(`Falha ao gravar ${t.tabela}: ${error.message}`);
	}
}

/** Uma exclusão por grupo de mesma chave, com os documentos que saíram do arquivo. */
async function remover<T extends { documento: string }>(cliente: ClientePerfil, t: TabelaPorChave<T>, sairam: T[]): Promise<void> {
	const colunas = t.chave.filter((c) => c !== "documento");
	const grupos = new Map<string, T[]>();
	for (const l of sairam) {
		const k = assinatura(t, l, colunas);
		const grupo = grupos.get(k);
		if (grupo) grupo.push(l);
		else grupos.set(k, [l]);
	}
	for (const grupo of grupos.values()) {
		for (let i = 0; i < grupo.length; i += LOTE_EXCLUSAO) {
			let q = cliente.from(t.tabela).delete();
			for (const c of colunas) q = q.eq(c, grupo[0][c] as Valor);
			const { error } = await q.in("documento", grupo.slice(i, i + LOTE_EXCLUSAO).map((l) => l.documento));
			if (error) throw new Error(`Falha ao remover de ${t.tabela}: ${error.message}`);
		}
	}
}

/** Deixa a parte filtrada da base igual ao arquivo. `linhas` já vem validado por quem chama. */
export async function gravarDiferencaPorChave<T extends { documento: string }>(cliente: ClientePerfil, t: TabelaPorChave<T>, linhas: T[]): Promise<ResultadoGravacao> {
	const base = await lerBase(cliente, t);
	const naBase = base.size;
	const mudaram: T[] = [];
	for (const linha of linhas) {
		const k = assinatura(t, linha, t.chave);
		const atual = base.get(k);
		if (!atual || assinatura(t, atual, t.conteudo) !== assinatura(t, linha, t.conteudo)) mudaram.push(linha);
		base.delete(k);
	}
	const sairam = [...base.values()];
	if (sairam.length > naBase * (t.maxRemocao ?? 1)) {
		throw new Error(`O arquivo apagaria ${sairam.length} das ${naBase} linhas de ${t.tabela}: arquivo incompleto, base preservada`);
	}
	await gravar(cliente, t, mudaram);
	await remover(cliente, t, sairam);
	return { mantidas: linhas.length - mudaram.length, gravadas: mudaram.length, removidas: sairam.length };
}
