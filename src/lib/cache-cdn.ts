/**
 * Cache na CDN das rotas públicas de leitura. A resposta é igual para todos e os dados mudam uma
 * vez por dia (cargas), então a CDN responde por 1 hora (ou `segundos`) sem rodar a função; no
 * dia seguinte ela entrega a cópia antiga enquanto busca a nova. O navegador sempre pergunta à CDN.
 *
 * Só em resposta completa: erro ou dado faltando nunca pode ficar guardado.
 */
const UMA_HORA = 3600;

export function cacheSeCompleta(completa: boolean, segundos = UMA_HORA): HeadersInit | undefined {
	if (!completa) return undefined;
	return { "Cache-Control": `public, max-age=0, s-maxage=${segundos}, stale-while-revalidate=86400` };
}
