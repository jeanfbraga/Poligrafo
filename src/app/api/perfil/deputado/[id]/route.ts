import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/api-rate-limit";
import { cacheSeCompleta } from "@/lib/cache-cdn";
import { supabasePerfilAdmin } from "@/lib/supabase-perfil";
import { buscarCotaDeputado, buscarServidoresDeputado, buscarVotosDeputado } from "@/lib/perfil-deputado/consultas";
import congressoIndex from "@/services/integrations/data/congresso-index.json";

/** O CPF vem da Câmara e só serve para achar os bens no servidor: fica fora do `perfil`, que vai ao navegador. */
interface PerfilDaCamara {
  perfil: any;
  cpf: string | null;
  /** A Câmara respondeu: o perfil está inteiro e a resposta pode ficar em cache. */
  completo: boolean;
}

function parseIdDeputado(rawId?: string): { idStr: string; idNum: number } | null {
  if (!rawId) return null;
  const matchPessoa = rawId.trim().match(/^pessoa-(\d+)$/i);
  const idDeputado = matchPessoa ? matchPessoa[1] : rawId.trim();
  if (!/^\d+$/.test(idDeputado)) return null;
  return { idStr: idDeputado, idNum: parseInt(idDeputado, 10) };
}

function obterNomeOuFallback(valor?: string, fallback = "Dados em sincronização"): string {
  if (valor) return valor;
  return fallback;
}

function montarPerfilFallback(info: any, idDeputadoNum: number) {
  const nome = obterNomeOuFallback(info?.nome);
  return {
    id_deputado: idDeputadoNum,
    nome_civil: nome,
    nome_eleitoral: nome,
    partido: info?.partido || "N/A",
    uf: info?.uf || "BR",
    frentes_parlamentares: [],
    comissoes: [],
    profissoes: []
  };
}

function mesclarPerfilComIndex(perfilData: any, info: any) {
  const nomePadrao = obterNomeOuFallback(info?.nome);
  return {
    ...perfilData,
    nome_civil: obterNomeOuFallback(perfilData.nome_civil, nomePadrao),
    nome_eleitoral: obterNomeOuFallback(perfilData.nome_eleitoral, nomePadrao),
    uf: perfilData.uf || info?.uf || "BR",
    partido: perfilData.partido || info?.partido || "N/A"
  };
}

import { fetchWithTimeout } from "@/app/api/investigar/tse";
import { type MandatoHistorico, mandatoDoHistorico } from "@/lib/mandato";
import { ehTipoDeProducao, filtroTiposCamara, TIPOS_PRODUCAO } from "@/lib/producao-tipos";
import { cpfValido } from "@/lib/documento";

/** Fatos do mandato (posse, retorno, saída, origem) a partir do histórico da Câmara; a tela decide o texto (lib/mandato.ts). */
function camposDoMandato(mandato: MandatoHistorico) {
  return {
    situacao: mandato.situacao,
    condicao_eleitoral: mandato.condicaoEleitoral,
    data_posse: mandato.dataPosse,
    data_entrada: mandato.dataEntrada,
    data_saida: mandato.dataSaida,
    origem_posse: mandato.origemPosse,
    motivo_afastamento: mandato.motivoAfastamento,
  };
}

async function persistirPerfilNoBanco(perfil: any) {
  try {
    await supabasePerfilAdmin.from("camara_perfil_politico_cache").upsert({
      id_deputado: perfil.id_deputado,
      nome_civil: perfil.nome_civil,
      nome_eleitoral: perfil.nome_eleitoral,
      partido: perfil.partido,
      uf: perfil.uf,
      frentes: perfil.frentes || [],
      comissoes: perfil.comissoes || [],
      profissoes: perfil.profissoes || [],
      data_atualizacao: new Date().toISOString(),
    }, { onConflict: "id_deputado" });
  } catch (err) {
    console.warn("[Perfil Auto-Persist Erro]", err);
  }
}

function extrairListaTitulos(res: PromiseSettledResult<any>): string[] {
  if (res.status !== "fulfilled" || !Array.isArray(res.value?.dados)) return [];
  return res.value.dados.map((item: any) => item.titulo || item.nomeOrgao).filter(Boolean);
}

function montarObjetoPerfilCompleto(params: {
  idDeputadoNum: number;
  depData: any;
  frentes: string[];
  comissoes: string[];
  profissoes: string[];
  mandato: any;
  info: any;
}) {
  const { idDeputadoNum, depData, frentes, comissoes, profissoes, mandato, info } = params;
  const ultimoStatus = depData?.ultimoStatus;
  const nomeCivil = depData?.nomeCivil || info?.nome || `Deputado ${idDeputadoNum}`;
  const nomeEleitoral = ultimoStatus?.nomeEleitoral || info?.nome || nomeCivil;
  const partido = ultimoStatus?.siglaPartido || info?.partido || "N/A";
  const uf = ultimoStatus?.siglaUf || info?.uf || "BR";

  return {
    id_deputado: idDeputadoNum,
    nome_civil: nomeCivil,
    nome_eleitoral: nomeEleitoral,
    partido,
    uf,
    frentes,
    comissoes,
    profissoes,
    ...camposDoMandato(mandato),
  };
}

async function buscarPerfilLiveCamara(idDeputadoNum: number, info: any): Promise<PerfilDaCamara> {
  const API_BASE = "https://dadosabertos.camara.leg.br/api/v2";
  try {
    const [depRes, frentesRes, orgaosRes, profRes, histRes] = await Promise.allSettled([
      fetchWithTimeout(`${API_BASE}/deputados/${idDeputadoNum}`, { timeout: 6000 }).then(r => r.json()),
      fetchWithTimeout(`${API_BASE}/deputados/${idDeputadoNum}/frentes`, { timeout: 6000 }).then(r => r.json()),
      fetchWithTimeout(`${API_BASE}/deputados/${idDeputadoNum}/orgaos`, { timeout: 6000 }).then(r => r.json()),
      fetchWithTimeout(`${API_BASE}/deputados/${idDeputadoNum}/profissoes`, { timeout: 6000 }).then(r => r.json()),
      fetchWithTimeout(`${API_BASE}/deputados/${idDeputadoNum}/historico`, { timeout: 6000 }).then(r => r.json()),
    ]);

    const depData = depRes.status === "fulfilled" ? depRes.value?.dados : null;
    const histData = histRes.status === "fulfilled" ? histRes.value?.dados : [];
    const frentes = extrairListaTitulos(frentesRes);
    const comissoes = extrairListaTitulos(orgaosRes);
    const profissoes = extrairListaTitulos(profRes);

    const mandato = mandatoDoHistorico(histData, depData?.ultimoStatus);
    const perfilCompleto = montarObjetoPerfilCompleto({
      idDeputadoNum,
      depData,
      frentes,
      comissoes,
      profissoes,
      mandato,
      info,
    });

    void persistirPerfilNoBanco(perfilCompleto);
    return { perfil: perfilCompleto, cpf: depData?.cpf ?? null, completo: Boolean(depData) };
  } catch (e) {
    console.warn(`[Perfil Live Câmara] Falha ao consultar deputado ${idDeputadoNum}:`, e);
    return { perfil: montarPerfilFallback(info, idDeputadoNum), cpf: null, completo: false };
  }
}

async function completarComCamara(perfil: any, idDeputadoNum: number): Promise<PerfilDaCamara> {
  try {
    const API_BASE = "https://dadosabertos.camara.leg.br/api/v2";
    const [depRes, histRes] = await Promise.allSettled([
      fetchWithTimeout(`${API_BASE}/deputados/${idDeputadoNum}`, { timeout: 4000 }).then(r => r.json()),
      fetchWithTimeout(`${API_BASE}/deputados/${idDeputadoNum}/historico`, { timeout: 4000 }).then(r => r.json()),
    ]);
    const depData = depRes.status === "fulfilled" ? depRes.value?.dados : null;
    const histData = histRes.status === "fulfilled" ? histRes.value?.dados : [];
    const mandato = mandatoDoHistorico(histData, depData?.ultimoStatus);
    return {
      perfil: { ...perfil, ...camposDoMandato(mandato) },
      cpf: depData?.cpf ?? null,
      completo: Boolean(depData) && histRes.status === "fulfilled",
    };
  } catch {
    return { perfil, cpf: null, completo: false };
  }
}

async function buscarPerfilBasico(supabase: any, idDeputadoNum: number, idDeputado: string) {
  const { data: perfilData } = await supabase
    .from("camara_perfil_politico_cache")
    .select("*")
    .eq("id_deputado", idDeputadoNum)
    .maybeSingle();

  const info = (congressoIndex as any[]).find((p: any) => String(p.id) === idDeputado);
  
  // Se o perfil não existe ou está com listas vazias no banco, recorre ao Live Fallback da Câmara
  const precisaLive = !perfilData || (!perfilData.frentes || perfilData.frentes.length === 0);
  if (precisaLive) {
    return buscarPerfilLiveCamara(idDeputadoNum, info);
  }

  const mesclado = mesclarPerfilComIndex(perfilData, info);
  return completarComCamara(mesclado, idDeputadoNum);
}

async function persistirProducaoNoBanco(producao: any[]) {
  try {
    if (producao.length === 0) return;
    await supabasePerfilAdmin.from("camara_producao_legislativa").upsert(
      producao,
      { onConflict: "id_deputado,id_proposicao", ignoreDuplicates: true }
    );
  } catch (err) {
    console.warn("[Producao Auto-Persist Erro]", err);
  }
}

function mapearProposicaoCamara(p: any, idDeputadoNum: number) {
  const tipo = p.siglaTipo || "PROP";
  const num = p.numero || 0;
  const ano = p.ano || 2024;
  return {
    id_deputado: idDeputadoNum,
    id_proposicao: String(p.id),
    tipo,
    numero: num,
    ano,
    titulo: `${tipo} ${num}/${ano}`,
    ementa: p.ementa || "Sem ementa informada",
    texto_integral: p.urlInteiroTeor || p.uri || null,
    data_apresentacao: p.dataApresentacao || null,
  };
}

async function buscarProducaoLiveCamara(idDeputadoNum: number) {
  const API_BASE = "https://dadosabertos.camara.leg.br/api/v2";
  try {
    // Só os tipos que contam como produção (producao-tipos.ts); ordem por id é estável entre páginas.
    const url = `${API_BASE}/proposicoes?idDeputadoAutor=${idDeputadoNum}${filtroTiposCamara()}&itens=100&ordem=DESC&ordenarPor=id`;
    const res = await fetchWithTimeout(url, { timeout: 8000 });
    if (!res.ok) return [];
    const json = await res.json();
    const dados = json?.dados || [];
    if (!Array.isArray(dados) || dados.length === 0) return [];

    const producao = dados.filter((p: any) => ehTipoDeProducao(p.siglaTipo)).map((p: any) => mapearProposicaoCamara(p, idDeputadoNum));
    void persistirProducaoNoBanco(producao);
    return producao;
  } catch (e) {
    console.warn(`[Producao Live Câmara] Falha ao consultar deputado ${idDeputadoNum}:`, e);
    return [];
  }
}

async function buscarProducaoBanco(supabase: any, idDeputadoNum: number) {
  const { data } = await supabase
    .from("camara_producao_legislativa")
    .select("*")
    .eq("id_deputado", idDeputadoNum)
    .in("tipo", [...TIPOS_PRODUCAO])
    .order("ano", { ascending: false });

  return data || [];
}

async function buscarProducaoDeputado(supabase: any, idDeputadoNum: number) {
  const data = await buscarProducaoBanco(supabase, idDeputadoNum);
  if (data.length > 0) return data;
  return buscarProducaoLiveCamara(idDeputadoNum);
}

function montarRespostaBensHistorico(bens: any[]) {
  const maisRecente = bens[0];
  const anterior = bens.length > 1 ? bens[1] : null;
  const patrimonioTotal = Number(maisRecente.valor_total || 0);
  const patrimonioAnterior = anterior ? Number(anterior.valor_total || 0) : undefined;
  const variacao = patrimonioAnterior !== undefined ? patrimonioTotal - patrimonioAnterior : undefined;
  const variacaoPercentual = (patrimonioAnterior && patrimonioAnterior > 0 && variacao !== undefined)
    ? (variacao / patrimonioAnterior) * 100
    : undefined;

  return {
    patrimonioTotal,
    anoEleicao: maisRecente.ano_eleicao,
    bensDeclarados: maisRecente.descricao_bens || [],
    patrimonioAnterior,
    anoPatrimonioAnterior: anterior?.ano_eleicao,
    variacaoPatrimonio: variacao,
    variacaoPatrimonioPercentual: variacaoPercentual,
    historicoPatrimonio: bens.map((b: any) => ({
      ano: b.ano_eleicao,
      cargo: "Candidato",
      patrimonioTotal: Number(b.valor_total || 0),
      bensDeclarados: b.descricao_bens || [],
    })),
  };
}

/**
 * Bens declarados ao TSE pela nossa base, só pelo CPF que a Câmara publica. Sem o TSE ao vivo
 * (recusa servidores de nuvem) e sem procurar pelo nome, que trazia bens de homônimo (12/10/2026).
 */
async function buscarPatrimonioTseDeputado(cpf: string | null): Promise<any | null> {
  if (!cpfValido(cpf)) return null;
  try {
    const { buscarBensHistoricoTSE } = await import("@/services/integrations/tse/bens");
    const bens = await buscarBensHistoricoTSE(String(cpf));
    return bens.length > 0 ? montarRespostaBensHistorico(bens) : null;
  } catch (err) {
    console.warn("[API Perfil Deputado] Erro ao buscar dados do TSE:", err);
    return null;
  }
}

export async function GET(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  const limitado = checkRateLimit(request, { scope: "perfil-deputado", limit: 60 });
  if (limitado) return limitado;
  const params = await props.params;
  const parsed = parseIdDeputado(params.id);
  if (!parsed) {
    return NextResponse.json(
      { error: `ID de parlamentar inválido: "${params.id}". O identificador deve ser numérico.` },
      { status: 400 }
    );
  }

  const supabase = supabasePerfilAdmin;
  if (!supabase) {
    return NextResponse.json({ error: "Supabase não configurado" }, { status: 500 });
  }

  try {
    const { perfil, cpf, completo } = await buscarPerfilBasico(supabase, parsed.idNum, parsed.idStr);

    const [votos, producao, servidores, cota, tse] = await Promise.all([
      buscarVotosDeputado(supabase, parsed.idNum),
      buscarProducaoDeputado(supabase, parsed.idNum),
      buscarServidoresDeputado(supabase, parsed.idNum),
      buscarCotaDeputado(supabase, parsed.idNum),
      buscarPatrimonioTseDeputado(cpf),
    ]);

    // Lista vazia pode ser só o banco fora do ar: nesse caso a resposta não fica em cache.
    const guardar = completo && [votos, producao, servidores, cota].every((lista) => lista.length > 0);
    return NextResponse.json({
      perfil,
      votos,
      producao,
      servidores,
      cota,
      tse,
      tse_indisponivel: !cpfValido(cpf),
    }, { headers: cacheSeCompleta(guardar) });
  } catch (error: any) {
    console.error("[API Perfil Deputado] Erro ao buscar dados:", error);
    return NextResponse.json(
      { error: "Erro interno ao processar a requisição." },
      { status: 500 }
    );
  }
}
