import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opcoesDeCliente, aplicarEscolhaDeCliente, chaveNome } from '../src/core/clientes.js';

const WS = { 'colegio-damas': { clienteId: 'colegio-damas', cliente: 'Colegio Damas' } };
const PLANO = { id: 'x', cliente: 'Colégio Damas - Recife', clienteId: 'colegio-damas-recife', arquivo: 'plano_damas.xlsx', linhas: [] };

test('nome do cliente comparado sem acento, espaço, pontuação e maiúscula', () => {
  assert.equal(chaveNome('Colégio  Damas'), chaveNome('COLEGIO-DAMAS'));
  assert.notEqual(chaveNome('Betania'), chaveNome('Betania Kids'));
});

test('caixa de seleção: clientes do monitor, nomes da base sem repetir e sugestão pelo nome', () => {
  const o = opcoesDeCliente('colegio damas', Object.values(WS), ['Colegio Damas', 'Pitu']);
  assert.deepEqual(o.existentes, [{ valor: 'ws:colegio-damas', rotulo: 'Colegio Damas' }]);
  assert.deepEqual(o.base, [{ valor: 'base:Pitu', rotulo: 'Pitu' }]); // Colegio Damas já é cliente do monitor
  assert.equal(o.sugestao, 'ws:colegio-damas');
  assert.equal(opcoesDeCliente('PITU', [], ['Pitu']).sugestao, 'base:Pitu');
  assert.equal(opcoesDeCliente('Colégio Damas - Recife', [], ['Colegio Damas']).sugestao, 'planilha'); // nome fora do padrão: escolhe à mão
});

test('escolha do cliente renomeia o plano e, se vier da base de custo, liga o gasto automático', () => {
  const daBase = aplicarEscolhaDeCliente(PLANO, 'base:Colegio Damas');
  assert.equal(daBase.plano.cliente, 'Colegio Damas');
  assert.equal(daBase.plano.clienteId, 'colegio-damas');
  assert.equal(daBase.plano.clienteNaPlanilha, 'Colégio Damas - Recife');
  assert.deepEqual(daBase.fontesAuto, ['Colegio Damas']);
  const existente = aplicarEscolhaDeCliente(PLANO, 'ws:colegio-damas', { workspaces: WS });
  assert.equal(existente.plano.clienteId, 'colegio-damas');
  assert.equal(existente.fontesAuto, undefined);
  assert.equal(aplicarEscolhaDeCliente(PLANO, 'planilha').plano.clienteId, 'colegio-damas-recife');
  assert.equal(aplicarEscolhaDeCliente(PLANO, 'novo', { nomeNovo: 'Damas Recife' }).plano.clienteId, 'damas-recife');
  assert.ok(aplicarEscolhaDeCliente(PLANO, 'novo', { nomeNovo: ' ' }).erro);
  assert.ok(aplicarEscolhaDeCliente(PLANO, 'ws:nao-existe', { workspaces: WS }).erro);
});
