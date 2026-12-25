/**
 * Resultado da carga da cota da Câmara do Rio. O portal relê todos os arquivos a cada execução,
 * então zero despesa nunca é normal: em dezembro de 2026 ele recusava a conexão e a carga
 * terminava como sucesso todos os dias, sem gravar nada.
 */
export function problemaDaCargaCmrj(totalDespesas: number, categoriasComErro: string[]): string | null {
    const erros = categoriasComErro.length ? ` Categorias com erro: ${categoriasComErro.join(', ')}.` : '';
    if (totalDespesas === 0) return `Nenhuma despesa lida do portal da Câmara do Rio.${erros}`;
    return erros ? `Carga incompleta: ${totalDespesas} despesa(s) lida(s).${erros}` : null;
}
