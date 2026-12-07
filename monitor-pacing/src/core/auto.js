// Realizado automático: o pacote que o consultas_midia/sincronizar.py grava em dados/realizado-auto.js
// a partir da view "MIDIA_DADOS".vw_custo_campanhas. Sem DOM: o carregamento do arquivo fica na UI.
//
// Pacote: { versao, origem, geradoEm (ISO com fuso), colunas (nomes do contrato), clientes: { [nome]: linhas } }
// Com textosIndexados, as colunas de texto (menos data) guardam a posição do texto em `textos`.
// A view não tem conjunto nem ID de conta: conta = cliente + plataforma; conjunto = campanha.
//
// Ligação com o monitor: cada cliente do monitor escolhe quais nomes da base de custo usa
// (workspace.fontesAuto, uma lista). Sem escolha, liga ao nome igual ao do cliente, ignorando
// acento, espaço e maiúscula. Lista vazia = não usar a base automática.
// O gasto automático é mesclado em memória (mesclarRealizado), sem duplicar e sem ir para o
// localStorage: o workspace guarda só o que veio por upload.
import { normalizarRealizado, mesclarRealizado } from './realizado.js';
import { chaveNome } from './clientes.js';
import { limitesDoMes } from './mes.js';

const COLUNAS_TEXTO_EXCETO = new Set(['data', 'gasto']);

/** Valida o pacote e converte cada cliente em registros do contrato. Pacote inválido → null. */
export function lerPacoteAuto(pacote) {
  if (!pacote || typeof pacote !== 'object' || !Array.isArray(pacote.colunas) || !pacote.clientes || typeof pacote.clientes !== 'object') return null;
  const { colunas } = pacote;
  const textos = pacote.textosIndexados ? pacote.textos || [] : null;
  const expandir = textos
    ? (linha) => linha.map((v, i) => (COLUNAS_TEXTO_EXCETO.has(colunas[i]) || typeof v !== 'number' ? v : textos[v] ?? ''))
    : (linha) => linha;
  const clientes = new Map();
  for (const [nome, linhas] of Object.entries(pacote.clientes)) {
    if (!Array.isArray(linhas)) continue;
    const { registros } = normalizarRealizado([colunas, ...linhas.map(expandir)], { dataExtracaoPadrao: pacote.geradoEm || null });
    clientes.set(nome, registros);
  }
  return { geradoEm: pacote.geradoEm || null, origem: pacote.origem || '', clientes };
}

/**
 * Nomes da base de custo ligados a um cliente do monitor.
 * @returns {{ nomes: string[], origem: 'escolha' | 'nome' | 'nenhuma', ausentes: string[] }}
 */
export function fontesDoCliente(w, nomesDisponiveis = []) {
  const disponiveis = new Set(nomesDisponiveis);
  if (Array.isArray(w?.fontesAuto)) {
    return {
      nomes: w.fontesAuto.filter((n) => disponiveis.has(n)),
      origem: w.fontesAuto.length ? 'escolha' : 'nenhuma',
      ausentes: w.fontesAuto.filter((n) => !disponiveis.has(n)),
    };
  }
  const alvo = chaveNome(w?.cliente);
  const iguais = alvo ? nomesDisponiveis.filter((n) => chaveNome(n) === alvo) : [];
  return { nomes: iguais, origem: iguais.length ? 'nome' : 'nenhuma', ausentes: [] };
}

/** Primeiro dia do plano ativo do cliente (o início mais cedo entre as linhas), ou null. */
export function inicioDoPlano(w) {
  const p = w?.planos?.find((x) => x.id === w.planoAtivo) || w?.planos?.[0];
  const inicios = (p?.linhas || []).map((l) => l.inicio).filter(Boolean).sort();
  return inicios[0] || null;
}

/**
 * Realizado do cliente com o gasto automático mesclado (upsert por dia × conjunto: não duplica).
 * A base traz o histórico inteiro; do automático entra só a partir do início do plano, como num
 * upload do período: campanha antiga não vira "gasto sem vínculo" nem "gasto fora do período".
 * O que veio por upload entra inteiro.
 */
export function realizadoComAuto(w, auto) {
  const proprios = w?.realizado || [];
  if (!auto) return proprios;
  const { nomes } = fontesDoCliente(w, [...auto.clientes.keys()]);
  const desde = inicioDoPlano(w);
  const novos = nomes.flatMap((n) => auto.clientes.get(n) || []).filter((r) => !desde || r.data >= desde);
  return novos.length ? mesclarRealizado(proprios, novos).registros : proprios;
}

/** Cópia do workspace com o realizado automático: é o que o núcleo calcula. */
export const comRealizadoAuto = (w, auto) => (w ? { ...w, realizado: realizadoComAuto(w, auto) } : w);

/** Resumo de cada nome da base de custo (para a tabela de correspondência). Com `mes`, só o gasto do mês. */
export function resumoPacote(auto, mes = '') {
  if (!auto) return [];
  const l = limitesDoMes(mes);
  return [...auto.clientes.entries()].map(([nome, todos]) => {
    const regs = l ? todos.filter((r) => r.data >= l.inicio && r.data <= l.fim) : todos;
    let gasto = 0, inicio = null, fim = null;
    for (const r of regs) {
      gasto += r.gasto;
      if (!inicio || r.data < inicio) inicio = r.data;
      if (!fim || r.data > fim) fim = r.data;
    }
    return { nome, registros: regs.length, gasto, inicio, fim, plataformas: [...new Set(regs.map((r) => r.plataforma))].sort() };
  }).filter((r) => !l || r.registros > 0).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

const DIA_HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/** "07/12 às 07:00", no fuso de São Paulo. */
export function diaHoraSP(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(DIA_HORA.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month} às ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

/**
 * Situação da atualização automática, para o topo do monitor.
 * @returns {{ estado: 'ok' | 'velho' | 'ausente', texto: string, horas: number | null }}
 */
export function situacaoAuto(auto, agora = new Date(), limiteHoras = 36) {
  if (!auto?.geradoEm) return { estado: 'ausente', texto: 'Sem atualização automática: use “Subir realizado”.', horas: null };
  const horas = (agora - new Date(auto.geradoEm)) / 36e5;
  const quando = diaHoraSP(auto.geradoEm);
  if (!(horas <= limiteHoras)) return { estado: 'velho', texto: `Dados desatualizados: última atualização automática em ${quando}`, horas };
  return { estado: 'ok', texto: `Dados atualizados automaticamente em ${quando}`, horas };
}
