import { describe, expect, it } from "vitest";
import { cpfParcial, filtroDoMes, mesesPorAno, paraLancamento, percentualSigiloso, resumirCpgf, rotuloMes } from "@/lib/cpgf";

const linha = (data: string | null, valor: number | string, nome = "HOTEL X") => ({ nome_fornecedor: nome, cnpj_fornecedor: "00.000.000/0001-00", data_transacao: data, valor_transacao: valor });

describe("cpgf", () => {
	it("resume todos os lançamentos por mês, em ordem cronológica e não de texto", () => {
		const r = resumirCpgf([linha("31/10/2015", "10.10"), linha("01/02/2016", 0.2), linha("05/02/2016", 0.1), linha("28/11/2012", 5, "SIGILOSO"), linha("sem-data", 1)]);
		expect(r).toEqual({
			totalValor: 16.4, totalSigiloso: 5, countTotal: 5, countSigiloso: 1, de: "28/11/2012", ate: "05/02/2016",
			meses: [{ mes: "2016-02", lancamentos: 2, total: 0.3 }, { mes: "2015-10", lancamentos: 1, total: 10.1 }, { mes: "2012-11", lancamentos: 1, total: 5 }],
		});
		expect(mesesPorAno(r.meses).map(([ano, m]) => [ano, m.length])).toEqual([["2016", 1], ["2015", 1], ["2012", 1]]);
		expect(resumirCpgf([])).toMatchObject({ totalValor: 0, countTotal: 0, de: null, ate: null, meses: [] });
	});

	it("só o lançamento sigiloso perde o nome do favorecido", () => {
		expect(paraLancamento(linha("01/02/2016", "12.50"))).toEqual({ data: "01/02/2016", nomeFornecedor: "HOTEL X", cnpj: "00.000.000/0001-00", valor: 12.5 });
		expect(paraLancamento(linha("01/02/2016", 1, "SIGILOSO"))).toMatchObject({ nomeFornecedor: null, cnpj: null });
		expect(paraLancamento(linha("01/02/2016", 1, ""))).toMatchObject({ nomeFornecedor: "Não informado" });
	});

	it("filtroDoMes só aceita aaaa-mm", () => {
		expect(filtroDoMes("2015-10")).toBe("%/10/2015");
		expect(["2015-13", "2015-1", "%", "", "2015-10-01"].map(filtroDoMes)).toEqual([null, null, null, null, null]);
	});

	it("rotuloMes e percentualSigiloso", () => {
		expect(rotuloMes("03")).toBe("Mar");
		expect(rotuloMes("13")).toBe("13");
		expect(percentualSigiloso(339, 1000)).toBe(33.9);
		expect(percentualSigiloso(1, 0)).toBe(0);
	});

	it("cpfParcial esconde os três primeiros e os dois últimos dígitos", () => {
		expect(cpfParcial("12345678901")).toBe("***.456.789-**");
		expect([cpfParcial(), cpfParcial(null), cpfParcial("123")]).toEqual(["RESTRITO", "RESTRITO", "RESTRITO"]);
	});
});
