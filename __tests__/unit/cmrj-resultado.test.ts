import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { avaliarCarga, maisRecente, problemaDaCargaCmrj, siteRecusou } from "../../scripts/etl/cmrj-resultado";

// Mensagens reais das execuções de 28/12/2026.
const DERRUBOU = "page.goto: net::ERR_CONNECTION_RESET at https://transparencia.camara.rj.gov.br/vereadores/cota-de-gabinete/auxilio-alimentacao";
const SEM_RESPOSTA = "page.goto: Timeout 120000ms exceeded.";
const recusas = [{ categoria: "auxilio-alimentacao", mensagem: DERRUBOU }, { categoria: "selos-e-correspondencias", mensagem: SEM_RESPOSTA }];
const agora = new Date("2026-12-28T23:00:00Z");
const ha = (dias: number) => new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000);

describe("carga da cota da Câmara do Rio", () => {
	it("zero despesa é sempre problema, com ou sem mensagem do portal", () => {
		expect(problemaDaCargaCmrj(0, [])).toContain("Nenhuma despesa");
		expect(problemaDaCargaCmrj(0, ["auxilio-alimentacao"])).toContain("auxilio-alimentacao");
	});

	it("categoria com erro não passa por carga completa", () => {
		expect(problemaDaCargaCmrj(120, ["selos-e-correspondencias"])).toContain("Carga incompleta: 120");
	});

	it("tudo lido: sem problema", () => {
		expect(problemaDaCargaCmrj(120, [])).toBeNull();
		expect(avaliarCarga(120, [], { dias: 10, ultimaLeitura: null, agora }).situacao).toBe("lida");
	});
});

describe("site que recusa a conexão: só avisa depois de 10 dias sem leitura", () => {
	it("reconhece a recusa pelas mensagens reais, e só ela", () => {
		expect(siteRecusou(DERRUBOU)).toBe(true);
		expect(siteRecusou(SEM_RESPOSTA)).toBe(true);
		expect(siteRecusou("locator.click: Timeout 7000ms exceeded.")).toBe(false);
		expect(siteRecusou("duplicate key value violates unique constraint")).toBe(false);
	});

	it("dentro do prazo não é erro, e a mensagem diz de quando são os dados", () => {
		const r = avaliarCarga(0, recusas, { dias: 10, ultimaLeitura: ha(9), agora });
		expect(r.situacao).toBe("recusada");
		expect(r.mensagem).toContain("2026-12-19 (9 dia(s))");
	});

	it("com 10 dias, sem data conhecida ou sem tolerância: erro", () => {
		expect(avaliarCarga(0, recusas, { dias: 10, ultimaLeitura: ha(10), agora }).situacao).toBe("falhou");
		expect(avaliarCarga(0, recusas, { dias: 10, ultimaLeitura: null, agora }).situacao).toBe("falhou");
		expect(avaliarCarga(0, recusas, { dias: 0, ultimaLeitura: ha(1), agora }).situacao).toBe("falhou");
	});

	it("outro problema é erro na hora: página que mudou, erro ao gravar, recusa misturada com outro erro", () => {
		const t = { dias: 10, ultimaLeitura: ha(1), agora };
		expect(avaliarCarga(0, [], t).situacao).toBe("falhou");
		expect(avaliarCarga(50, [{ categoria: "a", mensagem: "erro ao gravar" }], t).situacao).toBe("falhou");
		expect(avaliarCarga(0, [...recusas, { categoria: "a", mensagem: "erro ao gravar" }], t).situacao).toBe("falhou");
	});

	it("última leitura: a mais nova entre o GitHub e o banco, ignorando valor vazio", () => {
		expect(maisRecente("", null, "2026-12-20T10:00:00Z", "2026-12-28 17:28:24+00")?.toISOString()).toBe("2026-12-28T17:28:24.000Z");
		expect(maisRecente("", undefined)).toBeNull();
	});
});

describe("agendamento da carga", () => {
	const yml = readFileSync(".github/workflows/etl-cotas-cmrj.yml", "utf8").replace(/\r\n/g, "\n");
	const [primeiro, segundo] = yml.split("\n  outro-runner:");

	it("a primeira tentativa não tolera (é o que chama o segundo servidor); a segunda tolera 10 dias", () => {
		expect(primeiro).not.toContain("TOLERANCIA_RECUSA_DIAS:");
		expect(segundo).toContain("TOLERANCIA_RECUSA_DIAS: '10'");
		expect(segundo).toContain("ULTIMA_LEITURA:");
	});

	it("as duas guardam a data só quando a leitura foi completa", () => {
		for (const job of [primeiro, segundo]) {
			expect(job).toContain("steps.carga.outputs.leu == 'sim'");
			expect(job).toContain("name: cmrj-ultima-leitura");
		}
	});
});
