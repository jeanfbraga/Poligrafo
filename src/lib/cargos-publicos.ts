/** Cargo público de uma pessoa (cadastro PEP da CGU): tipo e texto usados na tela e no servidor. */
export interface CargoPublico {
	funcao: string;
	orgao: string;
	/** AAAA-MM-DD */
	inicio: string | null;
	/** `null` = sem data de fim no cadastro (em exercício). */
	fim: string | null;
}

const ano = (d: string | null) => d?.slice(0, 4);

/** "2021 a 2024", "desde 2023" ou "" (sem datas). */
export function periodoDoCargo(c: CargoPublico): string {
	if (!c.inicio) return c.fim ? `até ${ano(c.fim)}` : "";
	return c.fim ? `${ano(c.inicio)} a ${ano(c.fim)}` : `desde ${ano(c.inicio)}`;
}

/** "Prefeito, Mesópolis-SP (2021 a 2024)". */
export function descreverCargo(c: CargoPublico): string {
	const periodo = periodoDoCargo(c);
	return `${c.funcao}${c.orgao ? `, ${c.orgao}` : ""}${periodo ? ` (${periodo})` : ""}`;
}
