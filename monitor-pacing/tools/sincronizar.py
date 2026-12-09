"""Atualiza a base de custo do Monitor de Pacing a partir do PostgreSQL da Ampla.

Lê a view "MIDIA_DADOS".vw_custo_campanhas (só SELECT, sessão somente leitura, SSL obrigatório)
e grava, dentro de monitor-pacing/:
  - dados/realizado-auto.js       (o monitor lê ao abrir index.html)
  - dist/dados/realizado-auto.js  (o mesmo arquivo, para quem abre dist/monitor-pacing.html)
  - dados/csv/<cliente>.csv       (no contrato de dados, para upload manual se precisar)
  - dados/sincronizar.log         (registro de cada execução)

A pasta dados/ tem custo de clientes e fica fora do Git (.gitignore).

Credenciais: arquivo .env com PG_HOST, PG_PORT, PG_DBNAME, PG_USER e PG_PASSWORD. O script procura,
nesta ordem: --env <arquivo>, monitor-pacing/.env, a pasta consultas_midia ao lado do repositório e
~/consultas_midia/.env. A senha nunca é impressa nem gravada no log.

Uso:  python tools/sincronizar.py            (ou clique duplo em tools/atualizar-dados.bat)
"""
import argparse
import csv
import json
import re
import sys
import unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

RAIZ = Path(__file__).resolve().parent.parent          # monitor-pacing/
VIEW = '"MIDIA_DADOS".vw_custo_campanhas'
try:
    FUSO = ZoneInfo("America/Sao_Paulo")
except Exception:  # Windows sem a tabela de fusos (pacote tzdata): Brasília é UTC−3 o ano todo
    FUSO = timezone(timedelta(hours=-3), "America/Sao_Paulo")
COLUNAS = ["data", "plataforma", "conta_id", "conta_nome", "campanha_id", "campanha_nome",
           "conjunto_id", "conjunto_nome", "gasto", "data_extracao"]
SQL = (
    "SELECT CAST(data AS date)::text AS data, plataforma, cliente, campaign_name, SUM(custo)::text AS custo"
    f" FROM {VIEW} GROUP BY 1, 2, 3, 4 ORDER BY 3, 1, 2, 4"
)


# ------------------------------------------------------------------ credenciais
# Pastas da pasta de usuário onde costuma ficar a consultas_midia (Windows em português e em inglês).
PASTAS_DO_USUARIO = ["", "Documents", "Documentos", "Desktop", "Área de Trabalho", "Videos", "Vídeos",
                     "Downloads", "OneDrive", "OneDrive - Ampla"]


def candidatos_env(raiz=RAIZ, casa=None):
    """Onde procurar o .env, nesta ordem: a pasta do monitor, uma pasta consultas_midia nas pastas
    acima dela e, por fim, uma consultas_midia em até 4 níveis dentro das pastas comuns do usuário."""
    casa = Path.home() if casa is None else casa
    yield raiz / ".env"
    for acima in list(raiz.parents)[:4]:
        yield acima / "consultas_midia" / ".env"
    for nome in PASTAS_DO_USUARIO:
        base = casa / nome if nome else casa
        if not base.is_dir():
            continue
        for nivel in range(0, 4):
            yield from sorted(base.glob("/".join(["*"] * nivel + ["consultas_midia", ".env"])))


def achar_env(explicito=None, raiz=RAIZ, casa=None):
    if explicito:
        return Path(explicito)
    for c in candidatos_env(raiz, casa):
        if c.is_file():
            return c
    sys.exit("Não encontrei o arquivo .env da pasta consultas_midia. Copie o .env para a pasta do monitor "
             f"({raiz}) e rode de novo.")


def ler_env(arquivo):
    env = {}
    for linha in arquivo.read_text(encoding="utf-8").splitlines():
        linha = linha.strip()
        if linha and not linha.startswith("#") and "=" in linha:
            k, v = linha.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    faltando = [k for k in ("PG_HOST", "PG_PORT", "PG_DBNAME", "PG_USER", "PG_PASSWORD") if not env.get(k)]
    if faltando == ["PG_PASSWORD"]:
        sys.exit(f"A senha ainda não está no {arquivo}. Abra o arquivo, cole a senha depois de PG_PASSWORD= e salve.")
    if faltando:
        sys.exit(f"Faltam no {arquivo}: {', '.join(faltando)}.")
    return env


# ------------------------------------------------------------------ banco (só leitura)
def ler_view(env):
    import psycopg2
    try:
        conn = psycopg2.connect(host=env["PG_HOST"], port=int(env["PG_PORT"]), dbname=env["PG_DBNAME"],
                                user=env["PG_USER"], password=env["PG_PASSWORD"], sslmode="require",
                                connect_timeout=20, application_name="monitor_pacing_sincronizar")
    except psycopg2.OperationalError as e:
        sys.exit(f"Não consegui conectar ao banco: {str(e).strip().splitlines()[0]}")
    try:
        conn.set_session(readonly=True, autocommit=True)
        with conn.cursor() as cur:
            cur.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
            cur.execute("SET statement_timeout = '300s'")
            cur.execute(SQL)
            return [{"data": d, "plataforma": p, "cliente": c, "campanha": cp, "custo": v} for d, p, c, cp, v in cur.fetchall()]
    except psycopg2.Error as e:
        sys.exit(f"O banco recusou a consulta: {str(e).strip().splitlines()[0]}")
    finally:
        conn.close()


# ------------------------------------------------------------------ pacote do monitor
def montar_pacote(linhas, gerado_em):
    """Formato lido por src/core/auto.js (lerPacoteAuto), com textos indexados.
    A view não tem conjunto nem ID de conta: conta = "cliente · plataforma"; conjunto = campanha."""
    textos, indice = [], {}

    def t(valor):
        s = "" if valor is None else str(valor).strip()
        if s not in indice:
            indice[s] = len(textos)
            textos.append(s)
        return indice[s]

    clientes, descartadas = {}, 0
    for l in linhas:
        cliente = (l["cliente"] or "").strip()
        try:
            custo = float(l["custo"])
        except (TypeError, ValueError):
            custo = None
        if not cliente or custo is None or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(l["data"] or "")):
            descartadas += 1
            continue
        plataforma = (l["plataforma"] or "").strip()
        campanha = t(l["campanha"])
        clientes.setdefault(cliente, []).append([
            l["data"], t(plataforma), t(f"{cliente} · {plataforma}"), t(cliente),
            campanha, campanha, campanha, campanha, round(custo, 2), t(gerado_em),
        ])
    pacote = {"versao": 1, "origem": VIEW, "geradoEm": gerado_em, "colunas": COLUNAS,
              "textosIndexados": True, "textos": textos, "clientes": clientes}
    return pacote, descartadas


def chave_nome(s):
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", s)


def conferir(linhas, pacote, descartadas, hoje):
    """Avisos que não devem passar em silêncio (regra do time: dado estranho é avisado)."""
    avisos = []
    if descartadas:
        avisos.append(f"{descartadas} linha(s) sem data, sem cliente ou com custo inválido ficaram de fora.")
    datas = sorted({l["data"] for l in linhas if l.get("data")})
    if datas:
        ultima = date.fromisoformat(datas[-1])
        if (hoje - ultima).days > 2:
            avisos.append(f"A última data da base é {ultima:%d/%m/%Y}: a view parece desatualizada.")
    grupos = {}
    for nome in pacote["clientes"]:
        grupos.setdefault(chave_nome(nome), []).append(nome)
    for nomes in grupos.values():
        if len(nomes) > 1:
            avisos.append(f"Cliente escrito de jeitos diferentes na base: {' / '.join(sorted(nomes))}.")
    for nome, regs in pacote["clientes"].items():
        if regs and all(r[8] == 0 for r in regs):
            avisos.append(f"{nome}: todas as linhas com custo zerado.")
    return avisos, datas


def brl(v):
    return "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def gravar(pacote, raiz):
    conteudo = (f"// Gerado por tools/sincronizar.py a partir de {VIEW}. Não editar à mão.\n"
                f"globalThis.AMPLA_REALIZADO_AUTO = {json.dumps(pacote, ensure_ascii=False, separators=(',', ':'))};\n")
    destinos = [raiz / "dados" / "realizado-auto.js", raiz / "dist" / "dados" / "realizado-auto.js"]
    for d in destinos:
        d.parent.mkdir(parents=True, exist_ok=True)
        d.write_text(conteudo, encoding="utf-8")
    pasta_csv = raiz / "dados" / "csv"
    pasta_csv.mkdir(parents=True, exist_ok=True)
    textos = pacote["textos"]
    for nome, regs in pacote["clientes"].items():
        arquivo = pasta_csv / (re.sub(r'[\\/:*?"<>|]+', "_", nome).strip() + ".csv")
        with arquivo.open("w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(COLUNAS)
            for r in regs:
                w.writerow([r[0], *(textos[i] for i in r[1:8]), f"{r[8]:.2f}", textos[r[9]]])
    return destinos


def main():
    a = argparse.ArgumentParser(description="Atualiza a base de custo do Monitor de Pacing.")
    a.add_argument("--env", help="caminho do arquivo .env (opcional)")
    args = a.parse_args()

    agora = datetime.now(FUSO)
    arquivo_env = achar_env(args.env)
    print(f"Credenciais: {arquivo_env}")
    env = ler_env(arquivo_env)
    linhas = ler_view(env)
    pacote, descartadas = montar_pacote(linhas, agora.isoformat(timespec="seconds"))
    destinos = gravar(pacote, RAIZ)
    avisos, datas = conferir(linhas, pacote, descartadas, agora.date())

    total = sum(r[8] for regs in pacote["clientes"].values() for r in regs)
    resumo = [
        f"{agora:%d/%m/%Y %H:%M} · base de custo atualizada",
        f"{len(pacote['clientes'])} cliente(s), {sum(len(v) for v in pacote['clientes'].values())} linha(s), "
        f"custo total {brl(total)}",
    ]
    if datas:
        resumo.append(f"Período: {date.fromisoformat(datas[0]):%d/%m/%Y} a {date.fromisoformat(datas[-1]):%d/%m/%Y}")
    resumo += [f"AVISO: {x}" for x in avisos]
    resumo.append(f"Arquivo do monitor: {destinos[0]}")
    texto = "\n".join(resumo)
    print(texto)
    with (RAIZ / "dados" / "sincronizar.log").open("a", encoding="utf-8") as log:
        log.write(texto + "\n\n")


if __name__ == "__main__":
    try:
        main()
    except SystemExit as e:
        # falha também vai para o log, para a execução agendada não falhar em silêncio
        if isinstance(e.code, str):
            (RAIZ / "dados").mkdir(exist_ok=True)
            with (RAIZ / "dados" / "sincronizar.log").open("a", encoding="utf-8") as log:
                log.write(f"{datetime.now(FUSO):%d/%m/%Y %H:%M} · FALHOU: {e.code}\n\n")
        raise
