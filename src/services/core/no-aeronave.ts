/**
 * Nó de uma aeronave do registro da ANAC. É um bem registrado, não um contrato: não tem valor.
 * Até 28/12/2026 ia com `valor: 0` e a tela mostrava "Contrato federal · R$ 0,00 · PNCP".
 */
import type { AnacRab } from "@/services/integrations/anac/client";

export function noAeronave(id: string, origemId: string, a: AnacRab, titulo = "AERONAVE") {
	return {
		id: `${id}-${a.prefixo}`,
		type: "CONTRATO" as const,
		_origemId: origemId,
		data: {
			label: `${titulo} ${a.prefixo}`,
			objeto: `Proprietário: ${a.proprietario_nome} | Modelo: ${a.modelo} | Fabricante: ${a.fabricante} | Status: ${a.situacao}`,
			codigo: a.prefixo,
			ano: "RAB/ANAC",
			registro: "AERONAVE" as const,
			proprietario: a.proprietario_nome,
			modelo: a.modelo,
			fabricante: a.fabricante,
			situacao: a.situacao,
		},
	};
}
