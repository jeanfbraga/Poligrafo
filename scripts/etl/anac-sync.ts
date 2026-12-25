import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { parse } from 'csv-parse';
import os from 'os';
import { pathToFileURL } from 'url';

const URL_ANAC = 'https://sistemas.anac.gov.br/dadosabertos/Aeronaves/RAB/dados_aeronaves.csv';
const TEMP_DIR = path.join(os.tmpdir(), 'politgrafo-etl-anac');
const CSV_PATH = path.join(TEMP_DIR, 'dados_aeronaves.csv');
const TAMANHO_DO_LOTE = 500;
/** O registro tem cerca de 30 mil aeronaves com proprietário. Muito menos que isso é arquivo ruim. */
const MINIMO_DE_AERONAVES = 20_000;

export interface Aeronave {
    prefixo: string;
    proprietario_documento: string;
    proprietario_nome: string;
    modelo: string;
    fabricante: string;
    situacao: 'REGULAR' | 'CANCELADA';
}

async function downloadData() {
    if (!fs.existsSync(TEMP_DIR)) {
        fs.mkdirSync(TEMP_DIR, { recursive: true });
    }
    
    console.log(`[ANAC] Baixando dados do RAB: ${URL_ANAC}`);
    try {
        // Usa curl nativo que suporta TLS e redirecionamentos
        // curl é disponível nativamente no Linux (CI) e Windows 10+
        const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
        // Uma queda do site da ANAC não pode custar o mês inteiro: a carga só roda no dia 20.
        execSync(`${curlCmd} -f -sS -L --connect-timeout 45 --max-time 600 --retry 5 --retry-delay 30 --retry-all-errors -o "${CSV_PATH}" "${URL_ANAC}"`, { stdio: 'inherit' });
        console.log(`[ANAC] Download concluído: ${CSV_PATH}`);
        return true;
    } catch (e) {
        console.error(`[ANAC] Erro ao baixar o arquivo:`, e);
        return false;
    }
}

function extrairProprietario(propsRaw: string): { documento: string; nome: string } | null {
    try {
        const props = JSON.parse(propsRaw.replace(/""/g, '"'));
        if (!Array.isArray(props) || props.length === 0) return null;
        const documento = (props[0].DOCUMENTO || '').replace(/\D/g, '');
        const nome = props[0].NOME || '';
        if (!documento || !nome) return null;
        return { documento, nome };
    } catch {
        return null;
    }
}

export function mapearLinhaAnac(row: any): Aeronave | null {
    const prefixo = row['MARCAS'];
    const propsRaw = row['PROPRIETARIOS'];
    if (!prefixo || !propsRaw) return null;

    const prop = extrairProprietario(propsRaw);
    if (!prop) return null;

    const dtCanc = row['DT_CANC'];
    const situacao = dtCanc && dtCanc.trim() !== '' ? 'CANCELADA' : 'REGULAR';

    return {
        prefixo,
        proprietario_documento: prop.documento,
        proprietario_nome: prop.nome,
        modelo: row['DS_MODELO'] || 'DESCONHECIDO',
        fabricante: row['NM_FABRICANTE'] || 'DESCONHECIDO',
        situacao
    };
}

/**
 * Uma linha por prefixo. O arquivo repete prefixos, e o Postgres recusa o LOTE INTEIRO quando a
 * mesma chave aparece duas vezes nele: em 25/12/2026 foram 28 lotes perdidos (14 mil aeronaves)
 * numa execução verde. Fica o registro regular; empate, o último do arquivo.
 */
export function semPrefixoRepetido(aeronaves: Aeronave[]): Aeronave[] {
    const porPrefixo = new Map<string, Aeronave>();
    for (const nova of aeronaves) {
        const atual = porPrefixo.get(nova.prefixo);
        if (atual?.situacao === 'REGULAR' && nova.situacao === 'CANCELADA') continue;
        porPrefixo.set(nova.prefixo, nova);
    }
    return [...porPrefixo.values()];
}

/** Grava em lotes. Qualquer lote recusado reprova a carga. */
export async function salvarAeronaves(client: Pick<SupabaseClient, 'from'>, aeronaves: Aeronave[], minimo = MINIMO_DE_AERONAVES): Promise<number> {
    const unicas = semPrefixoRepetido(aeronaves);
    if (unicas.length < minimo) throw new Error(`Arquivo com ${unicas.length} aeronaves (< ${minimo}). Base preservada.`);
    let falhas = 0;
    for (let i = 0; i < unicas.length; i += TAMANHO_DO_LOTE) {
        const { error } = await client
            .from('anac_rab')
            .upsert(unicas.slice(i, i + TAMANHO_DO_LOTE), { onConflict: 'prefixo', ignoreDuplicates: false });
        if (!error) continue;
        falhas++;
        console.error(`[ANAC] Erro no lote ${i / TAMANHO_DO_LOTE + 1}:`, error.message);
    }
    if (falhas) throw new Error(`${falhas} lote(s) não foram gravados.`);
    console.log(`[ANAC] ${unicas.length} aeronaves gravadas (${aeronaves.length - unicas.length} linhas com prefixo repetido no arquivo).`);
    return unicas.length;
}

export async function lerAeronaves(csvPath: string): Promise<Aeronave[]> {
    const parser = fs.createReadStream(csvPath, { encoding: 'utf8' }).pipe(parse({
        delimiter: ';',
        columns: true,
        skip_empty_lines: true,
        relax_quotes: true,
        relax_column_count: true,
        bom: true,
        from_line: 2 // a primeira linha é a data de atualização
    }));
    const aeronaves: Aeronave[] = [];
    for await (const row of parser) {
        const item = mapearLinhaAnac(row);
        if (item) aeronaves.push(item);
    }
    return aeronaves;
}

async function main() {
    dotenv.config({ path: '.env.local' });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Faltam variáveis de ambiente do Supabase.');
    console.log("Iniciando sincronização ANAC RAB (Dados Reais)...");
    if (!await downloadData()) throw new Error('Falha no download do RAB.');
    try {
        await salvarAeronaves(createClient(url, key), await lerAeronaves(CSV_PATH));
    } finally {
        fs.rmSync(CSV_PATH, { force: true });
    }
}

// Importar as funções nos testes não carrega credenciais nem executa a carga.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch(error => {
        console.error('[ANAC] Erro fatal:', error instanceof Error ? error.message : error);
        process.exitCode = 1;
    });
}
