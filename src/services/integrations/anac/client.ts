/**
 * Aeronaves do Registro Aeronáutico Brasileiro (tabela `anac_rab`, carga mensal anac-sync.ts).
 *
 * A ANAC esconde o CPF do dono: publica "442XXXXXX91", e a base guarda os 5 dígitos visíveis
 * ("44291": os 3 primeiros e os 2 últimos). Pessoa física só vale com esses dígitos E o nome
 * completo iguais. Até 28/12/2026 a busca era por pedaço do nome: o deputado Albuquerque (RR)
 * recebia aviões de cinco desconhecidos.
 */
import { cpfValido, soDigitos } from "@/lib/documento";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { nomesDeReferencia, normalizarNome } from "@/services/core/socio-confirmacao";

export interface AnacRab {
	prefixo: string;
	proprietario_documento: string;
	proprietario_nome: string;
	modelo: string;
	situacao: string;
	fabricante: string;
}

const MAX_AERONAVES = 10;
/** Muita gente divide os mesmos 5 dígitos; o nome completo decide depois. */
const MAX_MESMOS_DIGITOS = 200;

async function consultar(coluna: "proprietario_documento" | "prefixo", valor: string, limite: number): Promise<AnacRab[]> {
	try {
		// "REGULAR" antes de "CANCELADA".
		const { data, error } = await supabaseAdmin
			.from("anac_rab")
			.select("*")
			.eq(coluna, valor)
			.order("situacao", { ascending: false })
			.limit(limite);
		if (error) throw error;
		return data || [];
	} catch (e: any) {
		console.warn("[ANAC] Erro ao buscar aeronaves no Supabase:", e.message || e);
		return [];
	}
}

/** Frota registrada no CNPJ (a ANAC publica o CNPJ inteiro). */
export async function aeronavesDaEmpresa(cnpj: string): Promise<AnacRab[]> {
	const doc = soDigitos(cnpj);
	return doc.length === 14 ? consultar("proprietario_documento", doc, MAX_AERONAVES) : [];
}

/** Aeronaves no nome da pessoa: dígitos visíveis do CPF e nome completo. Sem CPF, nenhuma. */
export async function aeronavesDaPessoa(cpf: string | null, nomes: (string | null | undefined)[]): Promise<AnacRab[]> {
	if (!cpfValido(cpf)) return [];
	const d = soDigitos(cpf);
	const aceitos = nomesDeReferencia(nomes);
	const candidatas = await consultar("proprietario_documento", d.slice(0, 3) + d.slice(9), MAX_MESMOS_DIGITOS);
	return candidatas.filter((a) => aceitos.includes(normalizarNome(a.proprietario_nome))).slice(0, MAX_AERONAVES);
}

/** Matrícula citada num texto, só com hífen ("PR-ABC"): sem ele, "PRAIA" e "PRATA" viram matrícula. */
export async function aeronaveCitada(texto: string): Promise<AnacRab | null> {
	const m = texto.toUpperCase().match(/\b(P[PRSTU])-([A-Z]{3})\b/);
	return m ? ((await consultar("prefixo", m[1] + m[2], 1))[0] ?? null) : null;
}
