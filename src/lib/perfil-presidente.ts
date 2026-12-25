/* Leitura do cartão corporativo (cpgf_despesas_cache, Banco Principal). SÓ NO SERVIDOR. */
import { type LancamentoCpgf, type LinhaCpgf, paraLancamento, type ResumoCpgf, resumirCpgf } from "@/lib/cpgf";
import { buscarTodasAsPaginas, LINHAS_POR_PAGINA } from "@/lib/perfil-deputado/consultas";
import { supabaseAdmin } from "@/lib/supabase-admin";

const TABELA = "cpgf_despesas_cache";
/** Dilma tem 30 páginas: em série demoraria, todas juntas pesariam no banco. */
const PAGINAS_POR_VEZ = 6;

async function contar(idPresidente: string): Promise<number> {
	const { count, error } = await supabaseAdmin.from(TABELA).select("id", { count: "exact", head: true }).eq("id_presidente", idPresidente);
	if (error || count === null) throw new Error(error?.message ?? "contagem ausente");
	return count;
}

async function lerPagina(idPresidente: string, pagina: number): Promise<LinhaCpgf[]> {
	const de = pagina * LINHAS_POR_PAGINA;
	const { data, error } = await supabaseAdmin.from(TABELA)
		.select("nome_fornecedor, data_transacao, valor_transacao")
		.eq("id_presidente", idPresidente)
		.order("id", { ascending: true })
		.range(de, de + LINHAS_POR_PAGINA - 1);
	if (error) throw new Error(error.message);
	return (data ?? []) as LinhaCpgf[];
}

/**
 * Resumo de todos os lançamentos. `null` quando não deu para ler tudo: total parcial ou zero
 * pareceria gasto real.
 */
export async function buscarResumoCpgf(idPresidente: string): Promise<ResumoCpgf | null> {
	try {
		const total = await contar(idPresidente);
		const paginas = Array.from({ length: Math.ceil(total / LINHAS_POR_PAGINA) }, (_, i) => i);
		const linhas: LinhaCpgf[] = [];
		for (let i = 0; i < paginas.length; i += PAGINAS_POR_VEZ) {
			const lote = await Promise.all(paginas.slice(i, i + PAGINAS_POR_VEZ).map((p) => lerPagina(idPresidente, p)));
			linhas.push(...lote.flat());
		}
		if (linhas.length !== total) throw new Error(`lidas ${linhas.length} de ${total} linhas`);
		return resumirCpgf(linhas);
	} catch (e) {
		console.warn(`[Perfil] Cartão corporativo de ${idPresidente} indisponível:`, (e as Error).message);
		return null;
	}
}

/** Lançamentos de um mês, do mais recente ao mais antigo. `filtro`: ver filtroDoMes. `null` em erro. */
export async function buscarLancamentosDoMes(idPresidente: string, filtro: string): Promise<LancamentoCpgf[] | null> {
	const { data, error } = await buscarTodasAsPaginas((de, ate) =>
		supabaseAdmin.from(TABELA)
			.select("nome_fornecedor, cnpj_fornecedor, data_transacao, valor_transacao")
			.eq("id_presidente", idPresidente)
			.like("data_transacao", filtro)
			// Dentro do mesmo mês, a ordem do texto "dd/mm/aaaa" é a dos dias.
			.order("data_transacao", { ascending: false })
			.order("id", { ascending: true })
			.range(de, ate),
	);
	if (error) {
		console.warn(`[Perfil] Lançamentos de ${idPresidente} (${filtro}) indisponíveis:`, error.message);
		return null;
	}
	return data.map(paraLancamento);
}
