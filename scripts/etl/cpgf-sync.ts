/**
 * Cartão corporativo da Presidência (cpgf_despesas_cache, Banco Principal).
 *
 * Até 25/12/2026 a carga apagava o presidente inteiro e gravava o que tivesse lido, mesmo quando
 * uma página do Portal falhava no meio, e terminava verde. Agora lê tudo, confere com a base e só
 * então grava a diferença. Presidente com problema fica como estava e reprova a execução; os outros
 * seguem.
 *
 * Uso: npx tsx scripts/etl/cpgf-sync.ts [--simular]   (--simular lê e compara, sem gravar)
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import { ConferenciaDaCota } from './ceap-conferencia';
import { type LancamentoDoCartao, lerCartaoDoPortal, type Periodo } from './cpgf-portal';

const PRESIDENTES: Record<string, Periodo> = {
	lula: { inicio: '01/01/2023', fim: '31/12/2026' },
	bolsonaro: { inicio: '01/01/2019', fim: '31/12/2022' },
	dilma: { inicio: '01/01/2011', fim: '31/08/2016' },
	temer: { inicio: '31/08/2016', fim: '31/12/2018' },
};

const TABELA = 'cpgf_despesas_cache';
const COLUNAS = 'id,id_presidente,nome_fornecedor,cnpj_fornecedor,data_transacao,valor_transacao,tipo_cartao';
const LOTE = 1000;
/** Os ids vão na URL do PostgREST: lotes curtos. */
const LOTE_EXCLUSAO = 200;
/**
 * Mandato encerrado não encolhe (idêntico de outubro a dezembro de 2026) e o atual só cresce.
 * Se o Portal retirar mais que isso de verdade, confira lá antes de mudar o limite.
 */
const MAX_QUEDA = 0.01;
/** Sigilosos na base: de 1% a 12%. Salto maior é o Portal ter mudado o formato do favorecido. */
const MAX_ALTA_DO_SIGILO = 0.2;
const MIN_LINHAS_PARA_PROPORCAO = 100;

type Cliente = Pick<SupabaseClient, 'from'>;
type LinhaDaBase = LancamentoDoCartao & { id: number };

export interface ResultadoDaCarga {
	mantidos: number;
	removidos: number;
	inseridos: number;
}

const chave = (l: LancamentoDoCartao) => JSON.stringify([
	l.nome_fornecedor, l.cnpj_fornecedor, l.data_transacao, Number(l.valor_transacao).toFixed(2), l.tipo_cartao,
]);

/** Lê até a página vazia: página curta não prova que acabou. */
async function lerBase(client: Cliente, idPresidente: string): Promise<LinhaDaBase[]> {
	const linhas: LinhaDaBase[] = [];
	while (true) {
		const { data, error } = await client.from(TABELA)
			.select(COLUNAS).eq('id_presidente', idPresidente).gt('id', linhas.at(-1)?.id ?? 0)
			.order('id', { ascending: true }).limit(LOTE);
		if (error || !Array.isArray(data)) throw new Error(`Falha ao ler a base: ${error?.message ?? 'resposta inválida'}.`);
		if (data.length === 0) return linhas;
		linhas.push(...(data as unknown as LinhaDaBase[]));
	}
}

function proporcaoSigilosa(linhas: LancamentoDoCartao[]): number {
	return linhas.length ? linhas.filter((l) => l.nome_fornecedor === 'SIGILOSO').length / linhas.length : 0;
}

/** Lança se a leitura parece incompleta ou em outro formato. Roda antes de qualquer gravação. */
export function conferirLeitura(base: LancamentoDoCartao[], lidos: LancamentoDoCartao[]): void {
	if (lidos.length < base.length * (1 - MAX_QUEDA)) {
		throw new Error(`Leitura incompleta: ${lidos.length} lançamentos, e a base tem ${base.length}. Base preservada.`);
	}
	const conferencia = new ConferenciaDaCota();
	for (const l of lidos) conferencia.contar(l.valor_transacao, l.tipo_cartao);
	conferencia.exigirSinal();
	const tipos = new Map<string, number>();
	for (const l of base) tipos.set(l.tipo_cartao, (tipos.get(l.tipo_cartao) ?? 0) + 1);
	conferencia.exigirCategorias(tipos);
	if (base.length < MIN_LINHAS_PARA_PROPORCAO) return;
	const [antes, agora] = [proporcaoSigilosa(base), proporcaoSigilosa(lidos)];
	if (agora - antes > MAX_ALTA_DO_SIGILO) {
		throw new Error(`Sigilosos foram de ${(antes * 100).toFixed(0)}% para ${(agora * 100).toFixed(0)}%. Base preservada.`);
	}
}

/** Conta repetições: o Portal publica passagens idênticas (mesma companhia, dia e tarifa). */
function comparar(base: LinhaDaBase[], lidos: LancamentoDoCartao[]): { novos: LancamentoDoCartao[]; sobras: number[] } {
	const ids = new Map<string, number[]>();
	for (const l of base) {
		const k = chave(l);
		const iguais = ids.get(k);
		if (iguais) iguais.push(l.id);
		else ids.set(k, [l.id]);
	}
	const novos = lidos.filter((l) => ids.get(chave(l))?.pop() === undefined);
	return { novos, sobras: [...ids.values()].flat() };
}

/**
 * Deixa o presidente igual ao Portal, sem tocar no que não mudou. Remove antes de inserir: se
 * parar no meio, falta lançamento em vez de sobrar gasto em dobro, e a próxima carga completa.
 */
export async function gravarCartao(client: Cliente, idPresidente: string, lidos: LancamentoDoCartao[], simular = false): Promise<ResultadoDaCarga> {
	const base = await lerBase(client, idPresidente);
	conferirLeitura(base, lidos);
	const { novos, sobras } = comparar(base, lidos);
	const resultado = { mantidos: lidos.length - novos.length, removidos: sobras.length, inseridos: novos.length };
	if (simular) return resultado;
	for (let i = 0; i < sobras.length; i += LOTE_EXCLUSAO) {
		const { error } = await client.from(TABELA).delete().eq('id_presidente', idPresidente).in('id', sobras.slice(i, i + LOTE_EXCLUSAO));
		if (error) throw new Error(`Falha ao remover lote: ${error.message}.`);
	}
	for (let i = 0; i < novos.length; i += LOTE) {
		const { error } = await client.from(TABELA).insert(novos.slice(i, i + LOTE));
		if (error) throw new Error(`Falha ao inserir lote: ${error.message}.`);
	}
	return resultado;
}

/** Devolve os presidentes que falharam. */
export async function sincronizar(
	client: Cliente,
	ler: (id: string, periodo: Periodo) => Promise<LancamentoDoCartao[]>,
	simular = false,
): Promise<string[]> {
	const falhas: string[] = [];
	for (const [id, periodo] of Object.entries(PRESIDENTES)) {
		try {
			console.log(`[CPGF] ${id}: lendo o Portal...`);
			const r = await gravarCartao(client, id, await ler(id, periodo), simular);
			console.log(`[CPGF] ${id}: ${r.mantidos} mantidos, ${r.removidos} removidos, ${r.inseridos} inseridos${simular ? ' (simulação, nada gravado)' : ''}.`);
		} catch (e) {
			falhas.push(id);
			console.error(`[CPGF] ${id}: ${e instanceof Error ? e.message : e}`);
		}
	}
	return falhas;
}

async function main() {
	dotenv.config({ path: '.env.local' });
	const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, TRANSPARENCIA_API_KEY: chaveDoPortal } = process.env;
	if (!url || !key || !chaveDoPortal) throw new Error('Faltam NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ou TRANSPARENCIA_API_KEY.');
	const ler = (id: string, periodo: Periodo) => lerCartaoDoPortal(id, periodo, { chave: chaveDoPortal });
	const falhas = await sincronizar(createClient(url, key), ler, process.argv.includes('--simular'));
	if (falhas.length) throw new Error(`Carga incompleta: ${falhas.join(', ')}.`);
}

// Importar as funções nos testes não carrega credenciais nem executa a carga.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	main().catch((e) => {
		console.error('[CPGF]', e instanceof Error ? e.message : e);
		process.exitCode = 1;
	});
}
