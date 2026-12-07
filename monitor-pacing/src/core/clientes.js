// Cliente do plano na hora do upload: o nome que vem no campo "Cliente:" da planilha nem sempre é
// padronizado ("Colégio Damas - Recife", "DAMAS"). Quem sobe o plano escolhe numa lista:
// um cliente que já está no monitor, um nome da base de custo automática, o nome da planilha
// ou um nome novo. Escolher um nome da base de custo também liga o gasto automático (fontesAuto).
import { normalizar } from './format.js';
import { slug } from './plano.js';

export const chaveNome = (s) => normalizar(s).replace(/[^A-Z0-9]/g, '');

/**
 * Opções da caixa de seleção do cliente e a sugestão inicial.
 * Valores: `ws:<clienteId>` · `base:<nome>` · `planilha` · `novo`.
 */
export function opcoesDeCliente(nomePlanilha, workspaces = [], nomesBase = []) {
  const alvo = chaveNome(nomePlanilha);
  const existentes = workspaces.map((w) => ({ valor: `ws:${w.clienteId}`, rotulo: w.cliente }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
  const nomesExistentes = new Set(workspaces.map((w) => chaveNome(w.cliente)));
  const base = nomesBase.filter((n) => !nomesExistentes.has(chaveNome(n)))
    .map((n) => ({ valor: `base:${n}`, rotulo: n }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
  const igualExistente = alvo && workspaces.find((w) => chaveNome(w.cliente) === alvo);
  const igualBase = alvo && nomesBase.find((n) => chaveNome(n) === alvo);
  const sugestao = igualExistente ? `ws:${igualExistente.clienteId}` : igualBase ? (nomesExistentes.has(alvo) ? 'planilha' : `base:${igualBase}`) : 'planilha';
  return { existentes, base, sugestao, nomePlanilha: String(nomePlanilha || '').trim() };
}

/**
 * Aplica a escolha ao plano lido.
 * @returns {{ plano: object, fontesAuto?: string[] } | { erro: string }}
 */
export function aplicarEscolhaDeCliente(plano, escolha, { workspaces = {}, nomeNovo = '' } = {}) {
  let nome, clienteId, fontesAuto;
  if (escolha?.startsWith('ws:')) {
    const w = workspaces[escolha.slice(3)];
    if (!w) return { erro: 'Cliente não encontrado no monitor.' };
    nome = w.cliente; clienteId = w.clienteId;
  } else if (escolha?.startsWith('base:')) {
    nome = escolha.slice(5); fontesAuto = [nome];
  } else if (escolha === 'novo') {
    nome = String(nomeNovo || '').trim();
    if (!nome) return { erro: 'Digite o nome do cliente.' };
  } else {
    nome = plano.cliente;
  }
  clienteId ||= slug(nome);
  if (!clienteId) return { erro: 'Nome de cliente inválido.' };
  const definido = {
    ...plano,
    cliente: nome,
    clienteId,
    id: slug(`${nome}-${plano.arquivo || 'plano'}`),
    clienteNaPlanilha: plano.clienteNaPlanilha ?? plano.cliente,
  };
  return fontesAuto ? { plano: definido, fontesAuto } : { plano: definido };
}
