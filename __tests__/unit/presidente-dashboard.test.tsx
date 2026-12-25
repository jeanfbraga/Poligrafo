/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-mobile", () => ({ useViewport: () => "desktop" }));
vi.mock("@/components/layout/AppShell", () => ({ AppShell: ({ children }: any) => <div>{children}</div> }));

import PresidentePerfilPage from "@/app/perfil/presidente/[id]/PresidenteDashboard";

const perfil = { perfil: { id: "dilma", nome: "Dilma", cargo: "Ex", mandato: "x" }, tse: { cpf: "***.456.789-**", bens: [] } };
const cpgf = { totalValor: 16_475_638.12, totalSigiloso: 659_709.57, countTotal: 29_954, countSigiloso: 1138, de: "28/11/2012", ate: "31/08/2016", meses: [{ mes: "2015-10", lancamentos: 2, total: 30 }] };
const doMes = { mes: "2015-10", lancamentos: [{ data: "31/10/2015", nomeFornecedor: "HOTEL X", cnpj: "1", valor: 10 }, { data: "30/10/2015", nomeFornecedor: null, cnpj: null, valor: 20 }] };

async function abrir(resumo: unknown) {
	const buscar = vi.fn(async (url: string) => ({ ok: true, json: async () => (url.includes("?mes=") ? doMes : { ...perfil, cpgf: resumo }) }));
	vi.stubGlobal("fetch", buscar);
	const params = Promise.resolve({ id: "dilma" });
	await act(async () => { render(<Suspense><PresidentePerfilPage params={params} /></Suspense>); });
	return buscar;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Página do presidente — cartão corporativo", () => {
	it("mostra o total do período e só marca como sigiloso o que é sigiloso", async () => {
		const buscar = await abrir(cpgf);
		expect(document.body).toHaveTextContent("16.475.638,12");
		expect(document.body).toHaveTextContent("29.954");
		expect(document.body).toHaveTextContent("28/11/2012 a 31/08/2016");
		expect(document.body).toHaveTextContent("***.456.789-**");
		expect(buscar).toHaveBeenCalledTimes(1);
		await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Out · 2 itens/ })); });
		expect(buscar).toHaveBeenLastCalledWith("/api/perfil/presidente/dilma?mes=2015-10");
		expect(screen.getByText(/hotel x/)).toBeInTheDocument();
		expect(screen.getAllByText(/SIGILOSO/)).toHaveLength(1);
	});

	it("extrato indisponível não vira R$ 0,00", async () => {
		await abrir(null);
		expect(document.body).toHaveTextContent("Extrato indisponível agora");
		expect(document.body).not.toHaveTextContent("Gasto no período");
	});
});
