import { buscarDespesasAlerjDaBase } from "@/services/integrations/alerj/despesas-base";
import { type CandidatoAssembleia, deputadosDaAssembleiaNaBase } from "@/services/integrations/assembleias/deputados-base";

/**
 * Deputados da ALERJ com o nome buscado, pela lista guardada no Banco de Perfil (inclui quem saiu
 * no mandato, marcado). O CPF vem da base de eleitos, juntada na busca (busca-candidatos.ts).
 */
export async function buscarDeputadoEstadualRJ(nomeBuscado: string): Promise<CandidatoAssembleia<"ALERJ">[]> {
	return deputadosDaAssembleiaNaBase("ALERJ", nomeBuscado).catch(() => []);
}

/** Despesas de gabinete pela nossa base. O portal da ALERJ não é consultado: o robots.txt dele proíbe robôs. */
export async function buscarDespesasDeputadoEstadualRJ(nomeDeputado: string, sendEvent?: (tipo: string, payload: any) => void) {
	const daBase = await buscarDespesasAlerjDaBase(nomeDeputado, new Date().getFullYear() - 1).catch(() => null);
	if (!daBase?.deputado) return [];
	sendEvent?.("STATUS", { msg: `[ALERJ] ${daBase.despesas.length} despesa(s) de ${daBase.deputado.deputado} pela nossa base.` });
	return daBase.despesas.slice(0, 60);
}
