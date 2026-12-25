/**
 * Leitura do cartão corporativo da Presidência no Portal da Transparência. Ou devolve o período
 * INTEIRO, ou lança: página que falha não pode virar "fim dos dados".
 */
const URL_CARTOES = 'https://api.portaldatransparencia.gov.br/api-de-dados/cartoes';
const ORGAO_PRESIDENCIA = '20101';
/** Dilma tem 1.997 páginas. Chegar aqui é paginação sem fim, não volume. */
const MAX_PAGINAS = 5000;
const TENTATIVAS = 6;
const PAUSA_ENTRE_PAGINAS = 350;
const ESPERA_DO_LIMITE = 30_000;
const TEMPO_LIMITE = 60_000;

export interface Periodo {
	inicio: string;
	fim: string;
}

export interface LancamentoDoCartao {
	id_presidente: string;
	nome_fornecedor: string;
	cnpj_fornecedor: string;
	/** "dd/mm/aaaa", como na base. */
	data_transacao: string;
	valor_transacao: number;
	tipo_cartao: string;
}

export interface AcessoAoPortal {
	chave: string;
	buscar?: typeof fetch;
	esperar?: (ms: number) => Promise<unknown>;
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

function verificarSigilo(item: any): boolean {
	const est = item?.estabelecimento;
	if (!est) return true;
	if (est.id === -1) return true;
	if (est.nome === 'SEM INFORMACAO') return true;
	return est.cnpjFormatado === 'SIGILOSO' || !est.cnpjFormatado;
}

/** "1.234,56" → 1234.56. Outro formato lança: ler "286.79" como 28679 seria pior que não ler. */
export function lerValor(valor: unknown): number {
	if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
	const texto = String(valor ?? '').trim();
	if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(texto)) throw new Error(`Valor em formato inesperado no Portal: "${texto}".`);
	return Number(texto.replace(/\./g, '').replace(',', '.'));
}

export function formatarLancamento(item: any, idPresidente: string): LancamentoDoCartao {
	const data = String(item?.dataTransacao ?? '');
	if (!/^\d{2}\/\d{2}\/\d{4}$/.test(data)) throw new Error(`Data em formato inesperado no Portal: "${data}".`);
	const sigiloso = verificarSigilo(item);
	const est = item.estabelecimento;
	return {
		id_presidente: idPresidente,
		nome_fornecedor: sigiloso ? 'SIGILOSO' : (est.nome || est.razaoSocialReceita || 'Desconhecido'),
		cnpj_fornecedor: sigiloso ? 'SIGILOSO' : est.cnpjFormatado,
		data_transacao: data,
		valor_transacao: lerValor(item.valorTransacao),
		tipo_cartao: item.tipoCartao?.descricao || 'CPGF',
	};
}

type Resposta = { itens: any[] } | { motivo: string; espera?: number };

async function pedirPagina(url: string, { chave, buscar = fetch }: AcessoAoPortal): Promise<Resposta> {
	try {
		const res = await buscar(url, { headers: { 'chave-api-dados': chave }, signal: AbortSignal.timeout(TEMPO_LIMITE) });
		// O Portal responde 400 depois da última página. Se vier antes, a conferência com a base acusa.
		if (res.status === 400) return { itens: [] };
		if (res.status === 429) return { motivo: 'limite de requisições (429)', espera: ESPERA_DO_LIMITE };
		if (!res.ok) return { motivo: `status ${res.status}` };
		const itens = await res.json();
		return Array.isArray(itens) ? { itens } : { motivo: 'a resposta não é uma lista' };
	} catch (e) {
		return { motivo: e instanceof Error ? e.message : String(e) };
	}
}

async function lerPagina(url: string, pagina: number, acesso: AcessoAoPortal): Promise<any[]> {
	const { esperar = dormir } = acesso;
	for (let tentativa = 1; ; tentativa++) {
		const r = await pedirPagina(url, acesso);
		if ('itens' in r) return r.itens;
		console.log(`[CPGF] Página ${pagina}, tentativa ${tentativa}/${TENTATIVAS}: ${r.motivo}`);
		if (tentativa === TENTATIVAS) throw new Error(`Página ${pagina} falhou ${TENTATIVAS} vezes: ${r.motivo}.`);
		await esperar(r.espera ?? Math.min(tentativa * tentativa * 2000, 30_000));
	}
}

/** Todos os lançamentos do período. Lança se qualquer página faltar ou vier em outro formato. */
export async function lerCartaoDoPortal(idPresidente: string, periodo: Periodo, acesso: AcessoAoPortal): Promise<LancamentoDoCartao[]> {
	const { esperar = dormir } = acesso;
	const lidos: LancamentoDoCartao[] = [];
	for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
		const url = `${URL_CARTOES}?codigoOrgao=${ORGAO_PRESIDENCIA}&dataTransacaoInicio=${periodo.inicio}&dataTransacaoFim=${periodo.fim}&pagina=${pagina}`;
		const itens = await lerPagina(url, pagina, acesso);
		if (itens.length === 0) return lidos;
		for (const item of itens) lidos.push(formatarLancamento(item, idPresidente));
		await esperar(PAUSA_ENTRE_PAGINAS);
	}
	throw new Error(`Paginação não terminou em ${MAX_PAGINAS} páginas.`);
}
