/**
 * Cargos públicos de uma pessoa no cadastro de Pessoas Expostas Politicamente (PEP) da CGU.
 *
 * Endpoint /peps, conferido ao vivo em 28/12/2026: aceita `cpf` (só dígitos) ou `nome` (busca por
 * trecho) e devolve uma linha por cargo, com o CPF mascarado (`***.456.789-**`). Os campos são
 * descricao_funcao, nome_orgao, dt_inicio_exercicio e dt_fim_exercicio.
 *
 * Ser PEP é ter ou ter tido cargo público: contexto, nunca irregularidade. E a busca por nome
 * traz homônimos, então só vale a linha com o nome completo igual E os 6 dígitos do meio do CPF.
 */
import type { CargoPublico } from "@/lib/cargos-publicos";
import { cpfValido, mioloCpf, soDigitos } from "@/lib/documento";
import { buscarJson } from "@/lib/fonte-http";
import { tituloCaso } from "@/lib/texto";
import { transparenciaLimiter } from "@/services/core/rate-limiter";
import { normalizarNome, type SocioQsa } from "@/services/core/socio-confirmacao";

const BASE = "https://api.portaldatransparencia.gov.br/api-de-dados/peps";

interface LinhaPep {
	cpf?: string;
	nome?: string;
	descricao_funcao?: string;
	nome_orgao?: string;
	dt_inicio_exercicio?: string;
	dt_fim_exercicio?: string;
}

interface OpcoesPep {
	apiKey?: string;
	fetchFn?: typeof fetch;
}

const texto = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const data = (v: unknown) => texto(v).match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;

/** "BELO HORIZONTE-MG" → "Belo Horizonte-MG" (a UF continua em maiúsculas). */
function nomeDoOrgao(v: unknown): string {
	const [, nome, uf] = texto(v).match(/^(.*?)(-[A-Z]{2})?$/) ?? [];
	return `${tituloCaso(nome)}${uf ?? ""}`;
}

function lerCargo(l: LinhaPep): CargoPublico {
	return { funcao: tituloCaso(texto(l.descricao_funcao)), orgao: nomeDoOrgao(l.nome_orgao), inicio: data(l.dt_inicio_exercicio), fim: data(l.dt_fim_exercicio) };
}

/** Do mais recente para o mais antigo, sem linha vazia nem repetida. */
function organizar(linhas: LinhaPep[]): CargoPublico[] {
	const cargos = linhas.map(lerCargo).filter((c) => c.funcao);
	const unicos = new Map(cargos.map((c) => [JSON.stringify(c), c]));
	return [...unicos.values()].sort((a, b) => String(b.inicio ?? "").localeCompare(String(a.inicio ?? "")));
}

async function consultar(parametro: string, { apiKey = process.env.TRANSPARENCIA_API_KEY, fetchFn }: OpcoesPep): Promise<LinhaPep[]> {
	if (!apiKey) return [];
	await transparenciaLimiter.acquire();
	const r = await buscarJson<LinhaPep[]>(`${BASE}?${parametro}&pagina=1`, {
		fonte: "cgu-peps", headers: { "chave-api-dados": apiKey }, timeoutMs: 6_000, memoria: { ttlMs: 6 * 60 * 60 * 1000 }, fetchFn,
	});
	return r.ok && Array.isArray(r.dados) ? r.dados : [];
}

/** Cargos do dono de um CPF inteiro e válido. */
export async function cargosPublicosPorCpf(cpf: string, opcoes: OpcoesPep = {}): Promise<CargoPublico[]> {
	if (!cpfValido(cpf)) return [];
	const miolo = mioloCpf(cpf);
	const linhas = await consultar(`cpf=${soDigitos(cpf)}`, opcoes);
	return organizar(linhas.filter((l) => mioloCpf(l.cpf) === miolo));
}

/** Cargos de um sócio do QSA (CPF mascarado). Sem CPF para conferir, não há resposta: seria acusar pelo nome. */
export async function cargosPublicosDoSocio(nome: string | undefined, cpfMascarado: string | undefined, opcoes: OpcoesPep = {}): Promise<CargoPublico[]> {
	const miolo = mioloCpf(cpfMascarado);
	const alvo = normalizarNome(nome);
	if (!miolo || !alvo.includes(" ")) return [];
	const linhas = await consultar(`nome=${encodeURIComponent(alvo)}`, opcoes);
	return organizar(linhas.filter((l) => mioloCpf(l.cpf) === miolo && normalizarNome(l.nome) === alvo));
}

/** Empresa com dezenas de sócios: um teto, para não esgotar a cota da CGU. */
const MAX_SOCIOS = 15;
const administra = (s: SocioQsa) => /administrador|diretor|presidente/i.test(s.qualificacao_socio ?? "");

/** Cargos de cada sócio pessoa física do QSA, administradores primeiro (até 15). Quem não tem cargo fica fora do mapa. */
export async function cargosDosSocios(qsa: SocioQsa[], opcoes: OpcoesPep = {}): Promise<Map<SocioQsa, CargoPublico[]>> {
	const pessoas = qsa.filter((s) => mioloCpf(s.cnpj_cpf_do_socio));
	const conferir = [...pessoas.filter(administra), ...pessoas.filter((s) => !administra(s))].slice(0, MAX_SOCIOS);
	const respostas = await Promise.all(conferir.map(async (s) => [s, await cargosPublicosDoSocio(s.nome_socio, s.cnpj_cpf_do_socio, opcoes)] as const));
	return new Map(respostas.filter(([, cargos]) => cargos.length > 0));
}
