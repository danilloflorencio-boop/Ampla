import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerPacoteAuto, fontesDoCliente, realizadoComAuto, comRealizadoAuto, resumoPacote, situacaoAuto, diaHoraSP } from '../src/core/auto.js';
import { lerCSV, normalizarRealizado } from '../src/core/realizado.js';

const COLUNAS = ['data', 'plataforma', 'conta_id', 'conta_nome', 'campanha_id', 'campanha_nome', 'conjunto_id', 'conjunto_nome', 'gasto', 'data_extracao'];
const EXT = '2026-12-07T07:00:05-03:00';
// Mesmo formato que o sincronizar.py grava: textos indexados.
const TEXTOS = ['Google', 'Colegio Damas · Google', 'Colegio Damas', 'DAMAS_PESQUISA', EXT, 'Meta', 'Pitu · Meta', 'Pitu', 'PITU_RC'];
const PACOTE = {
  versao: 1, origem: '"MIDIA_DADOS".vw_custo_campanhas', geradoEm: EXT, colunas: COLUNAS, textosIndexados: true, textos: TEXTOS,
  clientes: {
    'Colegio Damas': [
      ['2026-12-05', 0, 1, 2, 3, 3, 3, 3, 120.5, 4],
      ['2026-12-06', 0, 1, 2, 3, 3, 3, 3, 99.99, 4],
    ],
    Pitu: [['2026-12-06', 5, 6, 7, 8, 8, 8, 8, 0, 4]],
  },
};

test('pacote automático vira registros do contrato, com plataforma normalizada e centavos', () => {
  const auto = lerPacoteAuto(PACOTE);
  assert.equal(auto.geradoEm, EXT);
  const [r] = auto.clientes.get('Colegio Damas');
  assert.equal(r.data, '2026-12-05');
  assert.equal(r.plataforma, 'GOOGLE ADS');
  assert.equal(r.gasto, 12050);
  assert.equal(r.contaId, 'Colegio Damas · Google');
  assert.equal(r.contaNome, 'Colegio Damas');
  assert.equal(r.campanhaId, 'DAMAS_PESQUISA');
  assert.equal(r.conjuntoId, 'DAMAS_PESQUISA'); // sem conjunto na view: o vínculo fica na campanha
  assert.equal(r.dataExtracao, EXT);
  assert.equal(auto.clientes.get('Pitu')[0].plataforma, 'META ADS');
  assert.equal(auto.clientes.get('Pitu')[0].gasto, 0);
  assert.equal(lerPacoteAuto(null), null);
  assert.equal(lerPacoteAuto({ clientes: {} }), null);
});

test('ligação do cliente: escolha manual vence; sem escolha, nome igual sem acento; lista vazia desliga', () => {
  const nomes = ['Colegio Damas', 'Pitu'];
  assert.deepEqual(fontesDoCliente({ cliente: 'Colégio  DAMAS' }, nomes), { nomes: ['Colegio Damas'], origem: 'nome', ausentes: [] });
  assert.deepEqual(fontesDoCliente({ cliente: 'Damas Recife' }, nomes), { nomes: [], origem: 'nenhuma', ausentes: [] });
  assert.deepEqual(fontesDoCliente({ cliente: 'Damas Recife', fontesAuto: ['Colegio Damas', 'Antigo'] }, nomes),
    { nomes: ['Colegio Damas'], origem: 'escolha', ausentes: ['Antigo'] });
  assert.deepEqual(fontesDoCliente({ cliente: 'Colegio Damas', fontesAuto: [] }, nomes), { nomes: [], origem: 'nenhuma', ausentes: [] });
});

test('mescla sem duplicar: CSV de mesma origem substitui, upload de outra conta soma', () => {
  const auto = lerPacoteAuto(PACOTE);
  const w = { cliente: 'Colegio Damas', realizado: [] };
  assert.equal(realizadoComAuto(w, auto).length, 2);
  // o mesmo dia que veio por CSV (a cópia gerada pelo sincronizar.py) não duplica
  const csv = `${COLUNAS.join(',')}\n2026-12-06,Google,Colegio Damas · Google,Colegio Damas,DAMAS_PESQUISA,DAMAS_PESQUISA,DAMAS_PESQUISA,DAMAS_PESQUISA,50.00,${EXT}\n`;
  const doCSV = normalizarRealizado(lerCSV(csv)).registros;
  const juntos = realizadoComAuto({ ...w, realizado: doCSV }, auto);
  assert.equal(juntos.length, 2);
  assert.equal(juntos.find((r) => r.data === '2026-12-06').gasto, 9999); // vale o automático, mais novo
  // aplicar duas vezes dá o mesmo resultado
  const ws2 = comRealizadoAuto(w, auto);
  assert.equal(realizadoComAuto(ws2, auto).length, 2);
  assert.equal(w.realizado.length, 0); // o workspace original não é alterado
  assert.equal(realizadoComAuto(w, null), w.realizado);
});

test('do automático entra só o gasto a partir do início do plano; o upload entra inteiro', () => {
  const auto = lerPacoteAuto(PACOTE);
  const plano = { id: 'p1', linhas: [{ inicio: '2026-12-10' }, { inicio: '2026-12-06' }] };
  const antigo = { data: '2026-11-01', plataforma: 'META ADS', contaId: 'x', campanhaId: 'c', conjuntoId: 's', gasto: 100 };
  const w = { cliente: 'Colegio Damas', planos: [plano], planoAtivo: 'p1', realizado: [antigo] };
  const regs = realizadoComAuto(w, auto);
  assert.deepEqual(regs.map((r) => r.data), ['2026-11-01', '2026-12-06']); // 05/12 (antes do plano) fica de fora
  assert.equal(realizadoComAuto({ ...w, planos: [] }, auto).length, 3); // sem plano: tudo
});

test('resumo da base de custo por nome', () => {
  const [damas, pitu] = resumoPacote(lerPacoteAuto(PACOTE));
  assert.deepEqual(damas, { nome: 'Colegio Damas', registros: 2, gasto: 22049, inicio: '2026-12-05', fim: '2026-12-06', plataformas: ['GOOGLE ADS'] });
  assert.equal(pitu.nome, 'Pitu');
  // com mês: só o gasto do mês; nome sem gasto no mês sai da lista
  const dez = resumoPacote(lerPacoteAuto(PACOTE), '2026-12');
  assert.equal(dez.find((r) => r.nome === 'Colegio Damas').gasto, 22049);
  assert.deepEqual(resumoPacote(lerPacoteAuto(PACOTE), '2026-11'), []);
});

test('situação da atualização automática: em dia, velha e ausente', () => {
  const auto = lerPacoteAuto(PACOTE);
  assert.equal(diaHoraSP(EXT), '07/12 às 07:00');
  const ok = situacaoAuto(auto, new Date('2026-12-07T15:00:00-03:00'));
  assert.equal(ok.estado, 'ok');
  assert.equal(ok.texto, 'Dados atualizados automaticamente em 07/12 às 07:00');
  const velho = situacaoAuto(auto, new Date('2026-12-09T08:00:00-03:00'));
  assert.equal(velho.estado, 'velho');
  assert.match(velho.texto, /desatualizados.*07\/12 às 07:00/);
  assert.equal(situacaoAuto(null).estado, 'ausente');
});
