import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mesDe, limitesDoMes, tocaMes, mesesEntre, rotuloMes, mesesDosPlanos, gastoNoMes } from '../src/core/mes.js';
import { contasDoCliente } from '../src/core/painel.js';
import { contextoCliente } from '../src/core/cliente.js';

test('limites, meses de um período e rótulo', () => {
  assert.equal(mesDe('2026-12-07'), '2026-12');
  assert.deepEqual(limitesDoMes('2028-02'), { inicio: '2028-02-01', fim: '2028-02-29' });
  assert.equal(limitesDoMes('2026-13'), null);
  assert.deepEqual(mesesEntre('2026-11-15', '2027-01-10'), ['2026-11', '2026-12', '2027-01']);
  assert.equal(rotuloMes('2026-12'), 'dezembro de 2026');
  assert.equal(rotuloMes(''), 'todos os meses');
});

test('campanha que atravessa meses aparece em cada mês que toca', () => {
  assert.equal(tocaMes('2026-11-15', '2027-01-10', '2026-12'), true);
  assert.equal(tocaMes('2026-11-15', '2027-01-10', '2027-01'), true);
  assert.equal(tocaMes('2026-11-15', '2027-01-10', '2027-02'), false);
  assert.equal(tocaMes('2026-11-01', '2026-11-30', '2026-12'), false);
  assert.equal(tocaMes('2026-11-01', '2026-11-30', ''), true); // sem filtro
  const planos = [{ linhas: [{ inicio: '2026-11-15', fim: '2027-01-10' }] }];
  assert.deepEqual(mesesDosPlanos(planos, '2026-12-07'), ['2027-01', '2026-12', '2026-11']);
});

test('gasto no mês soma só os dias fechados dentro do mês', () => {
  const aloc = [
    { linhaId: 'a', data: '2026-11-30', gasto: 100 },
    { linhaId: 'a', data: '2026-12-01', gasto: 200 },
    { linhaId: 'a', data: '2026-12-06', gasto: 300 },
    { linhaId: 'a', data: '2026-12-07', gasto: 999 }, // dia de referência: parcial
    { linhaId: 'b', data: '2026-12-02', gasto: 50 },
  ];
  const g = gastoNoMes(aloc, '2026-12', '2026-12-07');
  assert.equal(g.get('a'), 500);
  assert.equal(g.get('b'), 50);
  assert.equal(gastoNoMes(aloc, '', '2026-12-07').size, 0);
});

// Cliente com uma campanha de 15/11 a 15/01 (atravessa meses) e uma só de novembro.
const linha = (id, plataforma, inicio, fim, investimento, dias) => ({
  id, flightId: 'f', aba: 'F', plataforma, produto: id, praca: 'RECIFE', codigoRaw: '', codigosTurma: [],
  inicio, fim, dias, investimento, diariaPlan: Math.round(investimento / dias),
});
const W = {
  clienteId: 'c', cliente: 'Cliente', planoAtivo: 'p', config: {}, decisoes: {}, justificativas: {}, notas: [],
  planos: [{ id: 'p', flights: [{ id: 'f', aba: 'F', inicio: '2026-11-01', fim: '2027-01-15', linhaIds: ['longa', 'nov'] }],
    linhas: [linha('longa', 'META ADS', '2026-11-15', '2027-01-15', 6200000, 62), linha('nov', 'GOOGLE ADS', '2026-11-01', '2026-11-30', 300000, 30)], avisos: [] }],
  vinculos: { 'META ADS|x|camp|camp': { linhas: ['longa'] }, 'GOOGLE ADS|y|g|g': { linhas: ['nov'] } },
  realizado: [
    { data: '2026-11-20', plataforma: 'META ADS', contaId: 'x', campanhaId: 'camp', conjuntoId: 'camp', gasto: 100000, dataExtracao: '2026-12-07T07:00:00-03:00' },
    { data: '2026-12-05', plataforma: 'META ADS', contaId: 'x', campanhaId: 'camp', conjuntoId: 'camp', gasto: 120000, dataExtracao: '2026-12-07T07:00:00-03:00' },
    { data: '2026-12-06', plataforma: 'META ADS', contaId: 'x', campanhaId: 'camp', conjuntoId: 'camp', gasto: 110000, dataExtracao: '2026-12-07T07:00:00-03:00' },
    { data: '2026-11-10', plataforma: 'GOOGLE ADS', contaId: 'y', campanhaId: 'g', conjuntoId: 'g', gasto: 9000, dataExtracao: '2026-12-07T07:00:00-03:00' },
  ],
};

test('filtro de mês no painel: só contas com linhas no mês; o ritmo segue a linha inteira', () => {
  const sem = contasDoCliente(W, '2026-12-07');
  const dez = contasDoCliente(W, '2026-12-07', { mes: '2026-12' });
  assert.deepEqual(sem.map((c) => c.plataforma), ['GOOGLE ADS', 'META ADS']);
  assert.deepEqual(dez.map((c) => c.plataforma), ['META ADS']); // a linha só de novembro sai
  const meta = dez[0];
  const metaSem = sem.find((c) => c.plataforma === 'META ADS');
  assert.equal(meta.indice, metaSem.indice); // filtro não muda o cálculo do ritmo
  assert.equal(meta.gasto, 330000); // usado = linha inteira (novembro + dezembro)
  assert.equal(meta.gastoMes, 230000); // gasto no mês = só dezembro
  assert.equal(metaSem.gastoMes, null);
});

test('filtro de mês na visão do cliente: linhas, flights e gasto do mês', () => {
  const dez = contextoCliente(W, '2026-12-07', { mes: '2026-12' });
  assert.deepEqual(dez.metricasTodas.length, 2);
  assert.deepEqual(dez.metricas.map((m) => m.linhaId), ['longa']);
  assert.equal(dez.gastoMes.get('longa'), 230000);
  const nov = contextoCliente(W, '2026-12-07', { mes: '2026-11' });
  assert.deepEqual(nov.metricas.map((m) => m.linhaId).sort(), ['longa', 'nov']);
  assert.equal(nov.gastoMes.get('longa'), 100000);
  assert.equal(nov.gastoMes.get('nov'), 9000);
});
