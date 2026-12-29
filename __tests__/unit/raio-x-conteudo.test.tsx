// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RaioXConteudo } from "@/components/dossie/RaioX";

const dados = (gastosPorCategoria: { categoria: string; valor: number }[]) => ({
	totalGastos: 410813.82, totalNotas: 92, periodo: "2018-01 a 2026-11", gastosPorCategoria, gastosMensais: [],
});

describe("Raio-X da cota de gabinete (Câmara do Rio)", () => {
	it("a soma é do período mostrado, a categoria sai legível e uma categoria só não vira pizza", () => {
		render(<RaioXConteudo estado={{ aberto: true, nome: "Fulano", carregando: false, dados: dados([{ categoria: "abastecimento-e-manutencao", valor: 410813.82 }]) }} />);
		const texto = document.body.textContent ?? "";
		expect(texto).toContain("Total gasto no período");
		expect(texto).toContain("Abastecimento e manutenção");
		expect(texto).toContain("92 lançamentos mensais");
		expect(texto).not.toMatch(/mandato atual|abastecimento-e/);
		expect(screen.queryByText("Gastos por categoria")).toBeNull();
	});
});
