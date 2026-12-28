/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Inspetor } from "@/components/dossie/Inspetor";
import { filtrarAchados } from "@/components/dossie/Rail";
import type { DossieNode } from "@/lib/investigacao/dossie-state";

const no = (id: string, type: string, data: Record<string, unknown>): DossieNode => ({ id, type, position: { x: 0, y: 0 }, data });

const abrir = (node: DossieNode) =>
	render(<Inspetor node={node} nodes={[node]} edges={[]} jaExpandido={false} ocupado={false} onFechar={vi.fn()} onSelecionar={vi.fn()} onCompartilhar={vi.fn()} onAcao={vi.fn()} />);

describe("ordem dos achados", () => {
	it("o crítico por regra vem antes da atenção, mesmo com nota menor", () => {
		const nos = [
			no("atencao", "DESPESA", { label: "Aluguel", score_letalidade: 75 }),
			no("fantasma", "EMENDA", { label: "Emenda", score_letalidade: 20, isFantasma: true }),
			no("critico", "DESPESA", { label: "Consultoria", score_letalidade: 90 }),
			no("normal", "DESPESA", { label: "Correio", score_letalidade: 10 }),
		];
		expect(filtrarAchados(nos, "all").map((n) => n.id)).toEqual(["critico", "fantasma", "atencao", "normal"]);
	});
});

describe("ficha da pessoa", () => {
	const pessoa = no("p", "PESSOA", { label: "Fulana", cpf: "52998224725", patrimonio: 1500, anoPatrimonio: 2026, patrimonioAnterior: 1000, anoPatrimonioAnterior: 2022, variacaoPatrimonio: 500, variacaoPatrimonioPercentual: 50 });

	it("sem análise, não afirma que nada suspeito foi encontrado", () => {
		abrir(pessoa);
		expect(screen.queryByText(/Nenhum padrão suspeito/)).toBeNull();
		expect(screen.queryByText(/NORMAL/)).toBeNull();
	});

	it("mostra CPF e patrimônio uma vez só", () => {
		abrir(pessoa);
		expect(screen.getAllByText(/1\.500,00/)).toHaveLength(1);
		expect(screen.getAllByText(/529\.?982\.?247/)).toHaveLength(1);
	});

	it("item avaliado e sem suspeita continua dizendo isso", () => {
		abrir(no("d", "DESPESA", { label: "Correio", valor: 10, score_letalidade: 10 }));
		expect(screen.getByText(/Nenhum padrão suspeito/)).toBeInTheDocument();
	});
});
