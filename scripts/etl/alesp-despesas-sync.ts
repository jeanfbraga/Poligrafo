/**
 * ETL despesas de gabinete da ALESP → alesp_despesas no BANCO DE PERFIL (Fase 4, nota 29).
 *
 * Lê o XML oficial em fluxo (sem guardar o arquivo), fica com a legislatura
 * atual e grava agregado, só com a diferença para a base (diferenca-por-chave.ts):
 * rodar de novo não duplica nem incha a tabela.
 *
 * Uso:
 *   npm run sync:alesp -- --seco     (lê e mede, não grava)
 *   npm run sync:alesp               (grava no Banco de Perfil)
 */
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import { URL_XML_ALESP } from "../../src/services/integrations/alesp/fonte";
import { AgregadorAlesp, type DespesaAlesp, lerDespesa, separarBlocos, TABELA_ALESP } from "./alesp-despesas";
import { credenciaisBancoPerfil } from "./banco-perfil";
import { gravarDiferencaPorChave, type ResultadoGravacao } from "./diferenca-por-chave";

dotenv.config({ path: ".env.local" });

/** Abaixo disso o arquivo veio incompleto: não grava pela metade. */
const MINIMO_LINHAS = 5_000;

async function lerXml(): Promise<{ linhas: DespesaAlesp[]; blocos: number; mb: number }> {
	const res = await fetch(URL_XML_ALESP, { signal: AbortSignal.timeout(15 * 60_000) });
	if (!res.ok || !res.body) throw new Error(`[ALESP] HTTP ${res.status} ao baixar o XML`);
	const leitor = res.body.getReader();
	const decoder = new TextDecoder("utf-8");
	const ag = new AgregadorAlesp();
	let buffer = "";
	let blocos = 0;
	let bytes = 0;
	for (;;) {
		const { value, done } = await leitor.read();
		if (done) break;
		bytes += value.length;
		const { blocos: lidos, resto } = separarBlocos(buffer + decoder.decode(value, { stream: true }));
		buffer = resto;
		blocos += lidos.length;
		for (const b of lidos) ag.adicionar(lerDespesa(b));
	}
	return { linhas: ag.linhas(), blocos, mb: Math.round(bytes / 1024 / 1024) };
}

async function gravar(linhas: DespesaAlesp[]): Promise<ResultadoGravacao> {
	const { url, key } = credenciaisBancoPerfil();
	return gravarDiferencaPorChave(createClient(url, key, { auth: { persistSession: false } }), TABELA_ALESP, linhas);
}

async function main() {
	const seco = process.argv.includes("--seco");
	const { linhas, blocos, mb } = await lerXml();
	const deputados = new Set(linhas.map((l) => l.matricula)).size;
	const anos = [...new Set(linhas.map((l) => l.ano))].sort().join(", ");
	console.log(`[ALESP] ${mb} MB lidos, ${blocos} lançamentos no arquivo → ${linhas.length} linhas agregadas (${deputados} deputados; anos ${anos}).`);
	if (linhas.length < MINIMO_LINHAS) throw new Error(`[ALESP] Só ${linhas.length} linhas: arquivo incompleto, nada gravado.`);
	if (seco) {
		console.log("[ALESP] modo seco: nada gravado.");
		return;
	}
	const r = await gravar(linhas);
	console.log(`[ALESP] Banco de Perfil: ${r.gravadas} gravada(s), ${r.removidas} removida(s), ${r.mantidas} sem mudança.`);
}

main().catch((e) => {
	console.error(e?.message || e);
	process.exit(1);
});
