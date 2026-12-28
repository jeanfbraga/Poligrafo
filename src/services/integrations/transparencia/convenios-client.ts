/**
 * Convênios federais recebidos por uma entidade (Portal da Transparência, /convenios).
 *
 * Conferido ao vivo em 28/12/2026: não há filtro por CNPJ (`cnpj=` responde 400) e `convenente`
 * só aceita a razão social completa e exata. Por isso a busca usa a razão social da Receita e só
 * vale a linha com a mesma raiz de CNPJ: há entidades diferentes com o mesmo nome (SENAI, por exemplo).
 */
import { soDigitos } from "@/lib/documento";
import { buscarJson } from "@/lib/fonte-http";
import { transparenciaLimiter } from "@/services/core/rate-limiter";
import { buscarDadosCnpj } from "@/services/integrations/receita/cnpj";

export interface ConvenioFederal {
	numero: string;
	objeto: string;
	orgao: string;
	valor: number;
	valorLiberado: number;
	situacao: string;
	/** AAAA-MM-DD */
	inicio: string | null;
	fim: string | null;
}

interface OpcoesConvenio {
	apiKey?: string;
	fetchFn?: typeof fetch;
}

const BASE = "https://api.portaldatransparencia.gov.br/api-de-dados/convenios";
const POR_PAGINA = 15;
const MAX_PAGINAS = 3;

const raiz = (cnpj: unknown) => soDigitos(cnpj).slice(0, 8);
const texto = (v: unknown, reserva: string) => String(v ?? "").trim() || reserva;

function lerConvenio(l: any): ConvenioFederal {
	return {
		numero: texto(l.dimConvenio?.codigo, "N/A"),
		objeto: texto(l.dimConvenio?.objeto, "Objeto não informado"),
		orgao: texto(l.orgao?.nome, "Órgão federal"),
		valor: Number(l.valor) || 0,
		valorLiberado: Number(l.valorLiberado) || 0,
		situacao: texto(l.situacao, "Não informada"),
		inicio: l.dataInicioVigencia || null,
		fim: l.dataFinalVigencia || null,
	};
}

async function paginaDeConvenios(razaoSocial: string, pagina: number, apiKey: string, fetchFn?: typeof fetch): Promise<any[]> {
	await transparenciaLimiter.acquire();
	const r = await buscarJson<any[]>(`${BASE}?convenente=${encodeURIComponent(razaoSocial)}&pagina=${pagina}`, {
		fonte: "cgu-convenios", headers: { "chave-api-dados": apiKey }, timeoutMs: 12_000, memoria: { ttlMs: 6 * 60 * 60 * 1000 }, fetchFn,
	});
	return r.ok && Array.isArray(r.dados) ? r.dados : [];
}

/** Até 45 convênios do CNPJ (3 páginas), matriz e filiais. */
export async function buscarConveniosEntidade(cnpj: string, { apiKey = process.env.TRANSPARENCIA_API_KEY, fetchFn }: OpcoesConvenio = {}): Promise<ConvenioFederal[]> {
	if (!apiKey || soDigitos(cnpj).length !== 14) return [];
	const empresa = await buscarDadosCnpj(cnpj, fetchFn);
	const razaoSocial = empresa.ok ? texto(empresa.dados.razao_social, "") : "";
	if (!razaoSocial) return [];

	const linhas: any[] = [];
	for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
		const lote = await paginaDeConvenios(razaoSocial, pagina, apiKey, fetchFn);
		linhas.push(...lote);
		if (lote.length < POR_PAGINA) break;
	}
	return linhas.filter((l) => raiz(l.convenente?.cnpjFormatado) === raiz(cnpj)).map(lerConvenio);
}

/** Texto da quantidade, soma e anos ("2013" ou "2013 a 2024"); `null` = nenhum convênio. No teto de páginas, diz "ou mais". */
export function resumirConvenios(convenios: ConvenioFederal[]) {
	if (convenios.length === 0) return null;
	const anos = convenios.map((c) => c.inicio?.slice(0, 4)).filter((a): a is string => !!a).sort();
	const periodo = [...new Set([anos[0], anos.at(-1)])].filter(Boolean).join(" a ");
	const ouMais = convenios.length >= POR_PAGINA * MAX_PAGINAS ? " ou mais" : "";
	const descricao = convenios.length === 1 ? "1 convênio federal" : `${convenios.length}${ouMais} convênios federais`;
	return { descricao, valorTotal: convenios.reduce((s, c) => s + c.valor, 0), periodo };
}
