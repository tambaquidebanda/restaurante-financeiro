#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Backup dos DADOS do Supabase (projeto compartilhado financeiro + estoque).

- Le TODAS as tabelas pela API REST (service_role), paginando de 1000 em 1000.
- Salva um arquivo .json.gz por tabela, dentro de uma pasta com a data.
- Copia a pasta para os destinos de nuvem que existirem na maquina.
- Guarda os 12 backups mais recentes (apaga os mais antigos).

NAO cobre estrutura/funcoes/RLS (isso fica no backup nativo do Supabase,
painel -> Database -> Backups) nem os arquivos .sql do repositorio.

A chave de servico NUNCA fica neste arquivo. Ela vem de:
  1) variavel de ambiente SUPABASE_SERVICE_KEY, ou
  2) arquivo ~/.supabase_service_key

Uso:
  python3 backup_supabase.py            # faz backup agora
  python3 backup_supabase.py --auto     # so faz se o ultimo tiver mais de 6 dias
"""

import glob
import gzip
import io
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

SUPABASE_URL = "https://pwmpqdaaogrrdlqxcqev.supabase.co"
PAGINA = 1000
TENTATIVAS = 3
MANTER = 12          # quantos backups guardar
DIAS_AUTO = 6        # no modo --auto, so roda se o ultimo tiver mais que isso

HOME = os.path.expanduser("~")

# Destino principal: pasta simples na raiz do usuario.
# (de proposito NAO e ~/Documents: pastas protegidas do macOS bloqueiam
#  processos em segundo plano sem "Acesso total ao disco")
DESTINO_LOCAL = os.path.join(HOME, "Backups-Supabase")

PASTA_NUVEM = "Backups-Supabase"


def destinos_nuvem():
    """Pastas de nuvem que EXISTEM nesta maquina.

    Google Drive so aparece se o app estiver instalado e conectado; iCloud
    Drive, se estiver ligado. O backup nunca falha por falta de nuvem: ele
    avisa e fica so na pasta local.
    """
    achados = []
    for padrao in (
        os.path.join(HOME, "Library", "CloudStorage", "GoogleDrive-*", "Meu Drive"),
        os.path.join(HOME, "Library", "CloudStorage", "GoogleDrive-*", "My Drive"),
        os.path.join(HOME, "Library", "Mobile Documents", "com~apple~CloudDocs"),
    ):
        for raiz in sorted(glob.glob(padrao)):
            if os.path.isdir(raiz):
                achados.append(os.path.join(raiz, PASTA_NUVEM))
    return achados


def log(msg):
    print("%s  %s" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), msg),
          flush=True)


def avisar(titulo, texto):
    """Mostra um aviso na tela do Mac. Serve para a falha NAO passar batida:
    rodando em segundo plano, ninguem le o arquivo de log."""
    try:
        subprocess.run(
            ["/usr/bin/osascript", "-e",
             'display notification %s with title %s'
             % (json.dumps(texto), json.dumps(titulo))],
            timeout=20, capture_output=True,
        )
    except Exception:                               # noqa: BLE001
        pass        # aviso na tela e um extra; nunca derruba o backup


def ler_chave():
    chave = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
    if chave:
        return chave
    caminho = os.path.join(HOME, ".supabase_service_key")
    if os.path.exists(caminho):
        with open(caminho, "r") as f:
            chave = f.read().strip()
    if not chave:
        raise SystemExit(
            "ERRO: chave de servico nao encontrada. Defina SUPABASE_SERVICE_KEY "
            "ou crie o arquivo ~/.supabase_service_key"
        )
    return chave


def pedir(url, chave, timeout=120):
    req = urllib.request.Request(url, headers={
        "apikey": chave,
        "Authorization": "Bearer " + chave,
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
    })
    erro_final = None
    for tentativa in range(1, TENTATIVAS + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                dados = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    dados = gzip.GzipFile(fileobj=io.BytesIO(dados)).read()
                return json.loads(dados.decode("utf-8"))
        except Exception as e:                      # noqa: BLE001
            erro_final = e
            if tentativa < TENTATIVAS:
                time.sleep(2 * tentativa)
    raise erro_final


def listar_tabelas(chave):
    """Lista as tabelas do proprio Supabase (OpenAPI), sem hardcode.

    Devolve {tabela: [colunas da chave primaria]}. A chave primaria e usada
    para ordenar a paginacao: sem ordem estavel, paginar de 1000 em 1000
    pode repetir ou perder linha.
    """
    doc = pedir(SUPABASE_URL + "/rest/v1/", chave)
    tabelas = {}
    for nome, definicao in doc.get("definitions", {}).items():
        # views (vw_*) sao calculadas a partir das tabelas: nao precisam backup
        if nome.startswith("vw_"):
            continue
        pks = [col for col, info in definicao.get("properties", {}).items()
               if "<pk/>" in (info.get("description") or "")]
        tabelas[nome] = pks
    return dict(sorted(tabelas.items()))


def baixar_tabela(tabela, pks, chave):
    """Baixa a tabela inteira, paginando, ordenada pela chave primaria."""
    base = "%s/rest/v1/%s?select=*" % (SUPABASE_URL, tabela)
    if pks:
        ordem = "&order=" + ",".join("%s.asc" % c for c in pks)
    else:
        ordem = "&order=id.asc"
    linhas = []
    offset = 0
    while True:
        url = "%s%s&limit=%d&offset=%d" % (base, ordem, PAGINA, offset)
        try:
            lote = pedir(url, chave)
        except urllib.error.HTTPError as e:
            if e.code == 400 and ordem:
                ordem = ""          # sem chave primaria: segue sem ordenar
                continue
            raise
        if not isinstance(lote, list):
            raise RuntimeError("resposta inesperada: %r" % (lote,)[:200])
        linhas.extend(lote)
        if len(lote) < PAGINA:
            break
        offset += PAGINA
    return linhas, bool(ordem)


def backup_recente(pasta, dias):
    """True se ja existe backup com menos de `dias` dias."""
    if not os.path.isdir(pasta):
        return False
    limite = datetime.now() - timedelta(days=dias)
    for nome in os.listdir(pasta):
        caminho = os.path.join(pasta, nome)
        if nome.startswith("backup_") and os.path.isdir(caminho):
            # sem manifesto.json o backup nao terminou: nao vale como recente
            if not os.path.exists(os.path.join(caminho, "manifesto.json")):
                continue
            if datetime.fromtimestamp(os.path.getmtime(caminho)) > limite:
                return nome
    return False


def podar(pasta, manter):
    if not os.path.isdir(pasta):
        return
    nomes = sorted(n for n in os.listdir(pasta)
                   if n.startswith("backup_") and os.path.isdir(os.path.join(pasta, n)))
    for nome in nomes[:-manter] if len(nomes) > manter else []:
        shutil.rmtree(os.path.join(pasta, nome), ignore_errors=True)
        log("apagado backup antigo: %s" % nome)


def main():
    auto = "--auto" in sys.argv
    chave = ler_chave()

    os.makedirs(DESTINO_LOCAL, exist_ok=True)

    if auto:
        recente = backup_recente(DESTINO_LOCAL, DIAS_AUTO)
        if recente:
            log("modo --auto: ja existe backup recente (%s). Nada a fazer." % recente)
            return 0

    marca = datetime.now().strftime("%Y-%m-%d_%H%M")
    log("=== BACKUP SUPABASE %s ===" % marca)

    # a lista de tabelas vem ANTES de criar a pasta: se a conexao ou a chave
    # estiverem erradas, nao fica uma pasta vazia para tras (pasta vazia
    # contaria como "backup recente" e travaria o --auto por 6 dias)
    tabelas = listar_tabelas(chave)
    log("%d tabelas a copiar" % len(tabelas))

    pasta = os.path.join(DESTINO_LOCAL, "backup_" + marca)
    os.makedirs(pasta, exist_ok=True)
    log("pasta: %s" % pasta)

    manifesto = {
        "gerado_em": datetime.now(timezone.utc).isoformat(),
        "supabase_url": SUPABASE_URL,
        "formato": "um arquivo .json.gz por tabela (lista de linhas)",
        "cobre": "dados (linhas). NAO cobre estrutura/funcoes/RLS.",
        "tabelas": {},
        "erros": {},
    }
    total = 0
    for tabela, pks in tabelas.items():
        try:
            linhas, ordenada = baixar_tabela(tabela, pks, chave)
            destino = os.path.join(pasta, tabela + ".json.gz")
            with gzip.open(destino, "wt", encoding="utf-8") as f:
                json.dump(linhas, f, ensure_ascii=False)
            manifesto["tabelas"][tabela] = {
                "linhas": len(linhas),
                "bytes_gz": os.path.getsize(destino),
                "paginacao_ordenada": ordenada,
                "chave_primaria": pks,
            }
            total += len(linhas)
            log("  ok  %-42s %7d linhas" % (tabela, len(linhas)))
        except Exception as e:                      # noqa: BLE001
            manifesto["erros"][tabela] = "%s: %s" % (type(e).__name__, e)
            log("  ERRO %-42s %s" % (tabela, e))

    manifesto["total_linhas"] = total
    with open(os.path.join(pasta, "manifesto.json"), "w", encoding="utf-8") as f:
        json.dump(manifesto, f, ensure_ascii=False, indent=2)

    tamanho = sum(os.path.getsize(os.path.join(pasta, n)) for n in os.listdir(pasta))
    log("total: %d tabelas, %d linhas, %.1f MB, %d erro(s)"
        % (len(manifesto["tabelas"]), total, tamanho / 1048576.0,
           len(manifesto["erros"])))

    # copias na nuvem (so nos destinos que existem nesta maquina)
    copias = 0
    for raiz in destinos_nuvem():
        try:
            os.makedirs(raiz, exist_ok=True)
            alvo = os.path.join(raiz, os.path.basename(pasta))
            if os.path.isdir(alvo):
                shutil.rmtree(alvo)
            shutil.copytree(pasta, alvo)
            podar(raiz, MANTER)
            copias += 1
            log("copia na nuvem: %s" % alvo)
        except Exception as e:                      # noqa: BLE001
            log("ERRO ao copiar para %s -> %s: %s" % (raiz, type(e).__name__, e))

    if copias == 0:
        log("AVISO: nenhuma pasta de nuvem encontrada. O backup ficou SO nesta "
            "maquina (%s)." % DESTINO_LOCAL)
        avisar("Backup do banco: so nesta maquina",
               "Nenhuma nuvem (Google Drive/iCloud) encontrada. O backup de hoje "
               "ficou somente no Mac.")

    podar(DESTINO_LOCAL, MANTER)

    if manifesto["erros"]:
        log("TERMINOU COM ERRO em %d tabela(s)." % len(manifesto["erros"]))
        avisar("Backup do banco falhou",
               "%d tabela(s) com erro. Veja ~/Library/Logs/backup-supabase.log"
               % len(manifesto["erros"]))
        return 1
    log("FIM OK")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except BaseException as erro:                   # noqa: BLE001
        log("FALHA GERAL: %s: %s" % (type(erro).__name__, erro))
        avisar("Backup do banco falhou",
               "%s. Veja ~/Library/Logs/backup-supabase.log" % type(erro).__name__)
        raise
