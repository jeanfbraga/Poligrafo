import type { CargoPublico } from "@/lib/cargos-publicos";
import { cpfValido, documentoValido, mioloCpf } from "@/lib/documento";
import { buscarContratosPorFornecedor } from "@/services/integrations/contratos/fornecedor";
import { cargosPublicosPorCpf } from "@/services/integrations/transparencia/cargos-publicos";
import { buscarPagamentosFederais, type PagamentoFederal } from "@/services/integrations/transparencia/pagamentos";
import { transparenciaLimiter } from "@/services/core/rate-limiter";
import {
	buscarCadirregTCU,
	buscarInabilitadosTCU,
} from "@/services/integrations/tcu/client";
import { traduzirJuridiquesSancoes } from "../ai_helpers";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { fetchWithTimeout, type ItemHistoricoTse } from "../tse";
import { buscarProcessosDataJud } from "./judiciario";

export interface ResultadoInvestigacaoPolitico {
	patrimonioTotal: number;
	sancoesCgu: boolean;
	alertasPessoais: string[];
	bensDeclarados: any[];
	anoPatrimonio?: number;
	historicoPatrimonio?: ItemHistoricoTse[];
	/** Cadastro PEP da CGU: contexto (cargos que a pessoa ocupou), nunca alerta. */
	cargosPublicos?: CargoPublico[];
	patrimonioAnterior?: number;
	anoPatrimonioAnterior?: number;
	variacaoPatrimonio?: number;
	variacaoPatrimonioPercentual?: number;
}

async function verificarSancoesCache(
	cpfLimpo: string,
	pessoaId: string,
	sendEvent: any,
	alertasPessoais: string[],
): Promise<boolean> {
	try {
		const { data: sancoesData } = await supabaseAdmin
			.from("cgu_sancoes_cache")
			.select("*")
			.eq("cpf_cnpj", cpfLimpo);

		if (!sancoesData || sancoesData.length === 0) return false;

		sendEvent("STATUS", { msg: "[CACHE] Sanções CGU resgatadas do banco local." });
		sancoesData.forEach((s) => {
			alertasPessoais.push(`[ALERTA MÁXIMO] CPF consta na base ${s.tipo_sancao}. Orgao: ${s.orgao}`);
			sendEvent("NODE_NOVO", {
				id: `sancao-${s.tipo_sancao}-${cpfLimpo}`,
				type: "PROCESSO_JUDICIAL",
				_origemId: pessoaId,
				data: {
					label: `Sanção CGU: ${s.tipo_sancao}`,
					tribunal: s.tipo_sancao,
					assunto: "Sanção Administrativa",
					score_letalidade: 95,
					motivo_ia: `Registro na base ${s.tipo_sancao} da CGU. ${s.descricao || "Restrição de Direitos e impedimento de contratar com a Administração Pública."}`,
				},
			});
		});
		return true;
	} catch (_e) {
		return false;
	}
}

async function emitirSancaoNode(
	key: string,
	nome: string,
	cpfLimpo: string,
	pessoaId: string,
	data: any,
	sendEvent: any,
	alertasPessoais: string[],
) {
	try {
		const ts = await traduzirJuridiquesSancoes(data);
		const motivoIa = ts?.resumo_improbidade || `O cidadão consta na base ${nome} da CGU. Restrição de Direitos e impedimento de contratar com a Administração Pública.`;
		const score = ts?.gravidade || 95;

		if (ts?.resumo_improbidade) {
			alertasPessoais.push(`[TCU/CGU RESUMO IA] ${ts.resumo_improbidade} (Gravidade: ${ts.gravidade})`);
		}
		sendEvent("NODE_NOVO", {
			id: `sancao-${key}-${cpfLimpo}`,
			type: "PROCESSO_JUDICIAL",
			_origemId: pessoaId,
			data: {
				label: `Sanção CGU: ${nome}`,
				tribunal: nome,
				assunto: "Ato de Improbidade / Irregularidade Administrativa",
				score_letalidade: score,
				motivo_ia: motivoIa,
			},
		});
	} catch (_err) {
		alertasPessoais.push(`[ALERTA MÁXIMO] O CPF consta na base ${nome} da CGU.`);
	}
}

interface BaseDeSancao {
	key: string;
	parametro: string;
	nome: string;
}

const CEAF: BaseDeSancao = { key: "ceaf", parametro: "cpfSancionado", nome: "CEAF (Expulsões da Adm. Federal)" };
const CEIS_E_CNEP: BaseDeSancao[] = [
	{ key: "ceis", parametro: "codigoSancionado", nome: "CEIS (Empresas Inidôneas e Suspensas)" },
	{ key: "cnep", parametro: "codigoSancionado", nome: "CNEP (Empresas Punidas)" },
];

/** CEIS e CNEP saem da nossa base quando ela responde; o CEAF (só pessoa física) é sempre consultado ao vivo. */
function basesDeSancao(documento: string, naNossaBase: boolean): BaseDeSancao[] {
	return [...(naNossaBase ? [] : CEIS_E_CNEP), ...(cpfValido(documento) ? [CEAF] : [])];
}

/** O registro traz o CPF inteiro ou mascarado: se os dígitos visíveis são de outra pessoa, não vale. */
function ehDoDocumento(registro: any, documento: string): boolean {
	const noRegistro = mioloCpf(registro?.sancionado?.codigoFormatado ?? registro?.punicao?.cpfPunidoFormatado ?? registro?.pessoa?.cpfFormatado);
	return !noRegistro || noRegistro === mioloCpf(documento);
}

/** Sempre pelo documento: a busca por nome destes cadastros traz homônimos. */
async function consultarBaseDeSancao(b: BaseDeSancao, documento: string, apiKey: string): Promise<any[]> {
	await transparenciaLimiter.acquire();
	const url = `https://api.portaldatransparencia.gov.br/api-de-dados/${b.key}?${b.parametro}=${documento}&pagina=1`;
	const dados = await fetchWithTimeout(url, { headers: { "chave-api-dados": apiKey }, timeout: 5000 })
		.then((r) => (r.ok ? r.json() : []))
		.catch(() => []);
	return Array.isArray(dados) ? dados.filter((r) => ehDoDocumento(r, documento)) : [];
}

async function consultarSancoesApi(
	documento: string,
	bases: BaseDeSancao[],
	apiKey: string,
	pessoaId: string,
	sendEvent: any,
	alertasPessoais: string[],
): Promise<boolean> {
	if (!apiKey) return false;
	const respostas = await Promise.all(bases.map(async (b) => ({ b, registros: await consultarBaseDeSancao(b, documento, apiKey) })));
	const comSancao = respostas.filter((r) => r.registros.length > 0);
	for (const { b, registros } of comSancao) {
		alertasPessoais.push(`[ALERTA MÁXIMO] CPF consta na base ${b.nome}. ${registros.length} registro(s) de sanção.`);
		await emitirSancaoNode(b.key, b.nome, documento, pessoaId, registros, sendEvent, alertasPessoais);
	}
	return comSancao.length > 0;
}

async function verificarBasesTcu(
	cpfLimpo: string,
	pessoaId: string,
	sendEvent: any,
	alertasPessoais: string[],
) {
	try {
		sendEvent("STATUS", { msg: `Consultando bases do TCU (Inabilitados e Contas Irregulares)...` });
		const [inabilitados, cadirreg] = await Promise.all([
			buscarInabilitadosTCU(cpfLimpo),
			buscarCadirregTCU(cpfLimpo),
		]);

		if (inabilitados.length > 0) {
			alertasPessoais.push(`[TCU] Alerta Crítico: Pessoa INABILITADA para cargo público`);
			inabilitados.forEach((inab, idx) => {
				sendEvent("NODE_NOVO", {
					id: `tcu-inab-${cpfLimpo}-${idx}-${Date.now()}`,
					type: "PROCESSO_JUDICIAL" as const,
					_origemId: pessoaId,
					data: {
						label: `Inabilitado TCU`,
						tribunal: `Tribunal de Contas da União`,
						assunto: `Inabilitação para Cargo Público`,
						score_letalidade: 98,
						motivo_ia: `Pessoa inabilitada pelo TCU. Motivo: ${inab.motivo}. Deliberação: ${inab.deliberacao}. Período: ${inab.dataInicio} a ${inab.dataFim}.`,
					},
				});
			});
		}

		if (cadirreg.length > 0) {
			alertasPessoais.push(`[TCU] Alerta: Pessoa possui contas IRREGULARES no CADIRREG`);
			cadirreg.forEach((cad, idx) => {
				sendEvent("NODE_NOVO", {
					id: `tcu-cadirreg-${cpfLimpo}-${idx}-${Date.now()}`,
					type: "PROCESSO_JUDICIAL" as const,
					_origemId: pessoaId,
					data: {
						label: `CADIRREG TCU`,
						tribunal: `Tribunal de Contas da União`,
						assunto: `Contas Irregulares`,
						score_letalidade: 90,
						motivo_ia: `Registro no CADIRREG (Cadastro de Responsáveis com Contas Irregulares). Processo: ${cad.processo}. Situação: ${cad.situacao}.`,
					},
				});
			});
		}
	} catch (err: any) {
		console.error("[TCU] Erro ao buscar dados do TCU:", err.message);
	}
}

export async function investigarPolitico(
	cpfLimpo: string,
	nome: string,
	uf: string,
	pessoaId: string,
	sendEvent: any,
): Promise<ResultadoInvestigacaoPolitico> {
	// Patrimônio não sai daqui: resolverPatrimonioTSE preenche depois, pela nossa base de bens
	// (ou pelo TSE ao vivo, só se a base não tiver). A busca por nome que havia aqui ia sempre
	// ao DivulgaCand (recusas 403) e podia trazer bens de homônimo.
	const patrimonioTotal = 0;
	let sancoesCgu = false;
	let cargosPublicos: CargoPublico[] = [];
	const alertasPessoais: string[] = [];
	const bensDeclarados: any[] = [];

	if (!documentoValido(cpfLimpo)) {
		return { patrimonioTotal, sancoesCgu, alertasPessoais, bensDeclarados };
	}

	const apiKey = process.env.TRANSPARENCIA_API_KEY || "";

	try {
		// 2. Sanções CGU (Cache ou API)
		const cacheHit = await verificarSancoesCache(cpfLimpo, pessoaId, sendEvent, alertasPessoais);
		const [naApi, cargos] = await Promise.all([
			consultarSancoesApi(cpfLimpo, basesDeSancao(cpfLimpo, cacheHit), apiKey, pessoaId, sendEvent, alertasPessoais),
			cargosPublicosPorCpf(cpfLimpo),
		]);
		sancoesCgu = cacheHit || naApi;
		cargosPublicos = cargos;

		// 3. DataJud
		sendEvent("STATUS", { msg: `Verificando processos de Improbidade (Classe 129) no DataJud/CNJ...` });
		await buscarProcessosDataJud(cpfLimpo, uf, pessoaId, sendEvent, alertasPessoais).catch(() => {
			sendEvent("STATUS", { msg: `[AVISO] Busca no DataJud temporariamente indisponível. A investigação continuará.` });
		});

		// 4. TCU
		await verificarBasesTcu(cpfLimpo, pessoaId, sendEvent, alertasPessoais);
	} catch (e) {
		console.error("[ETL] Erro Investigar Politico:", e);
	}

	return { patrimonioTotal, sancoesCgu, alertasPessoais, bensDeclarados, cargosPublicos };
}

/**
 * Pagamento federal → nó de contexto (sem nota fixa: antes era 70 "Repasse Federal Direto"
 * para qualquer pagamento). O id `cgu-pagamento-` faz o motor de cruzamentos ler o fato.
 */
function emitirItemReceitaFederal(p: PagamentoFederal, docLimpo: string, i: number, pessoaId: string, sendEvent: any) {
	sendEvent("NODE_NOVO", {
		id: `cgu-pagamento-${docLimpo}-${i}`,
		type: "DESPESA",
		_origemId: pessoaId,
		data: {
			label: p.orgao || "Governo federal",
			valor: p.valor,
			tipo: [p.funcao, p.programa].filter(Boolean).join(" — ") || "Pagamento federal",
			dataDocumento: p.data ?? "",
			documento: docLimpo,
			numeroDocumento: p.documento || null,
			orgao: p.orgao || null,
			descricao: p.observacao || null,
			autorEmenda: p.autorEmenda || null,
			urlDocumento: "https://portaldatransparencia.gov.br/despesas/favorecido",
			fonte: "Portal da Transparência — pagamentos do governo federal",
			motivo_ia: `Pagamento do governo federal (${p.orgao || "órgão não informado"})${p.autorEmenda ? `, emenda de ${p.autorEmenda}` : ""}. Contexto, não é gasto do mandato.`,
		},
	});
}

/** Contratos federais em que o documento é o fornecedor (CGU; o compras.dados legado não existe mais). */
async function consultarComprasContratos(docLimpo: string, pessoaId: string, sendEvent: any) {
	try {
		const contratos = await buscarContratosPorFornecedor(docLimpo, { paginasCgu: 1, paginasPncp: 0 });
		contratos.slice(0, 5).forEach((c) => {
			sendEvent("NODE_NOVO", {
				id: `contrato-${c.id}`,
				type: "CONTRATO",
				_origemId: pessoaId,
				data: {
					label: c.orgaoEntidade.razaoSocial || "Contrato Federal",
					objeto: c.objetoContrato || "Não Informado",
					valor: c.valorGlobal,
					dataDocumento: c.dataAssinatura || "",
					url: c.url,
				},
			});
		});
	} catch (_e) {}
}

export async function buscarReceitasFederais(
	docLimpo: string,
	pessoaId: string,
	sendEvent: any,
) {
	const ano = new Date().getFullYear();
	try {
		const pagamentos = await buscarPagamentosFederais(docLimpo, [ano, ano - 1]);
		if (pagamentos.length > 0) {
			sendEvent("STATUS", { msg: `[CGU] ${pagamentos.length} pagamento(s) do governo federal ao documento ${docLimpo.length === 14 ? docLimpo : "do político"} em ${ano - 1}–${ano}.` });
		}
		pagamentos.slice(0, 5).forEach((p, i) => emitirItemReceitaFederal(p, docLimpo, i, pessoaId, sendEvent));
	} catch (e) {
		console.error("Erro CGU:", e);
	}

	if (docLimpo.length === 14) {
		await consultarComprasContratos(docLimpo, pessoaId, sendEvent);
	}
}

async function carregarExtratoPortador(cpfLimpo: string, mesInicio: string, mesFim: string, apiKey: string): Promise<any[]> {
	if (cpfLimpo.length !== 11) return [];

	const urlComData = `https://api.portaldatransparencia.gov.br/api-de-dados/cartoes?cpfPortador=${cpfLimpo}&mesExtratoInicio=${mesInicio}&mesExtratoFim=${mesFim}&pagina=1`;
	let res = await fetchWithTimeout(urlComData, { headers: { "chave-api-dados": apiKey }, timeout: 8000 });
	let data: any[] = res.ok ? await res.json() : [];

	if (!data || data.length === 0) {
		const urlSimples = `https://api.portaldatransparencia.gov.br/api-de-dados/cartoes?cpfPortador=${cpfLimpo}&pagina=1`;
		res = await fetchWithTimeout(urlSimples, { headers: { "chave-api-dados": apiKey }, timeout: 6000 });
		if (res.ok) data = await res.json();
	}
	return Array.isArray(data) ? data : [];
}

async function carregarExtratoPresidencia(cpfLimpo: string, mesInicio: string, mesFim: string, apiKey: string, sendEvent: any): Promise<any[]> {
	sendEvent("STATUS", { msg: "Analisando faturas de Cartão de Pagamento do Governo Federal (CPGF)..." });

	try {
		const { data: cpgfCache } = await supabaseAdmin
			.from("cpgf_despesas_cache")
			.select("*")
			.eq("id_presidente", cpfLimpo);

		if (cpgfCache && cpgfCache.length > 0) {
			sendEvent("STATUS", { msg: `[CACHE] Extratos do Cartão Corporativo Presidencial resgatados da base local.` });
			return cpgfCache.map((d) => ({
				estabelecimento: { cnpjFormatado: d.cnpj_fornecedor, nomeRecebedor: d.nome_fornecedor },
				valorTransacao: Number(d.valor_transacao),
				tipoCartao: { descricao: d.tipo_cartao },
				dataTransacao: d.data_transacao,
				unidadeGestora: { orgaoVinculado: { nomeOrgao: "Presidência da República" } },
				portador: { nome: "SIGILOSO" },
			}));
		}
	} catch (_e) {}

	const urlPresidencia = `https://api.portaldatransparencia.gov.br/api-de-dados/cartoes?codigoOrgao=20000&dataTransacaoInicio=${mesInicio}&dataTransacaoFim=${mesFim}&pagina=1`;
	const resPresidencia = await fetchWithTimeout(urlPresidencia, { headers: { "chave-api-dados": apiKey }, timeout: 8000 });
	if (resPresidencia.ok) {
		const data = await resPresidencia.json();
		if (Array.isArray(data) && data.length > 0) {
			sendEvent("STATUS", { msg: `[CPGF] Consultando as faturas governamentais do Órgão Presidência da República...` });
			return data;
		}
	}
	return [];
}

function extrairMotivoCartao(
	isSigiloso: boolean,
	tipoCartao: string,
	nomeEstabelecimento: string,
	cnpjEstabelecimento: string,
	nomeOrgao: string,
	nomePortador: string,
	dataTransacao: string,
) {
	if (isSigiloso) return "Risco Alto: Transação protegida por sigilo de Estado.";
	return `Gasto via Cartão Corporativo (${tipoCartao}) no estabelecimento: ${nomeEstabelecimento} (CNPJ: ${cnpjEstabelecimento}). Órgão: ${nomeOrgao}. Portador: ${nomePortador}. Data: ${dataTransacao}.`;
}

function obterDadosLancamentoCartao(item: any) {
	const isSigiloso = item.estabelecimento?.cnpjFormatado === "SIGILOSO";
	const tipoCartao = item.tipoCartao?.descricao || "CPGF";
	const nomeEstabelecimento = item.estabelecimento?.nomeRecebedor || "Fornecedor Desconhecido";
	const cnpjEstabelecimento = item.estabelecimento?.cnpjFormatado || "SIGILOSO";
	const nomeOrgao = item.unidadeGestora?.orgaoVinculado?.nomeOrgao || "Órgão Federal";
	const nomePortador = item.portador?.nome || "Não Ident.";
	const motivoIa = extrairMotivoCartao(
		isSigiloso,
		tipoCartao,
		nomeEstabelecimento,
		cnpjEstabelecimento,
		nomeOrgao,
		nomePortador,
		item.dataTransacao,
	);

	return {
		label: isSigiloso ? `GASTO SIGILOSO (${tipoCartao})` : nomeEstabelecimento,
		valor: item.valorTransacao,
		tipo: `Cartão Corporativo - ${tipoCartao}`,
		documento: cnpjEstabelecimento,
		estabelecimento: isSigiloso ? "SIGILOSO" : nomeEstabelecimento,
		tipoCartao,
		dataDocumento: item.dataTransacao,
		orgao: nomeOrgao,
		portador: item.portador?.nome || "Portador Não Identificado",
		motivo_ia: motivoIa,
		score_letalidade: isSigiloso ? 85 : 55,
	};
}

function emitirLancamentoCartao(item: any, cpfLimpo: string, idx: number, pessoaId: string, sendEvent: any) {
	sendEvent("NODE_NOVO", {
		id: `cpgf-${cpfLimpo}-${idx}-${Date.now()}`,
		type: "DESPESA",
		_origemId: pessoaId,
		data: obterDadosLancamentoCartao(item),
	});
}

export async function buscarCartaoCorporativo(
	cpfLimpo: string,
	pessoaId: string,
	sendEvent: any,
	casaPolitico?: string,
) {
	if (!cpfValido(cpfLimpo)) return;
	const apiKey = process.env.TRANSPARENCIA_API_KEY || "";
	if (!apiKey) return;

	try {
		const anoAtual = new Date().getFullYear();
		const mesInicio = `01/01/${anoAtual - 2}`;
		const mesFim = `31/12/${anoAtual}`;
		await transparenciaLimiter.acquire();

		let data = await carregarExtratoPortador(cpfLimpo, mesInicio, mesFim, apiKey);

		if (casaPolitico === "PRESIDENCIA_DA_REPUBLICA" && data.length === 0) {
			data = await carregarExtratoPresidencia(cpfLimpo, mesInicio, mesFim, apiKey, sendEvent);
		}

		if (data.length > 0) {
			sendEvent("STATUS", { msg: `[CPGF] Detectados gastos com Cartão Corporativo. Rastreando...` });
			data.slice(0, 10).forEach((item: any, idx: number) => {
				emitirLancamentoCartao(item, cpfLimpo, idx, pessoaId, sendEvent);
			});
		}
	} catch (e) {
		console.error("[OSINT CPGF Error]", e);
	}
}

export async function buscarViagensFAB(
	cpfLimpo: string,
	pessoaId: string,
	sendEvent: any,
	_casaPolitico?: string,
) {
	if (!cpfValido(cpfLimpo)) return;
	const apiKey = process.env.TRANSPARENCIA_API_KEY || "";
	if (!apiKey) return;
	try {
		const url = `https://api.portaldatransparencia.gov.br/api-de-dados/viagens?cpfViajante=${cpfLimpo}&pagina=1`;
		let data: any[] = [];

		if (cpfLimpo.length === 11) {
			const res = await fetchWithTimeout(url, {
				headers: { "chave-api-dados": apiKey },
				timeout: 6000,
			});
			if (res.ok) {
				data = await res.json();
			}
		}

		if (Array.isArray(data) && data.length > 0) {
			sendEvent("STATUS", {
				msg: `[VIAGENS] Rastreando diárias governamentais e voos da Força Aérea Brasileira (FAB).`,
			});

			data.slice(0, 5).forEach((item: any, idx: number) => {
				sendEvent("NODE_NOVO", {
					id: `viagem-${cpfLimpo}-${idx}-${Date.now()}`,
					type: "DESPESA",
					_origemId: pessoaId,
					data: {
						label: `Viagem Oficial: ${item.destinos?.[0]?.localidadeDestino || "N/I"}`,
						valor: item.valorTotalViagem,
						tipo: item.tipoViagem?.descricao || "Viagem a Serviço",
						documento: cpfLimpo,
						dataDocumento: `${item.dataInicio} a ${item.dataFim}`,
						motivo_ia: item.motivo || "Motivo de viagem financiada pelo Estado",
						score_letalidade: item.valorTotalViagem > 25000 ? 75 : 45,
					},
				});
			});
		}
	} catch (e) {
		console.error("[OSINT Viagens Error]", e);
	}
}
