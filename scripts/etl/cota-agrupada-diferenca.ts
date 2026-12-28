/**
 * Gravação de `ceap_fornecedores_ano` (Banco de Perfil) só com a DIFERENÇA entre o arquivo oficial
 * e a base. Até 28/12/2026 a carga apagava e regravava os 4 anos toda terça: a tabela ocupava
 * 88 MB para 29 MB de dados, e o Banco de Perfil passou dos 500 MB do plano gratuito.
 *
 * Grava antes de apagar: se parar no meio, sobra um grupo antigo em vez de faltar um ano inteiro.
 * A próxima execução completa o que faltou.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Casa, LinhaAgrupada } from "./ceap-fornecedores-sync";

type ClientePerfil = Pick<SupabaseClient, "from">;

export interface ResultadoGravacao {
	mantidas: number;
	gravadas: number;
	removidas: number;
}

const TABELA = "ceap_fornecedores_ano";
const COLUNAS = "casa,id_parlamentar,ano,documento,tipo_despesa,fornecedor,valor_total,notas,primeira_data,ultima_data";
const CHAVE = "casa,id_parlamentar,ano,documento,tipo_despesa";
const LOTE = 1000;
/** Os documentos vão na URL do PostgREST: lotes curtos. */
const LOTE_EXCLUSAO = 200;

const chave = (l: LinhaAgrupada): string => JSON.stringify([Number(l.id_parlamentar), l.documento, l.tipo_despesa]);

const conteudo = (l: LinhaAgrupada): string =>
	JSON.stringify([l.fornecedor ?? null, Number(l.valor_total).toFixed(2), Number(l.notas), l.primeira_data ?? null, l.ultima_data ?? null]);

/** Lê até a página vazia: página curta não prova que acabou. */
async function lerBase(cliente: ClientePerfil, casa: Casa, ano: number): Promise<Map<string, LinhaAgrupada>> {
	const base = new Map<string, LinhaAgrupada>();
	for (let de = 0; ; ) {
		const { data, error } = await cliente.from(TABELA).select(COLUNAS).eq("casa", casa).eq("ano", ano)
			.order("id_parlamentar").order("documento").order("tipo_despesa").range(de, de + LOTE - 1);
		if (error) throw new Error(`Falha ao ler ${casa} ${ano}: ${error.message}`);
		const linhas = (data ?? []) as unknown as LinhaAgrupada[];
		if (!linhas.length) return base;
		for (const l of linhas) base.set(chave(l), l);
		de += linhas.length;
	}
}

async function gravar(cliente: ClientePerfil, linhas: LinhaAgrupada[]): Promise<void> {
	for (let i = 0; i < linhas.length; i += LOTE) {
		const { error } = await cliente.from(TABELA).upsert(linhas.slice(i, i + LOTE), { onConflict: CHAVE });
		if (error) throw new Error(`Falha ao gravar: ${error.message}`);
	}
}

/** Uma exclusão por parlamentar + tipo de despesa, com os documentos que saíram do arquivo. */
async function remover(cliente: ClientePerfil, casa: Casa, ano: number, sairam: LinhaAgrupada[]): Promise<void> {
	const grupos = new Map<string, LinhaAgrupada[]>();
	for (const l of sairam) {
		const k = `${l.id_parlamentar}|${l.tipo_despesa}`;
		grupos.set(k, [...(grupos.get(k) ?? []), l]);
	}
	for (const grupo of grupos.values()) {
		for (let i = 0; i < grupo.length; i += LOTE_EXCLUSAO) {
			const documentos = grupo.slice(i, i + LOTE_EXCLUSAO).map((l) => l.documento);
			const { error } = await cliente.from(TABELA).delete().eq("casa", casa).eq("ano", ano)
				.eq("id_parlamentar", grupo[0].id_parlamentar).eq("tipo_despesa", grupo[0].tipo_despesa).in("documento", documentos);
			if (error) throw new Error(`Falha ao remover ${casa} ${ano}: ${error.message}`);
		}
	}
}

/** Deixa o ano da casa igual ao arquivo, sem tocar no que não mudou. `linhas` já vem validado. */
export async function gravarDiferencaAgrupada(cliente: ClientePerfil, casa: Casa, ano: number, linhas: LinhaAgrupada[]): Promise<ResultadoGravacao> {
	const base = await lerBase(cliente, casa, ano);
	const mudaram: LinhaAgrupada[] = [];
	for (const linha of linhas) {
		const k = chave(linha);
		const atual = base.get(k);
		if (!atual || conteudo(atual) !== conteudo(linha)) mudaram.push(linha);
		base.delete(k);
	}
	const sairam = [...base.values()];
	await gravar(cliente, mudaram);
	await remover(cliente, casa, ano, sairam);
	return { mantidas: linhas.length - mudaram.length, gravadas: mudaram.length, removidas: sairam.length };
}
