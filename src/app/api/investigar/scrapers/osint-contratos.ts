import { buscarContratosPorFornecedor } from "@/services/integrations/contratos/fornecedor";
import { buscarConveniosEntidade, resumirConvenios } from "@/services/integrations/transparencia/convenios-client";

/**
 * Contratos públicos em que o CNPJ (doador) é o FORNECEDOR.
 * Antes consultava o PNCP com `cnpjOrgao` = CNPJ do doador, ou seja, contratos
 * em que o doador seria o órgão contratante — o oposto do que se queria.
 */
export async function buscarContratosPNCP(cnpj: string) {
	try {
		const contratos = await buscarContratosPorFornecedor(cnpj, { paginasCgu: 1, paginasPncp: 1 });
		return contratos.slice(0, 5).map((c) => ({
			id: c.id,
			fonte: c.fonte,
			orgao: c.orgaoEntidade.razaoSocial || "N/I",
			objeto: c.objetoContrato || "N/I",
			valor: c.valorGlobal,
			data: c.dataAssinatura || "",
			url: c.url,
		}));
	} catch {
		return [];
	}
}

/**
 * Convênios federais em que o CNPJ é o convenente (Portal da Transparência).
 * Antes usava o TransfereGov `/convenios?cnpj_convenente=`, que responde 404.
 */
export async function buscarConveniosTransferegov(cnpjLimpo: string) {
	try {
		return resumirConvenios(await buscarConveniosEntidade(cnpjLimpo));
	} catch (_e) {
		return null;
	}
}
