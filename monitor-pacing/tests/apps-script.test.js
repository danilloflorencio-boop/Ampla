import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { lerPacoteAuto } from '../src/core/auto.js';

// O Apps Script (tools/apps-script/Sincronizar.gs) roda no Google; aqui só a parte pura dele:
// o pacote que ele grava precisa ser lido pelo monitor do mesmo jeito que o do sincronizar.py.
const codigo = readFileSync(fileURLToPath(new URL('../tools/apps-script/Sincronizar.gs', import.meta.url)), 'utf8');
const gs = vm.createContext({});
vm.runInContext(codigo, gs);

const EXT = '2026-12-09T06:00:04-03:00';
const LINHAS = [
  { data: '2026-12-07', plataforma: 'Google', cliente: 'Colegio Damas', campanha: 'DAMAS_PESQUISA', custo: '460.64' },
  { data: '2026-12-08', plataforma: 'Google', cliente: 'Colegio Damas', campanha: 'DAMAS_PESQUISA', custo: '15.765' },
  { data: '2026-12-08', plataforma: 'Meta', cliente: 'Baterias Moura', campanha: 'MOURA_ESTACIONARIAS', custo: '256.79' },
  { data: null, plataforma: 'Meta', cliente: 'Sem data', campanha: 'X', custo: '1' },
  { data: '2026-12-08', plataforma: 'Meta', cliente: '', campanha: 'X', custo: '1' },
  { data: '2026-12-08', plataforma: 'Meta', cliente: 'Custo inválido', campanha: 'X', custo: 'abc' },
];

test('Apps Script: o pacote gravado no Drive é lido pelo monitor como o do sincronizar.py', () => {
  const pacote = JSON.parse(JSON.stringify(gs.montarPacote_(LINHAS, EXT)));
  assert.equal(pacote.origem, '"MIDIA_DADOS".vw_custo_campanhas');
  assert.deepEqual(Object.keys(pacote.clientes).sort(), ['Baterias Moura', 'Colegio Damas'], 'linhas sem data, sem cliente ou com custo inválido ficam de fora');
  const auto = lerPacoteAuto(pacote);
  assert.equal(auto.geradoEm, EXT);
  const damas = auto.clientes.get('Colegio Damas');
  assert.equal(damas.length, 2);
  assert.equal(damas[0].plataforma, 'GOOGLE ADS');
  assert.equal(damas[0].gasto, 46064, 'gasto em centavos');
  assert.equal(damas[1].gasto, 1577, 'custo com mais casas arredonda para centavos');
  assert.equal(damas[0].contaId, 'Colegio Damas · Google');
  assert.equal(damas[0].campanhaId, 'DAMAS_PESQUISA');
  assert.equal(damas[0].conjuntoId, 'DAMAS_PESQUISA', 'sem conjunto na view: o vínculo fica na campanha');
  assert.equal(damas[0].dataExtracao, EXT);
  assert.equal(auto.clientes.get('Baterias Moura')[0].plataforma, 'META ADS');
});

test('Apps Script: só lê a view do custo, em modo somente leitura, e a senha não fica no código', () => {
  assert.match(codigo, /SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY/);
  assert.match(codigo, /setReadOnly\(true\)/);
  assert.match(codigo, /sslmode=require/);
  const sqls = [...codigo.matchAll(/'(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT)\b/gi)].map((m) => m[1].toUpperCase());
  assert.deepEqual([...new Set(sqls)], ['SELECT'], 'nenhum comando que altere o banco');
  assert.equal([...codigo.matchAll(/FROM ' \+ VIEW/g)].length, 1, 'uma consulta, na view');
  assert.doesNotMatch(codigo, /PG_PASSWORD\s*=\s*['"]/, 'senha só nas Propriedades do script');
});
