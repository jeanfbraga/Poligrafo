/**
 * Conferência do arquivo oficial da cota ANTES de gravar. Usada por toda carga que lê a cota da
 * Câmara ou do Senado (ceap-diferenca.ts e ceap-fornecedores-sync.ts).
 *
 * Em 25/12/2026 a carga de 2025 e 2026 da Câmara leu 99,9% dos valores negativos e, em 2025,
 * nenhuma linha de "PASSAGEM AÉREA - SIGEPA" (38 mil linhas a menos). O cabeçalho e o mínimo de
 * linhas passaram, a carga aceitou e os totais da cota no banco ficaram negativos.
 */

/** Estorno existe, mas é minoria: 5% das linhas da Câmara em 2024 e menos de 1% no Senado. */
const MAX_PROPORCAO_NEGATIVA = 0.3;
/** Abaixo disso a proporção não diz nada (ano recém-aberto). */
const MIN_LINHAS_PARA_PROPORCAO = 100;
/** Categoria pequena pode sumir por correção da própria Casa; uma grande, não. */
export const MIN_LINHAS_DA_CATEGORIA = 100;
const MIN_PROPORCAO_DA_CATEGORIA = 0.01;

export class ConferenciaDaCota {
	private linhas = 0;
	private negativas = 0;
	private soma = 0;
	readonly categorias = new Set<string>();

	contar(valor: number, categoria: string): void {
		this.linhas++;
		if (valor < 0) this.negativas++;
		this.soma += valor;
		this.categorias.add(categoria);
	}

	/** Lança se o sinal dos valores não faz sentido para gasto. */
	exigirSinal(): void {
		if (this.linhas < MIN_LINHAS_PARA_PROPORCAO) return;
		const proporcao = this.negativas / this.linhas;
		if (proporcao <= MAX_PROPORCAO_NEGATIVA && this.soma >= 0) return;
		throw new Error(
			`Arquivo com sinal suspeito: ${this.negativas} de ${this.linhas} valores negativos, soma ${this.soma.toFixed(2)}. Base preservada.`,
		);
	}

	/** Lança se uma categoria com peso na base não aparece no arquivo. `naBase`: linhas por categoria. */
	exigirCategorias(naBase: Map<string, number>): void {
		const total = [...naBase.values()].reduce((a, b) => a + b, 0);
		const minimo = Math.max(MIN_LINHAS_DA_CATEGORIA, total * MIN_PROPORCAO_DA_CATEGORIA);
		const sumidas = [...naBase].filter(([categoria, linhas]) => linhas >= minimo && !this.categorias.has(categoria));
		if (sumidas.length === 0) return;
		const lista = sumidas.map(([categoria, linhas]) => `${categoria} (${linhas} linhas na base)`).join(", ");
		throw new Error(`Arquivo sem categoria que existe na base: ${lista}. Base preservada.`);
	}
}
