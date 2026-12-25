import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { downloadAndExtractForYear, runForYear, runSync, validarCsv } from '../../scripts/etl/ceap-sync';
import { baseCeapFalsa } from '../helpers/base-ceap-falsa';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => { throw new Error('Banco real proibido no teste'); }) }));

const header = 'ideCadastro;numAno;vlrLiquido;txtCNPJCPF;txtFornecedor;txtDescricao;datEmissao;urlDocumento';
const row = '123;2026;42,50;12.345.678/0001-90;Fornecedor;Passagem;2026-01-01;https://www.camara.leg.br/nota';
let directory: string;

function csv(contents: string): string {
	const file = path.join(directory, 'teste.csv');
	fs.writeFileSync(file, contents);
	return file;
}

beforeEach(() => {
	directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ceap-teste-'));
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	fs.rmSync(directory, { recursive: true, force: true });
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe('download CEAP', () => {
	it('repete timeout com backoff, mantém HTTPS e rejeita artefatos parciais anteriores', async () => {
		let attempts = 0;
		vi.mocked(execFileSync).mockImplementation((command, args) => {
			const values = args as string[];
			if (command !== 'unzip') {
				attempts++;
				const zip = values[values.indexOf('--output') + 1];
				expect(fs.existsSync(zip)).toBe(false);
				fs.writeFileSync(zip, Buffer.alloc(attempts === 1 ? 20 : 10_001));
				if (attempts === 1) throw new Error('curl (28): conexão expirou');
			} else {
				fs.writeFileSync(path.join(directory, 'Ano-2026.csv'), `${header}\n${row}`);
			}
			return Buffer.alloc(0);
		});
		const wait = vi.fn().mockResolvedValue(undefined);
		await expect(downloadAndExtractForYear(2026, directory, wait)).resolves.toBe(path.join(directory, 'Ano-2026.csv'));
		expect(wait).toHaveBeenCalledExactlyOnceWith(15_000);
		const args = vi.mocked(execFileSync).mock.calls[0][1] as string[];
		expect(args).toEqual(expect.arrayContaining(['--proto', '=https', '--proto-redir', '--connect-timeout', '45', '--max-time', '180']));
		expect(args.at(-1)).toBe('https://www.camara.leg.br/cotas/Ano-2026.csv.zip');
		expect(args).not.toContain('--insecure');
	});

	it('esgota quatro tentativas e nunca trata ZIP incompleto como download válido', async () => {
		vi.mocked(execFileSync).mockImplementation((_command, args) => {
			const values = args as string[];
			fs.writeFileSync(values[values.indexOf('--output') + 1], 'resposta incompleta');
			return Buffer.alloc(0);
		});
		const wait = vi.fn().mockResolvedValue(undefined);
		await expect(downloadAndExtractForYear(2026, directory, wait)).rejects.toThrow('após 4 tentativas');
		expect(execFileSync).toHaveBeenCalledTimes(4);
		expect(wait.mock.calls.map(([ms]) => ms)).toEqual([15_000, 45_000, 90_000]);
	});
});

describe('integridade e carga CEAP', () => {
	it.each([
		['cabeçalho inválido', 'html;erro\nindisponível;agora'],
		['CSV truncado', `${header}\n${row}\n123;2026`],
		['outro ano', `${header}\n${row.replace(';2026;', ';2025;')}`],
		['valor inválido', `${header}\n${row.replace('42,50', 'inexistente')}`],
		['valor ausente', `${header}\n${row.replace('42,50', '')}`],
		['sem registros', header],
	])('não toca na base com arquivo ruim: %s', async (_label, contents) => {
		const db = baseCeapFalsa();
		await expect(runForYear(2026, db.client, async () => csv(contents), 1)).resolves.toEqual({ success: false, count: 0 });
		expect(db.from).not.toHaveBeenCalled();
	});

	it('não toca na base quando o volume do CSV fica abaixo do mínimo ou o download falha', async () => {
		const db = baseCeapFalsa();
		await expect(runForYear(2026, db.client, async () => csv(`${header}\n${row}`), 2)).resolves.toEqual({ success: false, count: 0 });
		await expect(validarCsv(path.join(directory, 'ausente.csv'), 2026, 1)).rejects.toThrow();
		await runForYear(2026, db.client, async () => { throw new Error('download falhou'); });
		expect(db.from).not.toHaveBeenCalled();
	});

	it('aceita BOM, vlrLiquido zero/negativo e exclui lideranças sem deputado', async () => {
		const db = baseCeapFalsa();
		const contents = `\uFEFF${header}\n${row}\n${row.replace('42,50', '0')}\n${row.replace('42,50', '-5.5')}\n${row.replace('123;', ';')}`;
		await expect(runForYear(2026, db.client, async () => csv(contents), 3)).resolves.toEqual({ success: true, count: 3 });
		expect(db.linhas.map((l) => l.valor_documento)).toEqual([42.5, 0, -5.5]);
		expect(db.linhas.every((l) => l.casa === 'CAMARA' && l.ano === 2026)).toBe(true);
	});

	it('segunda carga do mesmo arquivo não grava nada', async () => {
		const db = baseCeapFalsa();
		const carregar = () => runForYear(2026, db.client, async () => csv(`${header}\n${row}\n${row}`), 1);
		await carregar();
		db.gravacoes.length = 0;
		await expect(carregar()).resolves.toEqual({ success: true, count: 2 });
		expect(db.gravacoes).toEqual([]);
	});

	it('erro de banco reprova o ano', async () => {
		const db = baseCeapFalsa([], { erroAoInserir: 'lote recusado' });
		await expect(runForYear(2026, db.client, async () => csv(`${header}\n${row}`), 1)).resolves.toEqual({ success: false, count: 0 });
	});

	it('falha parcial entre anos não atualiza views nem retorna sucesso', async () => {
		const db = baseCeapFalsa();
		const year = vi.fn().mockResolvedValueOnce({ success: true, count: 100_000 }).mockResolvedValueOnce({ success: false, count: 0 });
		await expect(runSync(db.client, [2024, 2025], year)).rejects.toThrow('1 ano(s) falharam');
		expect(db.rpc).not.toHaveBeenCalled();
	});

	it('atualiza views apenas com todos os anos completos e propaga erro de refresh', async () => {
		const db = baseCeapFalsa();
		const year = vi.fn().mockResolvedValue({ success: true, count: 100_000 });
		await runSync(db.client, [2024, 2025], year);
		expect(db.rpc).toHaveBeenCalledExactlyOnceWith('refresh_ceap_materialized_views');
		db.rpc.mockResolvedValue({ error: { message: 'refresh indisponível' } });
		await expect(runSync(db.client, [2024], year)).rejects.toThrow('refresh indisponível');
	});
});
