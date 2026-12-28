/**
 * Gateway de IA — porta única para todas as chamadas a LLM do Polígrafo.
 *
 * `gerar()` percorre os modelos em rodízio (registro.ts), pula os pausados
 * (saude.ts), respeita um prazo total, classifica cada falha (falhas.ts) e só
 * devolve resposta que passou no contrato da tarefa (`validar`). Nunca lança
 * exceção: devolve `{ ok: false, motivo }` para quem chama aplicar a regra
 * local. Ver nota 30 do Obsidian.
 */
import { prazoDaInvestigacao, sinalizarFonte } from "@/lib/fonte-http/observador";
import { Prazo } from "@/lib/prazo";
import { classificarFalha, type Falha } from "./falhas";
import { chaveDoProvedor, type ModeloIA, modelosEmRodizio, PROVEDORES, type TarefaIA } from "./registro";
import { SaudeIA, saudeIA } from "./saude";
import { chamarModelo } from "./transportes";

export type ResultadoValidacaoIA = { success: true; data?: unknown } | { success: false; error: string };

export interface PedidoIA {
	tarefa: TarefaIA;
	sistema: string;
	usuario: string;
	formato: "json" | "texto";
	/** JSON: chave raiz obrigatória. */
	chaveRaiz?: string;
	/** Contrato da tarefa (ex.: cobertura dos ids do lote). */
	validar?: (json: unknown) => ResultadoValidacaoIA;
	/** Prazo total (padrão 25 s). */
	prazo?: Prazo;
	timeoutPorModeloMs?: number;
	maxTentativas?: number;
	maxTokens?: number;
	/** Tamanho esperado da resposta (ver `tokensDeSaida` em transportes.ts). */
	tokensDeSaida?: number;
	fetchFn?: typeof fetch;
	saude?: SaudeIA;
	env?: NodeJS.ProcessEnv;
}

export interface Tentativa {
	provedor: string;
	modelo: string;
	resultado: "OK" | "INVALIDO" | "TRUNCADO" | Falha["tipo"];
	ms: number;
}

export type RespostaIA =
	| { ok: true; dados: unknown; texto: string; provedor: string; modelo: string; tentativas: Tentativa[] }
	| { ok: false; motivo: "SEM_PROVEDOR" | "PRAZO" | "ESGOTADO"; tentativas: Tentativa[] };

/**
 * IA desligada em desenvolvimento (economia de cota), salvo POLIGRAFO_AI_IN_DEV=true.
 * Antes cada chamador tinha sua regra (licitações ignorava a variável; resumo e
 * Diários nem checavam).
 */
export function iaDesligada(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.NODE_ENV === "development" && env.POLIGRAFO_AI_IN_DEV !== "true";
}

/** Remove <think>…</think> e cercas de código; devolve o texto limpo. */
export function limparTextoIA(texto: string): string {
	return texto.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "").trim();
}

/** JSON do texto (do primeiro "{" ao último "}"); null se não houver/for inválido. */
export function lerJsonIA(texto: string): unknown {
	const limpo = limparTextoIA(texto);
	const ini = limpo.indexOf("{");
	const fim = limpo.lastIndexOf("}");
	if (ini < 0 || fim <= ini) return null;
	try {
		return JSON.parse(limpo.slice(ini, fim + 1));
	} catch {
		return null;
	}
}

function aprovar(pedido: PedidoIA, texto: string): { ok: boolean; dados: unknown } {
	if (pedido.formato === "texto") {
		const limpo = limparTextoIA(texto);
		return { ok: limpo.length > 0, dados: limpo };
	}
	const json = lerJsonIA(texto) as Record<string, unknown> | null;
	if (!json || (pedido.chaveRaiz && !(pedido.chaveRaiz in json))) return { ok: false, dados: null };
	if (pedido.validar && !pedido.validar(json).success) return { ok: false, dados: null };
	return { ok: true, dados: json };
}

interface Estado {
	pedido: PedidoIA;
	prazo: Prazo;
	saude: SaudeIA;
	fetchFn: typeof fetch;
	env: NodeJS.ProcessEnv;
	tentativas: Tentativa[];
}

async function tentarModelo(m: ModeloIA, st: Estado): Promise<RespostaIA | null> {
	const provedor = PROVEDORES[m.provedor];
	const inicio = Date.now();
	const timeoutMs = st.prazo.limitar(st.pedido.timeoutPorModeloMs ?? 12_000);
	const r = await chamarModelo(
		{ provedor, modelo: m, chave: chaveDoProvedor(provedor, st.env) ?? "", baseUrl: provedor.baseUrl(st.env) ?? "", fetchFn: st.fetchFn },
		{ sistema: st.pedido.sistema, usuario: st.pedido.usuario, formato: st.pedido.formato, timeoutMs, maxTokens: st.pedido.maxTokens, tokensDeSaida: st.pedido.tokensDeSaida },
	);
	const registro = (resultado: Tentativa["resultado"]) =>
		st.tentativas.push({ provedor: m.provedor, modelo: m.id, resultado, ms: Date.now() - inicio });
	if (!r.ok) {
		const falha = classificarFalha({ ...r, limiteDaConta: provedor.limiteDaConta });
		st.saude.registrarFalha(m.provedor, m.id, falha);
		registro(falha.tipo);
		return null;
	}
	const aprovado = aprovar(st.pedido, r.texto);
	if (!aprovado.ok) {
		registro(r.truncado ? "TRUNCADO" : "INVALIDO");
		return null;
	}
	st.saude.registrarSucesso(m.provedor, m.id);
	registro("OK");
	return { ok: true, dados: aprovado.dados, texto: r.texto, provedor: m.provedor, modelo: m.id, tentativas: st.tentativas };
}

/** 25 s por chamada, nunca além do que sobra do prazo da investigação em curso. */
function prazoPadrao(): Prazo {
	return new Prazo(Math.min(25_000, prazoDaInvestigacao()?.restanteMs() ?? 25_000));
}

function criarEstado(pedido: PedidoIA): Estado {
	return {
		pedido,
		prazo: pedido.prazo ?? prazoPadrao(),
		saude: pedido.saude ?? saudeIA,
		fetchFn: pedido.fetchFn ?? ((i, o) => globalThis.fetch(i, o)),
		env: pedido.env ?? process.env,
		tentativas: [],
	};
}

async function percorrer(fila: ModeloIA[], st: Estado): Promise<RespostaIA> {
	const maxTentativas = st.pedido.maxTentativas ?? 6;
	for (const m of fila) {
		if (st.prazo.restanteMs() < 1_000) return { ok: false, motivo: "PRAZO", tentativas: st.tentativas };
		if (st.tentativas.length >= maxTentativas) break;
		if (!st.saude.disponivel(m.provedor, m.id)) continue;
		const resposta = await tentarModelo(m, st);
		if (resposta) return resposta;
	}
	return { ok: false, motivo: "ESGOTADO", tentativas: st.tentativas };
}

/** Endereço simbólico da IA para o observador (lib/investigacao/origens.ts liga a "Análise de IA"). */
export const ENDERECO_IA = "ia://gateway";

/** Conta à investigação em curso se a IA respondeu ou se todos os modelos falharam (lista de fontes da tela). */
function sinalizarIA(r: RespostaIA): void {
	if (r.ok) sinalizarFonte({ tipo: "respondeu", url: ENDERECO_IA });
	else sinalizarFonte({ tipo: "falhou", url: ENDERECO_IA, erro: r.motivo === "PRAZO" ? "PRAZO" : "FONTE_INDISPONIVEL" });
}

/**
 * Linha de log quando nenhum modelo entregou: cada tentativa e quantos modelos estavam pausados
 * pela saúde (falhas recentes). Sem isso o log da produção só dizia "FALLBACK L4", sem motivo.
 */
export function resumoDaFalhaIA(r: Extract<RespostaIA, { ok: false }>, fila: ModeloIA[], saude: Pick<SaudeIA, "disponivel">): string {
	const tentativas = r.tentativas.map((t) => `${t.provedor}/${t.modelo}=${t.resultado} (${t.ms} ms)`).join(", ") || "nenhuma";
	const pausados = fila.filter((m) => !saude.disponivel(m.provedor, m.id)).length;
	return `[IA] Nenhum modelo respondeu (${r.motivo}). Tentativas: ${tentativas}. Pausados por falhas recentes: ${pausados} de ${fila.length}.`;
}

export async function gerar(pedido: PedidoIA): Promise<RespostaIA> {
	const st = criarEstado(pedido);
	const fila = modelosEmRodizio(pedido.tarefa, st.env);
	const r: RespostaIA = fila.length === 0 ? { ok: false, motivo: "SEM_PROVEDOR", tentativas: [] } : await percorrer(fila, st);
	if (!r.ok) console.warn(resumoDaFalhaIA(r, fila, st.saude));
	sinalizarIA(r);
	return r;
}
