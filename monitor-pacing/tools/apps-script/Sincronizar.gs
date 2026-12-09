/**
 * Monitor de Pacing · Ampla — atualização diária da base de custo, no Google Apps Script.
 *
 * Todo dia, sem depender de nenhum computador ligado, este script:
 *   1. conecta no PostgreSQL da Ampla em modo somente leitura (SSL obrigatório);
 *   2. lê a view "MIDIA_DADOS".vw_custo_campanhas (só SELECT, só esta view);
 *   3. grava "Monitor de Pacing/dados/realizado-auto.js" no Google Drive, no formato que o
 *      monitor (src/core/auto.js) lê ao abrir. É o mesmo arquivo que o consultas_midia/sincronizar.py gerava.
 *
 * As credenciais ficam nas "Propriedades do script" (Configurações do projeto), nunca no código:
 *   PG_HOST, PG_PORT, PG_DBNAME, PG_USER, PG_PASSWORD
 * Opcionais: PASTA_ID (ID da pasta "Monitor de Pacing", se houver mais de uma com esse nome),
 *            HORA (hora do dia para rodar, padrão 6), DESDE (AAAA-MM-DD: só traz custo a partir dessa data).
 *
 * Como usar (uma vez): cole este arquivo num projeto novo em script.google.com, preencha as
 * propriedades e rode a função "configurar". Ela testa tudo, grava os dados pela primeira vez e
 * agenda a execução diária. Se uma execução falhar, chega um e-mail para você com o motivo.
 */

var VIEW = '"MIDIA_DADOS".vw_custo_campanhas';
var NOME_PASTA = 'Monitor de Pacing';
var NOME_DADOS = 'dados';
var NOME_ARQUIVO = 'realizado-auto.js';
var FUSO = 'America/Sao_Paulo';
var COLUNAS = ['data', 'plataforma', 'conta_id', 'conta_nome', 'campanha_id', 'campanha_nome', 'conjunto_id', 'conjunto_nome', 'gasto', 'data_extracao'];

/** Rode uma vez: confere as propriedades, testa a conexão, grava os dados e agenda o dia a dia. */
function configurar() {
  var p = propriedades_();
  var resultado = sincronizar();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(t);
  });
  var hora = Number(p.HORA || 6);
  ScriptApp.newTrigger('sincronizar').timeBased().everyDays(1).atHour(hora).inTimezone(FUSO).create();
  Logger.log('Pronto. A base será atualizada todo dia por volta das %sh (horário de Brasília). %s', hora, resultado);
}

/** Atualização diária (é a função que o agendamento chama). */
function sincronizar() {
  try {
    var p = propriedades_();
    var linhas = lerView_(p);
    var geradoEm = Utilities.formatDate(new Date(), FUSO, "yyyy-MM-dd'T'HH:mm:ssXXX");
    var pacote = montarPacote_(linhas, geradoEm);
    var conteudo = '// Gerado pelo Apps Script "Monitor de Pacing" a partir de ' + VIEW + '. Não editar à mão.\n'
      + 'globalThis.AMPLA_REALIZADO_AUTO = ' + JSON.stringify(pacote) + ';\n';
    var arquivo = gravarNoDrive_(p, conteudo);
    var resumo = linhas.length + ' linha(s) de ' + Object.keys(pacote.clientes).length + ' cliente(s), gravadas em ' + arquivo.getUrl();
    Logger.log(resumo);
    return resumo;
  } catch (e) {
    avisarFalha_(e);
    throw e;
  }
}

function propriedades_() {
  var p = PropertiesService.getScriptProperties().getProperties();
  var faltando = ['PG_HOST', 'PG_PORT', 'PG_DBNAME', 'PG_USER', 'PG_PASSWORD'].filter(function (k) { return !p[k]; });
  if (faltando.length) throw new Error('Faltam nas Propriedades do script: ' + faltando.join(', ') + '.');
  return p;
}

/** Conexão somente leitura. Tenta as duas formas de SSL que o driver PostgreSQL aceita. */
function conectar_(p) {
  var base = 'jdbc:postgresql://' + p.PG_HOST + ':' + p.PG_PORT + '/' + p.PG_DBNAME;
  var urls = [base + '?sslmode=require', base + '?ssl=true&sslfactory=org.postgresql.ssl.NonValidatingFactory'];
  var ultimoErro = null;
  for (var i = 0; i < urls.length; i++) {
    try {
      var conn = Jdbc.getConnection(urls[i], p.PG_USER, p.PG_PASSWORD);
      conn.setReadOnly(true);
      var st = conn.createStatement();
      st.execute('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
      st.close();
      return conn;
    } catch (e) {
      ultimoErro = e; // a mensagem do driver não traz a senha
    }
  }
  throw new Error('Não consegui conectar ao banco: ' + String(ultimoErro && ultimoErro.message || ultimoErro).split('\n')[0]);
}

/** Lê a view já somada por dia × cliente × plataforma × campanha. */
function lerView_(p) {
  var desde = /^\d{4}-\d{2}-\d{2}$/.test(p.DESDE || '') ? p.DESDE : '';
  var sql = 'SELECT CAST(data AS date)::text AS data, plataforma, cliente, campaign_name, SUM(custo)::text AS custo'
    + ' FROM ' + VIEW
    + (desde ? " WHERE CAST(data AS date) >= DATE '" + desde + "'" : '')
    + ' GROUP BY 1, 2, 3, 4 ORDER BY 3, 1, 2, 4';
  var conn = conectar_(p);
  try {
    var st = conn.createStatement();
    st.setQueryTimeout(240);
    var rs = st.executeQuery(sql);
    var linhas = [];
    while (rs.next()) {
      linhas.push({ data: rs.getString(1), plataforma: rs.getString(2), cliente: rs.getString(3), campanha: rs.getString(4), custo: rs.getString(5) });
    }
    rs.close();
    st.close();
    return linhas;
  } finally {
    conn.close();
  }
}

/**
 * Monta o pacote no formato do monitor (src/core/auto.js · lerPacoteAuto), com textos indexados.
 * A view não tem conjunto nem ID de conta: conta = "cliente · plataforma"; conjunto = campanha.
 * Linhas sem data, sem cliente ou com custo inválido ficam de fora.
 */
function montarPacote_(linhas, geradoEm) {
  var textos = [];
  var indice = {};
  var t = function (valor) {
    var s = String(valor == null ? '' : valor).trim();
    if (!(s in indice)) { indice[s] = textos.length; textos.push(s); }
    return indice[s];
  };
  var clientes = {};
  linhas.forEach(function (l) {
    var cliente = String(l.cliente == null ? '' : l.cliente).trim();
    var custo = Number(l.custo);
    if (!cliente || !/^\d{4}-\d{2}-\d{2}$/.test(String(l.data || '')) || !isFinite(custo)) return;
    var plataforma = String(l.plataforma == null ? '' : l.plataforma).trim();
    var campanha = t(l.campanha);
    var conta = t(cliente + ' · ' + plataforma);
    (clientes[cliente] = clientes[cliente] || []).push([
      l.data, t(plataforma), conta, t(cliente), campanha, campanha, campanha, campanha,
      Math.round(custo * 100) / 100, t(geradoEm),
    ]);
  });
  return { versao: 1, origem: VIEW, geradoEm: geradoEm, colunas: COLUNAS, textosIndexados: true, textos: textos, clientes: clientes };
}

/** Grava (ou substitui) dados/realizado-auto.js dentro da pasta "Monitor de Pacing". */
function gravarNoDrive_(p, conteudo) {
  var pasta = p.PASTA_ID ? DriveApp.getFolderById(p.PASTA_ID) : primeiraOuNova_(DriveApp.getRootFolder(), NOME_PASTA);
  var dados = primeiraOuNova_(pasta, NOME_DADOS);
  var existentes = dados.getFilesByName(NOME_ARQUIVO);
  if (existentes.hasNext()) {
    var arquivo = existentes.next();
    arquivo.setContent(conteudo);
    return arquivo;
  }
  return dados.createFile(NOME_ARQUIVO, conteudo, 'application/javascript');
}

function primeiraOuNova_(pai, nome) {
  var achadas = pai.getFoldersByName(nome);
  return achadas.hasNext() ? achadas.next() : pai.createFolder(nome);
}

/** E-mail para quem é dono do script, com o motivo da falha (nunca com a senha). */
function avisarFalha_(e) {
  try {
    var para = Session.getEffectiveUser().getEmail();
    if (!para) return;
    MailApp.sendEmail(para, 'Monitor de Pacing: a base de custo não atualizou hoje',
      'A atualização automática da base de custo falhou em '
      + Utilities.formatDate(new Date(), FUSO, 'dd/MM/yyyy HH:mm') + '.\n\nMotivo: '
      + String(e && e.message || e).split('\n')[0]
      + '\n\nO monitor continua abrindo com os dados da última atualização. '
      + 'Se o motivo for a senha, atualize PG_PASSWORD nas Propriedades do script e rode "sincronizar".');
  } catch (ignorado) { /* sem e-mail, a falha continua no registro de execuções */ }
}
