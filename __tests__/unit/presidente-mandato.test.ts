import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/perfil-presidente", () => ({ buscarResumoCpgf: async () => null, buscarLancamentosDoMes: async () => null }));

import { GET } from "@/app/api/perfil/presidente/[id]/route";

async function perfil(id: string, dia: string) {
	vi.setSystemTime(new Date(`${dia}T12:00:00Z`));
	const r = await GET(new Request(`http://local/api/perfil/presidente/${id}`), { params: Promise.resolve({ id }) });
	return (await r.json()).perfil;
}

describe("período do mandato na página da Presidência", () => {
	beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
	afterEach(() => void vi.useRealTimers());

	it("no cargo: vai até a véspera da posse de 5 de janeiro (EC 111), e o novo mandato vale desde o dia 5", async () => {
		expect(await perfil("lula", "2026-12-28")).toMatchObject({ cargo: "Presidente da República", mandato: "01/01/2023 - 04/01/2027" });
		expect((await perfil("lula", "2027-01-04")).mandato).toBe("01/01/2023 - 04/01/2027");
		expect((await perfil("lula", "2027-01-05")).mandato).toBe("01/01/2023 - 04/01/2031");
	});

	it("ex-presidente mantém o período fechado", async () => {
		expect(await perfil("temer", "2026-12-28")).toMatchObject({ cargo: "Ex-Presidente da República", mandato: "01/09/2016 - 31/12/2018" });
	});
});
