/**
 * Resultado da carga da cota da Câmara do Rio. O portal relê todos os arquivos a cada execução,
 * então zero despesa nunca é normal: em dezembro de 2026 ele recusava a conexão e a carga
 * terminava como sucesso todos os dias, sem gravar nada.
 *
 * O portal recusa parte dos servidores do GitHub, ao acaso, e as planilhas são mensais. Por isso,
 * com TOLERANCIA_RECUSA_DIAS definida, a recusa só vira erro (e e-mail) depois desse número de
 * dias sem nenhuma leitura completa. Qualquer outro problema é erro na hora.
 */
export interface ErroDeCategoria {
    categoria: string;
    mensagem: string;
}

export interface ToleranciaRecusa {
    /** 0 = não tolera. */
    dias: number;
    ultimaLeitura: Date | null;
    agora?: Date;
}

export interface ResultadoCarga {
    situacao: 'lida' | 'recusada' | 'falhou';
    mensagem: string;
}

const UM_DIA = 24 * 60 * 60 * 1000;

export function problemaDaCargaCmrj(totalDespesas: number, categoriasComErro: string[]): string | null {
    const erros = categoriasComErro.length ? ` Categorias com erro: ${categoriasComErro.join(', ')}.` : '';
    if (totalDespesas === 0) return `Nenhuma despesa lida do portal da Câmara do Rio.${erros}`;
    return erros ? `Carga incompleta: ${totalDespesas} despesa(s) lida(s).${erros}` : null;
}

/** O portal derrubou a conexão ou não respondeu: a página nem chegou a abrir. */
export function siteRecusou(mensagem: string): boolean {
    return /page\.goto: (net::ERR_|Timeout)/.test(mensagem);
}

/** A mais nova das datas válidas; `null` = nenhuma. */
export function maisRecente(...datas: (string | null | undefined)[]): Date | null {
    const tempos = datas.map((d) => Date.parse(d ?? '')).filter((t) => !Number.isNaN(t));
    return tempos.length > 0 ? new Date(Math.max(...tempos)) : null;
}

export function avaliarCarga(totalDespesas: number, erros: ErroDeCategoria[], tolerancia: ToleranciaRecusa): ResultadoCarga {
    const problema = problemaDaCargaCmrj(totalDespesas, erros.map((e) => e.categoria));
    if (!problema) return { situacao: 'lida', mensagem: `${totalDespesas} despesa(s) processada(s)` };

    const { dias, ultimaLeitura, agora = new Date() } = tolerancia;
    const soRecusa = erros.length > 0 && erros.every((e) => siteRecusou(e.mensagem));
    if (!soRecusa || dias <= 0) return { situacao: 'falhou', mensagem: problema };
    if (!ultimaLeitura) return { situacao: 'falhou', mensagem: `${problema} Sem registro da última leitura completa.` };

    const semLer = Math.floor((agora.getTime() - ultimaLeitura.getTime()) / UM_DIA);
    const desde = `última leitura completa em ${ultimaLeitura.toISOString().slice(0, 10)} (${semLer} dia(s))`;
    if (semLer >= dias) return { situacao: 'falhou', mensagem: `${problema} O site recusa a conexão; ${desde}.` };
    return { situacao: 'recusada', mensagem: `O site da Câmara do Rio recusou a conexão; ${desde}. Vira erro com ${dias} dias.` };
}
