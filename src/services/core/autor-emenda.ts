/**
 * A emenda é deste parlamentar? O Portal da Transparência procura o autor por PEDAÇO do nome:
 * em 28/12/2026 "ALBUQUERQUE" (RR) trazia também as emendas de Nivaldo, AJ e Beto Albuquerque.
 * Só vale o nome inteiro. O Portal acrescenta "(EX-PARLAMENTAR FULANO, NOS TERMOS...)" ao nome
 * de quem assumiu a emenda de outro: o parêntese não conta.
 */
import { normalizarNome } from "./socio-confirmacao";

export function mesmoAutor(nomeNaFonte: unknown, nomeDoPolitico: string): boolean {
	const semParenteses = String(nomeNaFonte ?? "").replace(/\([^)]*\)?/g, " ");
	const autor = normalizarNome(semParenteses);
	return autor !== "" && autor === normalizarNome(nomeDoPolitico);
}
