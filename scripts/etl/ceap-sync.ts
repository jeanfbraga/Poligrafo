import { parse } from 'csv-parse';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { anosDaCarga, type DespesaCota, gravarDiferenca } from './ceap-diferenca';

const MIN_REGISTROS_POR_ANO: Record<number, number> = { 2024: 100_000, 2025: 50_000 };
const DOWNLOAD_DELAYS_MS = [15_000, 45_000, 90_000];
type ResultadoAno = { success: boolean; count: number };
type ClienteCeap = Pick<SupabaseClient, 'from' | 'rpc'>;
type RegistroCsv = Record<string, string>;

function minimoRegistros(ano: number): number {
	return ano < new Date().getFullYear() ? (MIN_REGISTROS_POR_ANO[ano] ?? 10_000) : 1_000;
}

export async function downloadAndExtractForYear(
	ano: number,
	directory: string,
	wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<string> {
	const zipPath = path.join(directory, `Ano-${ano}.csv.zip`);
	const csvPath = path.join(directory, `Ano-${ano}.csv`);
	// O catálogo oficial publica este host. Não substituir por mirrors não verificados.
	const url = `https://www.camara.leg.br/cotas/Ano-${ano}.csv.zip`;
	for (let tentativa = 0; tentativa <= DOWNLOAD_DELAYS_MS.length; tentativa++) {
		try {
			// Remove respostas parciais para nunca reutilizar um download/extrato anterior.
			fs.rmSync(zipPath, { force: true });
			fs.rmSync(csvPath, { force: true });
			console.log(`[CEAP SYNC] Download ${ano}, tentativa ${tentativa + 1}/4: ${url}`);
			execFileSync(process.platform === 'win32' ? 'curl.exe' : 'curl', [
				'--fail', '--location', '--silent', '--show-error',
				'--user-agent', 'Poligrafo-Bot/1.0 (Auditoria Publica)',
				'--proto', '=https', '--proto-redir', '=https',
				'--max-time', '180', '--connect-timeout', '45',
				'--output', zipPath, url,
			], { stdio: 'inherit' });
			if (fs.statSync(zipPath).size < 10_000) throw new Error('ZIP menor que 10 KB');
			// unzip valida o CRC; caso indisponível no sistema (ex: Windows), recorre ao tar.
			try {
				execFileSync('unzip', ['-o', zipPath, `Ano-${ano}.csv`, '-d', directory], { stdio: 'inherit' });
			} catch (erroUnzip: any) {
				if (erroUnzip?.code === 'ENOENT') {
					execFileSync('tar', ['-xf', zipPath, '-C', directory, `Ano-${ano}.csv`], { stdio: 'inherit' });
				} else {
					throw erroUnzip;
				}
			}
			if (!fs.existsSync(csvPath)) throw new Error('CSV esperado ausente no ZIP');
			return csvPath;
		} catch (error) {
			console.warn(`[CEAP SYNC] Falha no download/extração de ${ano}:`, error instanceof Error ? error.message : error);
			if (tentativa === DOWNLOAD_DELAYS_MS.length) throw new Error(`Download/extração de ${ano} falhou após 4 tentativas.`, { cause: error });
			await wait(DOWNLOAD_DELAYS_MS[tentativa]);
		}
	}
	throw new Error(`Download de ${ano} não concluído.`);
}

function extrairCadastroId(record: RegistroCsv): number | null {
	const cadastro = record.txIdCadastro || record.ideCadastro;
	if (!cadastro?.trim()) return null;
	const id = Number(cadastro);
	return Number.isInteger(id) && id > 0 ? id : null;
}

function extrairValorLiquido(liquidoRaw?: string): number | null {
	const liquido = liquidoRaw?.trim();
	if (!liquido) return null;
	const valor = Number(liquido.replace(',', '.'));
	return Number.isFinite(valor) ? valor : null;
}

/**
 * Em dezembro/2026 a Câmara passou a publicar o líquido com o sinal trocado (nota de R$ 250,00 com
 * vlrLiquido -250.0), menos nas passagens aéreas. O sinal certo é o de vlrDocumento: estorno tem os
 * dois negativos. Conferido em 28/12/2026 contra 3.491 notas já gravadas, sem nenhuma exceção.
 */
export function corrigirSinal(liquido: number | null, documentoRaw?: string): number | null {
	const documento = extrairValorLiquido(documentoRaw);
	return liquido !== null && liquido < 0 && documento !== null && documento > 0 ? -liquido : liquido;
}

function extrairDocFornecedor(doc?: string): string | null {
	if (!doc) return null;
	return doc.replace(/\D/g, '') || null;
}

function validarAnoEValor(recordYear: number, ano: number, valor: number | null): void {
	if (recordYear !== ano || valor === null) {
		throw new Error(`Registro CEAP inválido para ${ano}: cadastro, ano ou vlrLiquido inconsistente.`);
	}
}

function parseRegistroCeap(record: RegistroCsv, ano: number): DespesaCota | null {
	const id = extrairCadastroId(record);
	if (id === null) return null;

	const valor = corrigirSinal(extrairValorLiquido(record.vlrLiquido), record.vlrDocumento);
	validarAnoEValor(Number(record.numAno), ano, valor);

	return {
		id_deputado: id,
		casa: 'CAMARA',
		ano,
		cnpj_cpf_fornecedor: extrairDocFornecedor(record.txtCNPJCPF),
		nome_fornecedor: record.txtFornecedor || 'Desconhecido',
		tipo_despesa: record.txtDescricao || 'Despesa CEAP',
		valor_documento: valor as number,
		data_documento: record.datEmissao || null,
		url_documento: record.urlDocumento || null,
	};
}

/** Notas válidas do CSV oficial da Câmara (também usada pela cota agrupada, ceap-fornecedores-sync.ts). */
export async function* lerRegistros(csvPath: string, ano: number): AsyncGenerator<DespesaCota> {
	const input = fs.createReadStream(csvPath, 'utf8');
	const parser = parse({
		bom: true,
		columns: (headers: string[]) => {
			const required = ['numAno', 'vlrLiquido', 'txtCNPJCPF', 'txtFornecedor', 'txtDescricao', 'datEmissao', 'urlDocumento'];
			if (!headers.includes('txIdCadastro') && !headers.includes('ideCadastro')) required.push('txIdCadastro/ideCadastro');
			const missing = required.filter(field => !headers.includes(field));
			if (missing.length) throw new Error(`CSV CEAP sem colunas obrigatórias: ${missing.join(', ')}`);
			return headers;
		},
		skip_empty_lines: true,
		delimiter: ';',
		relax_quotes: true,
	});
	// pipe não encaminha automaticamente erros da origem para o parser.
	input.on('error', error => parser.destroy(error));
	input.pipe(parser);
	try {
		for await (const row of parser) {
			const despesa = parseRegistroCeap(row as RegistroCsv, ano);
			if (despesa) {
				yield despesa;
			}
		}
	} finally {
		input.destroy();
		parser.destroy();
	}
}

export async function validarCsv(csvPath: string, ano: number, minimo = minimoRegistros(ano)): Promise<number> {
	let count = 0;
	for await (const record of lerRegistros(csvPath, ano)) {
		if (record) count++;
	}
	if (count < minimo) throw new Error(`CSV ${ano} insuficiente: ${count} registros válidos; esperado >= ${minimo}. Cache preservado.`);
	return count;
}

export async function runForYear(
	ano: number,
	client: ClienteCeap,
	download = downloadAndExtractForYear,
	minimo = minimoRegistros(ano),
): Promise<ResultadoAno> {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'poligrafo-ceap-'));
	try {
		const csvPath = await download(ano, directory);
		// Valida o arquivo inteiro antes de ler ou gravar na base.
		const esperado = await validarCsv(csvPath, ano, minimo);
		console.log(`[CEAP SYNC] CSV ${ano} validado: ${esperado} registros. Comparando com a base...`);
		const { mantidas, removidas, inseridas } = await gravarDiferenca(client, 'CAMARA', ano, lerRegistros(csvPath, ano));
		const count = mantidas + inseridas;
		if (count !== esperado) throw new Error(`Contagem gravada ${count} difere do CSV validado ${esperado}.`);
		console.log(`[CEAP SYNC] ${ano}: ${mantidas} sem mudança, ${inseridas} inseridas, ${removidas} removidas.`);
		return { success: true, count };
	} catch (error) {
		console.error(`[CEAP SYNC] Falha em ${ano}:`, error instanceof Error ? error.message : error);
		return { success: false, count: 0 };
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
}

export async function runSync(
	client: ClienteCeap,
	anos = anosDaCarga(),
	processYear = runForYear,
): Promise<void> {
	let falhas = 0;
	for (const ano of anos) {
		const result = await processYear(ano, client);
		if (!result.success) falhas++;
	}
	if (falhas || anos.length === 0) {
		throw new Error(`${falhas} ano(s) falharam. Views materializadas não foram atualizadas; consulte os logs dos anos afetados.`);
	}
	const { error } = await client.rpc('refresh_ceap_materialized_views');
	if (error) throw new Error(`Erro ao atualizar views materializadas: ${error.message}`);
	console.log('[CEAP SYNC] Todos os anos sincronizados e views materializadas atualizadas.');
}

async function main() {
	dotenv.config({ path: '.env.local' });
	const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
	const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
	if (!url || !key) throw new Error('Faltando NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.');
	await runSync(createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }), anosDaCarga(new Date(), process.argv.includes('--todos')));
}

// Importar funções nos testes não carrega credenciais nem executa o ETL.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	main().catch(error => {
		console.error('[CEAP SYNC] Erro fatal:', error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
}
