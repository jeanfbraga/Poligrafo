/**
 * Gravação da cota (ceap_despesas_cache, Banco Principal) só com a DIFERENÇA entre o arquivo
 * oficial e a base. Usada pela Câmara (ceap-sync.ts) e pelo Senado (ceap-senado-sync.ts).
 *
 * Até 25/12/2026 cada carga apagava e regravava todos os anos inteiros (577 mil linhas da Câmara
 * a cada 3 dias). Os dados quase não mudam, mas os índices incharam para 137 MB e o banco chegou a
 * 479 MB; acima de 500 MB o plano gratuito fica só leitura.
 *
 * O arquivo oficial repete linhas idênticas de propósito (17 mil na Câmara), então a comparação
 * conta repetições: três notas iguais no arquivo são três linhas na base.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ANO_INICIO_CEAP } from '../../src/lib/investigacao/cota';
import { ConferenciaDaCota } from './ceap-conferencia';

export interface DespesaCota {
	id_deputado: number;
	casa: string;
	ano: number;
	cnpj_cpf_fornecedor: string | null;
	nome_fornecedor: string;
	tipo_despesa: string;
	valor_documento: number;
	data_documento: string | null;
	url_documento: string | null;
}

export interface ResultadoDiferenca {
	mantidas: number;
	removidas: number;
	inseridas: number;
}

/**
 * O arquivo cresce ~1,5 mil notas entre uma carga e outra. Em 28/12/2026 a base estava sem as
 * passagens SIGEPA: a carga seguinte entraria com ~110 mil linhas de uma vez, com o Principal perto
 * do limite do plano. Um salto desses só entra com --permitir-crescimento, depois de medir o banco.
 */
const MAX_CRESCIMENTO = 20_000;

type ClienteCota = Pick<SupabaseClient, 'from'>;
type LinhaDaBase = Omit<DespesaCota, 'casa' | 'ano'> & { id: number };

const TABELA = 'ceap_despesas_cache';
const COLUNAS = 'id,id_deputado,cnpj_cpf_fornecedor,nome_fornecedor,tipo_despesa,valor_documento,data_documento,url_documento';
const LOTE_LEITURA = 1000;
const LOTE_INSERCAO = 1000;
/** Os ids vão na URL do PostgREST: lotes curtos. */
const LOTE_EXCLUSAO = 200;
/** Mesma janela da limpeza central (regra ceap-janela-4-anos): o ano atual e os 3 anteriores. */
const ANOS_NA_JANELA = 4;
/** As cargas rodam a cada 2 ou 3 dias, sempre no dia 1º; a folga cobre atraso do agendador. */
const ULTIMO_DIA_DA_CARGA_COMPLETA = 3;

/**
 * Anos de cada carga: o atual e o anterior sempre; os mais antigos, já encerrados, só no começo do
 * mês (ou com `todos`). Conferir um ano lê todas as linhas dele, e o plano gratuito limita o tráfego.
 */
export function anosDaCarga(hoje: Date = new Date(), todos = false): number[] {
	const atual = hoje.getFullYear();
	const inicio = Math.max(ANO_INICIO_CEAP, atual - ANOS_NA_JANELA + 1);
	const janela = Array.from({ length: atual - inicio + 1 }, (_, i) => inicio + i);
	const completa = todos || hoje.getDate() <= ULTIMO_DIA_DA_CARGA_COMPLETA;
	return completa ? janela : janela.filter((ano) => ano >= atual - 1);
}

type Comparavel = Omit<DespesaCota, 'casa' | 'ano'>;

function chave(d: Comparavel): string {
	return JSON.stringify([
		Number(d.id_deputado),
		d.cnpj_cpf_fornecedor ?? null,
		d.nome_fornecedor ?? null,
		d.tipo_despesa ?? null,
		Number(d.valor_documento).toFixed(2), // NUMERIC(14,2) na base
		d.data_documento ?? null,
		d.url_documento ?? null,
	]);
}

interface BaseDoAno {
	/** Ids por conteúdo. */
	ids: Map<string, number[]>;
	/** Linhas por tipo de despesa. */
	categorias: Map<string, number>;
}

/** Lê até a página vazia: página curta não prova que acabou. */
async function lerBase(client: ClienteCota, casa: string, ano: number): Promise<BaseDoAno> {
	const base = new Map<string, number[]>();
	const categorias = new Map<string, number>();
	let ultimoId = 0;
	while (true) {
		const { data, error } = await client.from(TABELA)
			.select(COLUNAS).eq('ano', ano).eq('casa', casa).gt('id', ultimoId)
			.order('id', { ascending: true }).limit(LOTE_LEITURA);
		if (error) throw new Error(`Falha ao ler a base (${casa} ${ano}): ${error.message}`);
		if (!Array.isArray(data)) throw new Error(`Resposta inválida ao ler a base (${casa} ${ano}).`);
		if (data.length === 0) return { ids: base, categorias };
		for (const linha of data as unknown as LinhaDaBase[]) {
			if (!Number.isSafeInteger(linha.id) || linha.id <= ultimoId) {
				throw new Error(`Leitura da base (${casa} ${ano}) sem progresso ou com ids fora de ordem.`);
			}
			ultimoId = linha.id;
			const k = chave(linha);
			const ids = base.get(k);
			if (ids) ids.push(linha.id);
			else base.set(k, [linha.id]);
			categorias.set(linha.tipo_despesa, (categorias.get(linha.tipo_despesa) ?? 0) + 1);
		}
	}
}

async function emLotes<T>(itens: T[], tamanho: number, gravar: (lote: T[]) => Promise<void>): Promise<void> {
	for (let i = 0; i < itens.length; i += tamanho) await gravar(itens.slice(i, i + tamanho));
}

/**
 * Deixa o ano da casa igual ao arquivo oficial, sem tocar no que não mudou. `registros` já vem
 * validado por quem chama. Nada é gravado antes de a base e o arquivo serem lidos inteiros e de
 * o arquivo passar na conferência de sinal e de categorias (ceap-conferencia.ts).
 * Remove antes de inserir: se parar no meio, falta nota em vez de sobrar gasto em dobro. A
 * próxima execução completa o que faltou.
 */
export async function gravarDiferenca(
	client: ClienteCota,
	casa: string,
	ano: number,
	registros: AsyncIterable<DespesaCota> | Iterable<DespesaCota>,
	maxCrescimento = process.argv.includes('--permitir-crescimento') ? Infinity : MAX_CRESCIMENTO,
): Promise<ResultadoDiferenca> {
	const { ids: base, categorias } = await lerBase(client, casa, ano);
	const conferencia = new ConferenciaDaCota();
	const novas: DespesaCota[] = [];
	let mantidas = 0;
	for await (const registro of registros) {
		conferencia.contar(registro.valor_documento, registro.tipo_despesa);
		const ids = base.get(chave(registro));
		if (ids?.length) {
			ids.pop();
			mantidas++;
		} else {
			novas.push(registro);
		}
	}
	conferencia.exigirSinal();
	conferencia.exigirCategorias(categorias);
	const sobras = [...base.values()].flat();
	const crescimento = novas.length - sobras.length;
	if (crescimento > maxCrescimento) {
		throw new Error(`Carga aumentaria ${casa} ${ano} em ${crescimento} linhas (limite ${maxCrescimento}). Confira o espaço do banco e rode com --permitir-crescimento. Base preservada.`);
	}

	await emLotes(sobras, LOTE_EXCLUSAO, async (ids) => {
		const { error } = await client.from(TABELA).delete().eq('ano', ano).eq('casa', casa).in('id', ids);
		if (error) throw new Error(`Falha ao remover lote (${casa} ${ano}): ${error.message}`);
	});
	await emLotes(novas, LOTE_INSERCAO, async (lote) => {
		const { error } = await client.from(TABELA).insert(lote);
		if (error) throw new Error(`Falha ao inserir lote (${casa} ${ano}): ${error.message}`);
	});
	return { mantidas, removidas: sobras.length, inseridas: novas.length };
}
