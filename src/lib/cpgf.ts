/* Helpers do extrato do cartão corporativo (CPGF) da Presidência. */

export interface LancamentoCpgf {
	data?: string;
	/** null = favorecido sob sigilo. */
	nomeFornecedor: string | null;
	cnpj?: string | null;
	valor: number;
}

export interface MesCpgf {
	/** "aaaa-mm" */
	mes: string;
	lancamentos: number;
	total: number;
}

export interface ResumoCpgf {
	totalValor: number;
	totalSigiloso: number;
	countTotal: number;
	countSigiloso: number;
	/** Primeiro e último lançamento, "dd/mm/aaaa". */
	de: string | null;
	ate: string | null;
	/** Do mês mais recente ao mais antigo. */
	meses: MesCpgf[];
}

/** Linha de cpgf_despesas_cache. A data é TEXTO "dd/mm/aaaa": ordenar por ela não é cronológico. */
export interface LinhaCpgf {
	nome_fornecedor: string | null;
	cnpj_fornecedor?: string | null;
	data_transacao: string | null;
	valor_transacao: number | string | null;
}

const SIGILOSO = "SIGILOSO";

function centavos(v: LinhaCpgf["valor_transacao"]): number {
	return Math.round((Number(v) || 0) * 100);
}

/** "31/10/2015" → "2015-10-31"; data inválida → null. */
function dataIso(data: string | null): string | null {
	const p = String(data ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	return p ? `${p[3]}-${p[2]}-${p[1]}` : null;
}

function dataBr(iso: string | undefined): string | null {
	return iso ? iso.split("-").reverse().join("/") : null;
}

/** Totais e meses de TODOS os lançamentos. Soma em centavos: são dezenas de milhares de parcelas. */
export function resumirCpgf(linhas: LinhaCpgf[]): ResumoCpgf {
	const meses = new Map<string, { lancamentos: number; total: number }>();
	const datas: string[] = [];
	let total = 0;
	let sigiloso = 0;
	let countSigiloso = 0;
	for (const l of linhas) {
		const valor = centavos(l.valor_transacao);
		total += valor;
		if (l.nome_fornecedor === SIGILOSO) {
			sigiloso += valor;
			countSigiloso++;
		}
		const iso = dataIso(l.data_transacao);
		if (!iso) continue;
		datas.push(iso);
		const mes = meses.get(iso.slice(0, 7)) ?? { lancamentos: 0, total: 0 };
		mes.lancamentos++;
		mes.total += valor;
		meses.set(iso.slice(0, 7), mes);
	}
	datas.sort();
	return {
		totalValor: total / 100,
		totalSigiloso: sigiloso / 100,
		countTotal: linhas.length,
		countSigiloso,
		de: dataBr(datas[0]),
		ate: dataBr(datas.at(-1)),
		meses: [...meses]
			.map(([mes, m]) => ({ mes, lancamentos: m.lancamentos, total: m.total / 100 }))
			.sort((a, b) => b.mes.localeCompare(a.mes)),
	};
}

export function paraLancamento(l: LinhaCpgf): LancamentoCpgf {
	const sigiloso = l.nome_fornecedor === SIGILOSO;
	return {
		data: l.data_transacao ?? undefined,
		nomeFornecedor: sigiloso ? null : l.nome_fornecedor || "Não informado",
		cnpj: sigiloso ? null : l.cnpj_fornecedor,
		valor: centavos(l.valor_transacao) / 100,
	};
}

/** "2015-10" → "%/10/2015" (filtro da data em texto); qualquer outra coisa → null. */
export function filtroDoMes(mes: string): string | null {
	const p = mes.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
	return p ? `%/${p[2]}/${p[1]}` : null;
}

/** Meses agrupados por ano, preservando a ordem recebida. */
export function mesesPorAno(meses: MesCpgf[] = []): [string, MesCpgf[]][] {
	const anos = new Map<string, MesCpgf[]>();
	for (const m of meses) {
		const ano = m.mes.slice(0, 4);
		anos.set(ano, [...(anos.get(ano) ?? []), m]);
	}
	return [...anos];
}

export const MESES_ABREV = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

export function rotuloMes(mes: string): string {
	return MESES_ABREV[parseInt(mes, 10) - 1] ?? mes;
}

/** Percentual de lançamentos sigilosos (0 quando não há lançamentos). */
export function percentualSigiloso(countSigiloso: number, countTotal: number): number {
	return countTotal > 0 ? Math.round((countSigiloso / countTotal) * 1000) / 10 : 0;
}

/**
 * "***.456.789-**", o formato dos portais públicos. Mostrar os 9 primeiros dígitos revelaria o CPF
 * inteiro: os 2 últimos são calculados a partir deles.
 */
export function cpfParcial(cpf?: string | null): string {
	const p = String(cpf ?? "").replace(/\D/g, "").match(/^\d{3}(\d{3})(\d{3})\d{2}$/);
	return p ? `***.${p[1]}.${p[2]}-**` : "RESTRITO";
}
