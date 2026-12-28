/**
 * Planilhas anuais da cota de abastecimento e manutenção da Câmara do Rio: uma linha por vereador e
 * uma coluna por mês. Regras puras e gravação só do que mudou (testes em cmrj-planilha.test.ts).
 *
 * Até 28/12/2026 a leitura ligava a linha ao vereador pelo primeiro nome (a cota de Carlos Bolsonaro
 * caía em Carlo Caiado; a de todo "Dr.", em Dr. Gilberto), somava a coluna de litros como reais e,
 * sem CNPJ nem data, regravava tudo a cada dia: 67.005 linhas para 2.405 valores.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface CotaMensalCmrj {
	vereador_nome: string;
	fornecedor_nome: string;
	fornecedor_cnpj_cpf: null;
	valor: number;
	/** Primeiro dia do mês da cota (AAAA-MM-DD). */
	data_despesa: string;
	categoria_despesa: string;
	descricao: string;
	fonte_arquivo: string;
	extraido_por: string;
}

/** Como a planilha escreve → nome de urna no cadastro. Só grafias conferidas uma a uma. */
const GRAFIAS_DA_PLANILHA: Record<string, string> = {
	'JAIR DA M GOMES': 'JAIR DA MENDES GOMES',
	'RAFAEL SALTIE': 'RAFAEL SATIE',
	'WELLINGTON DIAS': 'WELINGTON DIAS',
};

function normalizar(nome: unknown): string {
	return String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

/** Nome inteiro igual (sem acento e pontuação); parecido não vale. */
export function acharVereador<T extends { nome_urna: string }>(nome: unknown, vereadores: T[]): T | null {
	const n = normalizar(nome);
	if (!n) return null;
	const alvo = GRAFIAS_DA_PLANILHA[n] ?? n;
	return vereadores.find((v) => normalizar(v.nome_urna) === alvo) ?? null;
}

/** Data serial do Excel (45658) → "2025-01-01"; o que não for data entre 2010 e 2050 → null. */
function mesDoSerial(v: unknown): string | null {
	if (typeof v !== 'number' || v < 40_179 || v > 54_789) return null;
	const d = new Date(Math.round((v - 25_569) * 86_400_000));
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

type Celulas = unknown[];

function acharCabecalho(linhas: Celulas[]): { inicio: number; colunaNome: number; meses: [number, string][] } | null {
	for (let i = 0; i < linhas.length; i++) {
		const linha = linhas[i] ?? [];
		const colunaNome = linha.findIndex((c) => normalizar(c) === 'VEREADORES');
		if (colunaNome < 0) continue;
		const meses = Array.from(linha, (c, j) => [j, mesDoSerial(c)] as [number, string | null]).filter((m): m is [number, string] => m[1] !== null);
		return meses.length ? { inicio: i + 1, colunaNome, meses } : null;
	}
	return null;
}

export interface LeituraPlanilha {
	despesas: CotaMensalCmrj[];
	/** Quem está na planilha e não no cadastro atual (mandatos anteriores, em geral). */
	semCadastro: string[];
}

/** null = a planilha não tem o formato vereador × mês. */
export function lerPlanilhaCmrj(linhas: Celulas[], vereadores: { nome_urna: string }[], origem: { categoria: string; href: string }): LeituraPlanilha | null {
	const cabecalho = acharCabecalho(linhas);
	if (!cabecalho) return null;
	const despesas: CotaMensalCmrj[] = [];
	const semCadastro: string[] = [];
	for (const linha of linhas.slice(cabecalho.inicio)) {
		const nome = linha?.[cabecalho.colunaNome];
		if (normalizar(nome) === 'TOTAL') break;
		if (!normalizar(nome)) continue;
		const vereador = acharVereador(nome, vereadores);
		if (!vereador) {
			semCadastro.push(String(nome).trim());
			continue;
		}
		for (const [coluna, mes] of cabecalho.meses) {
			const valor = linha[coluna];
			if (typeof valor !== 'number' || valor <= 0) continue;
			despesas.push({
				vereador_nome: vereador.nome_urna,
				fornecedor_nome: 'Despesa Consolidada (Planilha CMRJ)',
				fornecedor_cnpj_cpf: null,
				valor: Math.round(valor * 100) / 100,
				data_despesa: mes,
				categoria_despesa: origem.categoria,
				descricao: `Cota de abastecimento e manutenção de ${mes.slice(5, 7)}/${mes.slice(0, 4)}`,
				fonte_arquivo: origem.href,
				extraido_por: 'planilha-mensal',
			});
		}
	}
	return { despesas, semCadastro };
}

const TABELA = 'cmrj_despesas';
const LOTE = 1000;
const LOTE_EXCLUSAO = 100;

const chave = (d: Pick<CotaMensalCmrj, 'vereador_nome' | 'data_despesa' | 'valor'>): string => `${d.vereador_nome}|${d.data_despesa}|${Number(d.valor).toFixed(2)}`;

/**
 * Deixa as cotas mensais de um arquivo iguais à planilha: insere o que falta e remove o que mudou.
 * Só mexe nas linhas desta leitura (`extraido_por` = planilha-mensal).
 */
export async function gravarPlanilhaCmrj(cliente: Pick<SupabaseClient, 'from'>, href: string, despesas: CotaMensalCmrj[]): Promise<{ mantidas: number; inseridas: number; removidas: number }> {
	const base = new Map<string, string>();
	for (let de = 0; ; ) {
		const { data, error } = await cliente.from(TABELA).select('id,vereador_nome,data_despesa,valor')
			.eq('fonte_arquivo', href).eq('extraido_por', 'planilha-mensal').order('id').range(de, de + LOTE - 1);
		if (error) throw new Error(`Erro ao ler a cota da CMRJ: ${error.message}`);
		if (!data?.length) break;
		for (const l of data as (CotaMensalCmrj & { id: string })[]) base.set(chave(l), l.id);
		de += data.length;
	}
	const novas = despesas.filter((d) => !base.delete(chave(d)));
	const sobras = [...base.values()];
	for (let i = 0; i < sobras.length; i += LOTE_EXCLUSAO) {
		const { error } = await cliente.from(TABELA).delete().in('id', sobras.slice(i, i + LOTE_EXCLUSAO));
		if (error) throw new Error(`Erro ao remover cota da CMRJ: ${error.message}`);
	}
	for (let i = 0; i < novas.length; i += LOTE) {
		const { error } = await cliente.from(TABELA).insert(novas.slice(i, i + LOTE));
		if (error) throw new Error(`Erro ao salvar cota da CMRJ: ${error.message}`);
	}
	return { mantidas: despesas.length - novas.length, inseridas: novas.length, removidas: sobras.length };
}
