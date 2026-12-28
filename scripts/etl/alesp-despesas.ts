/**
 * Regras puras do ETL de despesas de gabinete da ALESP (testadas em
 * __tests__/unit/alesp-despesas.test.ts).
 *
 * Fonte: portal de dados abertos da ALESP (dadosabertos.al.sp.gov.br, conjunto
 * "despesas-de-gabinete"), ~208 MB, atualizado todo dia. Cada <despesa>: id, ano,
 * matricula, mes, valor, cpf ou cnpj, deputado, tipo, tipoFornecedor, fornecedor.
 * O endereço antigo (www.al.sp.gov.br/repositorioDados) responde 503 desde 16/11/2026;
 * ele escrevia as etiquetas com inicial maiúscula e o CPF dentro de <CNPJ>.
 *
 * Fica só a legislatura atual (ANO_MINIMO em diante), agregado por deputado +
 * ano + mês + tipo + documento: o mesmo lançamento repetido soma valor e
 * quantidade, e a gravação por essa chave nunca duplica.
 */
import { soDigitos } from "../../src/lib/documento";
import type { TabelaPorChave } from "./diferenca-por-chave";

export const ANO_MINIMO = 2023;

export interface DespesaAlesp {
	matricula: string;
	deputado: string;
	ano: number;
	mes: number;
	tipo: string;
	fornecedor: string;
	documento: string;
	valor: number;
	quantidade: number;
}

export const TABELA_ALESP: TabelaPorChave<DespesaAlesp> = {
	tabela: "alesp_despesas",
	chave: ["matricula", "ano", "mes", "tipo", "documento"],
	conteudo: ["deputado", "fornecedor", "valor", "quantidade"],
	decimais: ["valor"],
	maxRemocao: 0.05,
};

function tag(bloco: string, nome: string): string {
	const m = bloco.match(new RegExp(`<${nome}>([^<]*)</${nome}>`, "i"));
	return (m?.[1] ?? "").trim();
}

function decodificarEntidades(s: string): string {
	return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

/** Um bloco <despesa>…</despesa> → registro, ou null se faltar o essencial ou for antigo. */
export function lerDespesa(bloco: string, anoMinimo = ANO_MINIMO): DespesaAlesp | null {
	const ano = Number(tag(bloco, "Ano"));
	const mes = Number(tag(bloco, "Mes"));
	const matricula = tag(bloco, "Matricula");
	const deputado = decodificarEntidades(tag(bloco, "Deputado"));
	if (!ano || ano < anoMinimo || !mes || !matricula || !deputado) return null;
	return {
		matricula,
		deputado,
		ano,
		mes,
		tipo: decodificarEntidades(tag(bloco, "Tipo")) || "NÃO INFORMADO",
		fornecedor: decodificarEntidades(tag(bloco, "Fornecedor")),
		documento: soDigitos(tag(bloco, "CNPJ") || tag(bloco, "CPF")),
		valor: Number(tag(bloco, "Valor")) || 0,
		quantidade: 1,
	};
}

/** Separa os blocos <despesa> de um pedaço de texto; devolve os blocos e o resto (incompleto). */
export function separarBlocos(buffer: string): { blocos: string[]; resto: string } {
	const blocos: string[] = [];
	let resto = buffer;
	let fim = resto.indexOf("</despesa>");
	while (fim !== -1) {
		blocos.push(resto.slice(0, fim + 10));
		resto = resto.slice(fim + 10);
		fim = resto.indexOf("</despesa>");
	}
	return { blocos, resto };
}

export function chave(d: DespesaAlesp): string {
	return [d.matricula, d.ano, d.mes, d.tipo, d.documento].join("|");
}

export class AgregadorAlesp {
	private readonly porChave = new Map<string, DespesaAlesp>();

	adicionar(d: DespesaAlesp | null): void {
		if (!d) return;
		const atual = this.porChave.get(chave(d));
		if (!atual) {
			this.porChave.set(chave(d), { ...d });
			return;
		}
		atual.valor = Math.round((atual.valor + d.valor) * 100) / 100;
		atual.quantidade += 1;
	}

	linhas(): DespesaAlesp[] {
		return [...this.porChave.values()];
	}
}
