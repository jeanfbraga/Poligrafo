/**
 * Cache na CDN das rotas públicas de leitura. A resposta é igual para todos e os dados mudam uma
 * vez por dia (cargas), então a CDN responde por 1 hora sem rodar a função; no dia seguinte ela
 * entrega a cópia antiga enquanto busca a nova. O navegador sempre pergunta à CDN.
 *
 * Só em resposta completa: erro ou dado faltando nunca pode ficar guardado.
 */
const CACHE_DADOS_PUBLICOS = {
	"Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
} as const;

export function cacheSeCompleta(completa: boolean): HeadersInit | undefined {
	return completa ? CACHE_DADOS_PUBLICOS : undefined;
}
