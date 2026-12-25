import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/api-rate-limit";
import { cacheSeCompleta } from "@/lib/cache-cdn";
import { cpfParcial, filtroDoMes } from "@/lib/cpgf";
import { buscarLancamentosDoMes, buscarResumoCpgf } from "@/lib/perfil-presidente";
import presidentesTse from "@/services/integrations/data/presidentes.json";

export const maxDuration = 60; // Next.js Vercel limit for Serverless (or 300 in pro)

const VIP_MAP: Record<string, { nome: string; id: string; mandatoInicio: string; mandatoFim: string }> = {
	lula: {
		nome: "Luiz Inácio Lula da Silva",
		id: "lula",
		mandatoInicio: "01/01/2023",
		mandatoFim: "31/12/2026",
	},
	bolsonaro: {
		nome: "Jair Messias Bolsonaro",
		id: "bolsonaro",
		mandatoInicio: "01/01/2019",
		mandatoFim: "31/12/2022",
	},
	dilma: {
		nome: "Dilma Vana Rousseff",
		id: "dilma",
		mandatoInicio: "01/01/2011",
		mandatoFim: "31/08/2016",
	},
	temer: {
		nome: "Michel Miguel Elias Temer Lulia",
		id: "temer",
		mandatoInicio: "01/09/2016",
		mandatoFim: "31/12/2018",
	},
};

/** O cartão é recarregado uma vez por mês (cpgf-sync), e somar tudo lê até 30 páginas do banco. */
const UM_DIA = 86_400;

function montarTse(id: string) {
	const tse = (presidentesTse as Record<string, any>)[id];
	if (!tse) return null;
	const bens = [...(tse.bensDeclarados ?? [])].sort((a, b) => (b.valor || 0) - (a.valor || 0)).slice(0, 5);
	return {
		cpf: cpfParcial(tse.cpf), // o CPF completo não sai do servidor
		idTse: tse.idTse,
		idEleicao: tse.idEleicao,
		idUe: "BR",
		fotoUrl: tse.fotoUrl,
		patrimonio: tse.patrimonioTotal || 0,
		bens,
		eleicao: tse.anoEleicao,
	};
}

async function responderMes(id: string, mes: string) {
	const filtro = filtroDoMes(mes);
	if (!filtro) return NextResponse.json({ error: "Mês inválido. Use aaaa-mm." }, { status: 400 });
	const lancamentos = await buscarLancamentosDoMes(id, filtro);
	if (!lancamentos) return NextResponse.json({ error: "Lançamentos indisponíveis agora." }, { status: 503 });
	return NextResponse.json({ mes, lancamentos }, { headers: cacheSeCompleta(lancamentos.length > 0, UM_DIA) });
}

/** Perfil com o resumo do cartão por mês; `?mes=aaaa-mm` devolve os lançamentos daquele mês. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
	const limitado = checkRateLimit(request, { scope: "perfil-presidente", limit: 60 });
	if (limitado) return limitado;
	const { id } = await context.params;
	const targetId = id?.toLowerCase() || "";
	const vipInfo = VIP_MAP[targetId];
	if (!vipInfo) {
		return NextResponse.json({ error: "Presidente não encontrado na base VIP." }, { status: 404 });
	}

	const mes = new URL(request.url).searchParams.get("mes");
	if (mes !== null) return responderMes(targetId, mes);

	const cpgf = await buscarResumoCpgf(targetId);
	return NextResponse.json({
		perfil: {
			id: targetId,
			nome: vipInfo.nome,
			cargo: targetId === "lula" ? "Presidente da República" : "Ex-Presidente da República",
			mandato: `${vipInfo.mandatoInicio} - ${vipInfo.mandatoFim}`,
		},
		tse: montarTse(targetId),
		cpgf,
	}, { headers: cacheSeCompleta(Boolean(cpgf?.countTotal), UM_DIA) });
}
