/**
 * Deputados estaduais em exercício pelas bases das próprias assembleias no Banco de
 * Perfil: `alerj_deputados` (DOCIGP) e `alesp_deputados` (dados abertos da ALESP).
 *
 * A busca de candidatos de SP e RJ só consultava o DivulgaCand ao vivo, que recusa a
 * Vercel (403), e a base tse_eleitos não tem quem o TSE marca "NÃO ELEITO" (Rodrigo
 * Bacellar, presidente da ALERJ, em 12/10/2026): em produção "Nenhum político
 * encontrado". A lista da assembleia diz quem recebe verba de gabinete hoje.
 */
import { CARGO_TSE, mandatosVigentes } from "@/lib/janela-mandato";
import { escolherPorNome, nomesBatem } from "@/lib/nome-parlamentar";
import { supabasePerfilAdmin } from "@/lib/supabase-perfil";

export type CasaEstadual = "ALERJ" | "ALESP";

export interface CandidatoAssembleia<C extends CasaEstadual = CasaEstadual> {
	ref: string;
	id: string;
	nome: string;
	cargo: string;
	uf: string;
	casa: C;
	/** false = sem verba de gabinete nos últimos meses da base (ex.: mandato cassado). */
	emExercicio?: boolean;
}

interface LinhaDeputado {
	deputado: string;
	ultimo_ano: number;
	/** Último mês com despesa (visão atualizada em 12/10/2026); ausente nas bases antigas. */
	ultimo_mes?: string | null;
}

/** Sem verba há mais que isto (contando do último mês bem coberto da base) = fora do exercício. */
const MESES_SEM_VERBA = 3;

function mesesEntre(de: string, ate: string): number {
	const [a, b] = [new Date(de), new Date(ate)];
	return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
}

/** Exercício pelo último mês com verba; sem a coluna (base antiga), vale como antes. */
function emExercicio(d: LinhaDeputado, maisRecente: string | null): boolean {
	if (!d.ultimo_mes || !maisRecente) return true;
	return mesesEntre(d.ultimo_mes, maisRecente) <= MESES_SEM_VERBA;
}

function mesAno(data: string): string {
	const d = new Date(data);
	return `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
}

/** `parada`: a base não recebe mais carga (a ALERJ proíbe robôs), então ela não prova que alguém saiu do mandato. */
const CASAS: Record<CasaEstadual, { visao: string; uf: string; parada?: boolean }> = {
	ALERJ: { visao: "alerj_deputados", uf: "RJ", parada: true },
	ALESP: { visao: "alesp_deputados", uf: "SP" },
};

type ClienteSupabase = Pick<typeof supabasePerfilAdmin, "from">;

/** "Rodrigo Da Silva Bacellar (Rodrigo Bacellar)" → ["…civil…", "…urna…"]. */
function formas(nome: string): string[] {
	const apelido = nome.match(/\(([^)]+)\)/)?.[1];
	return [nome.replace(/\s*\([^)]*\)\s*/g, " ").trim(), apelido].filter((x): x is string => Boolean(x));
}

function bateComBusca(nomeCasa: string, busca: string): boolean {
	return formas(nomeCasa).some((f) => nomesBatem(f, busca));
}

/**
 * Candidato no formato de ref que o pipe já entende (sem documento: a assembleia não publica CPF).
 * Fora do exercício, o cargo diz desde quando não há verba (a busca põe atrás de quem está no mandato).
 */
export function candidatoDaAssembleia<C extends CasaEstadual>(casa: C, deputado: string, semVerbaDesde?: string): CandidatoAssembleia<C> {
	const [civil] = formas(deputado);
	const nome = civil.toUpperCase();
	const uf = CASAS[casa].uf;
	const base = { ref: `${casa}:DEPUTADO_ESTADUAL:${encodeURIComponent(nome)}:`, id: nome, nome: deputado.toUpperCase(), uf, casa };
	if (!semVerbaDesde) return { ...base, cargo: `Deputado Estadual (${uf})` };
	const titulo = CASAS[casa].parada ? `Deputado Estadual (${uf})` : `Ex-deputado estadual (${uf})`;
	return { ...base, cargo: `${titulo} — sem verba de gabinete desde ${mesAno(semVerbaDesde)}`, emExercicio: false };
}

/**
 * Último mês que a maioria dos deputados alcança. O mês mais novo costuma estar pela metade: em
 * 28/12/2026 um só deputado do RJ tinha gasto em 09/2026, e isso marcava outros três como fora do mandato.
 */
export function ultimoMesCoberto(linhas: { ultimo_mes?: string | null }[]): string | null {
	const meses = linhas.flatMap((d) => (d.ultimo_mes ? [d.ultimo_mes] : [])).sort().reverse();
	return meses[Math.ceil(meses.length / 2) - 1] ?? null;
}

/** Verba no ano passado ou neste, e dentro do mandato vigente (a lista antiga não vale para a legislatura nova). */
function doMandatoAtual(d: LinhaDeputado, agora: Date): boolean {
	if (d.ultimo_ano < agora.getFullYear() - 1) return false;
	const inicio = mandatosVigentes(CARGO_TSE.DEPUTADO_ESTADUAL, agora)[0]?.inicio;
	return !d.ultimo_mes || !inicio || d.ultimo_mes >= inicio;
}

/** Deputados do mandato atual com verba no ano passado ou neste e com o nome buscado. Base fora do ar: []. */
export async function deputadosDaAssembleiaNaBase<C extends CasaEstadual>(
	casa: C,
	busca: string,
	agora = new Date(),
	cliente: ClienteSupabase = supabasePerfilAdmin,
): Promise<CandidatoAssembleia<C>[]> {
	const { data, error } = await cliente.from(CASAS[casa].visao).select("deputado,ultimo_ano,ultimo_mes");
	if (error) {
		console.warn(`[${casa}] Lista de deputados indisponível (${error.message}); seguindo sem ela.`);
		return [];
	}
	const linhas = (data ?? []) as LinhaDeputado[];
	const recentes = linhas.filter((d) => doMandatoAtual(d, agora));
	const maisRecente = ultimoMesCoberto(recentes);
	const batem = recentes.filter((d) => bateComBusca(d.deputado, busca));
	// Com um nome exato entre vários parecidos, fica só ele (mesma regra das despesas).
	const exato = escolherPorNome(batem, busca, (d) => d.deputado);
	return (exato ? [exato] : batem)
		.slice(0, 5)
		.map((d) => candidatoDaAssembleia(casa, d.deputado, emExercicio(d, maisRecente) ? undefined : (d.ultimo_mes ?? undefined)));
}

/**
 * Cargo para o nó PESSOA de quem veio por ref de assembleia: "… sem verba de gabinete desde MM/AAAA"
 * quando a lista da assembleia mostra que a verba parou (ex.: mandato cassado). null = em
 * exercício, nome ausente/ambíguo ou base fora do ar (vale o cargo de sempre).
 */
export async function cargoForaDoExercicio(
	casa: CasaEstadual,
	nome: string,
	agora = new Date(),
	cliente: ClienteSupabase = supabasePerfilAdmin,
): Promise<string | null> {
	const achados = await deputadosDaAssembleiaNaBase(casa, nome, agora, cliente);
	return achados.length === 1 && achados[0].emExercicio === false ? achados[0].cargo : null;
}

type Estadual = { nome: string; casa?: string; cargo?: string; emExercicio?: boolean };

/** Mesma pessoa na mesma assembleia (um vereador homônimo nunca casa com o deputado). */
function mesmaPessoa(daAssembleia: Estadual, daBase: Estadual): boolean {
	return daAssembleia.casa === daBase.casa && formas(daBase.nome).some((f) => bateComBusca(daAssembleia.nome, f));
}

/**
 * Junta os eleitos da base tse_eleitos (com CPF) com a lista da assembleia, sem repetir a
 * mesma pessoa: o da base vence porque traz o documento, mas leva a marca de fora do
 * exercício que só a assembleia sabe (renúncia, cassação). Quem só está na assembleia —
 * Rodrigo Bacellar, que o TSE passou a marcar "NÃO ELEITO" — entra como veio.
 */
export function juntarComAssembleia<T extends Estadual>(daBase: T[], daAssembleia: T[]): T[] {
	const base = daBase.map((b) => {
		const fora = daAssembleia.find((a) => a.emExercicio === false && mesmaPessoa(a, b));
		return fora ? { ...b, cargo: fora.cargo, emExercicio: false } : b;
	});
	const novos = daAssembleia.filter((a) => !daBase.some((b) => mesmaPessoa(a, b)));
	return [...base, ...novos];
}
