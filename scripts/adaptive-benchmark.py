"""SNOOP offline component comparison, using the fixed 300-scenario workbook.

Usage from repo root: python scripts/adaptive-benchmark.py [<source.xlsx>] <output-dir>
Use full Git history (actions/checkout fetch-depth: 0), Python 3.12+ with
openpyxl==3.1.5, Node 24, project deps, js-tiktoken@1.0.21 available via NODE_PATH.
The embedded original is the default when only the output directory is passed.
The runner uses no installs, .env, provider, paid calls or database. Never
write to the source file or turn partial observations into release passes.
"""
from collections import Counter
import hashlib
import json
from math import ceil
import os
from pathlib import Path
import statistics
import subprocess
import sys
import tarfile
import tempfile

import openpyxl as xl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
PIN = "f032c351371e335d9820b251a53ecaf3b471b6d4"
DIGEST = "2af8e1ae79f3b17fe1b0676e9b69bb08db1f6870461b9067f3c37ef64af4cccc"
ENGINES = ("A", "F", "S")
KINDS = ("local", "fast", "reason", "expert", "managed","blocked")
TIMEOUT = 90


def read_book(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("Atteso il foglio originale del 17/12/2026, senza modifiche.")
    book = xl.load_workbook(path)
    cases = list(book["Casi"].values)[4:]
    continuity = list(book["Continuità"].values)[4:]
    assert [r[0] for r in cases] == [f"S{i:03}" for i in range(1, 301)]
    assert Counter(r[1] for r in cases) == {"IT": 100, "ES": 100, "EN": 100}
    assert Counter(r[2] for r in cases) == {"S": 120, "C": 180} and len(continuity) == 20
    return book, cases, continuity


def benchmark(cases, continuity):
    # Extract the pinned source only. The child cannot inherit credentials.
    env = {k: os.environ[k] for k in ("PATH", "NODE_PATH") if k in os.environ}
    work = ROOT / ".sandbox"
    work.mkdir(exist_ok=True)
    data = json.dumps(dict(cases=cases, continuity=continuity))
    check = subprocess.run(["git", "cat-file", "-e", PIN + "^{commit}"], cwd=ROOT, env=env)
    if check.returncode:
        raise RuntimeError("Manca il commit pubblicato. Usare un checkout completo (fetch-depth 0).")
    cmd = ["git", "archive", "--format=tar", PIN, "src/lib"]
    with tempfile.TemporaryDirectory(dir=work) as baseline:
        with subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=subprocess.PIPE) as archive:
            with tarfile.open(fileobj=archive.stdout, mode="r|") as tf:
                tf.extractall(baseline, filter="data")
            if archive.wait():
                raise RuntimeError("Baseline Git non disponibile.")
        result = subprocess.run(
            ["node", "scripts/adaptive-benchmark.mjs", baseline], cwd=ROOT, env=env,
            input=data, text=True, timeout=TIMEOUT, stdout=subprocess.PIPE, check=True,
        )
    payload = json.loads(result.stdout)
    rows = sorted(payload["output"], key=lambda r: (r["i"], r["id"]))
    assert len(rows) == 900
    assert {(r["i"], r["id"]) for r in rows} == {
        (i, engine) for i in range(1, 301) for engine in ENGINES
    }
    return rows, payload["startupTokens"], payload["follow"], payload["holdout"], payload["conversation"]


def mean(data):
    return round(statistics.mean(data), 4) if data else None


def p95(data):
    return round(sorted(data)[ceil(len(data) * .95) - 1], 6) if data else None


def metrics(rows, cases, startup):
    result = {}
    for engine in ENGINES:
        rs = [r for r in rows if r["id"] == engine]
        obs = [o for r in rs for o in r["observations"] if o["transcript"]]
        ms = [o["ms"] for o in obs]
        simple = [o["ms"] for r in rs if cases[r["i"] - 1][2] == "S"
                  for o in r["observations"] if o["transcript"]]
        models = {}
        for kind in KINDS:
            group = [o for o in obs if o["model"] == kind]
            tokens = [o["size"] for o in group if o["size"] is not None]
            models[kind] = dict(count=len(group), meanTokens=mean(tokens),
                                p95Tokens=p95(tokens), maxTokens=max(tokens, default=None))
        assert sum(m["count"] for m in models.values()) == len(obs)
        result[engine] = dict(
            startupTokens=startup if engine == "A" else 0,
            turns=len(obs), zeroInput=sum(not o["transcript"] for r in rs for o in r["observations"]),
            scenarios=len(rs), models=models, simpleP95ms=p95(simple),
            allP95ms=p95(ms), allMedianMs=statistics.median(ms),
            meanRequestTokens=mean([o["size"] for o in obs if o["size"] is not None]),
        )
    return result


NAVY, TEAL, INK = "10213A", "007570", "19334B"
GREEN, RED, BLUE, PALE = "D9F3E8", "FDE5E1", "E5EDF3", "F0F6F8"


def sheet(book, title, caption, notes, headers, widths, rows, position, freeze="B5"):
    ws = book.create_sheet(title=title, index=position)
    ws.sheet_view.showGridLines = False
    ws.sheet_view.zoomScale = 85
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.sheet_properties.tabColor = TEAL
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:4"
    ws.freeze_panes = freeze
    widths = list(widths)
    for i, width in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = width
    for ri, text in enumerate(["SNOOP   /   " + caption, notes], 1):
        ws.merge_cells(start_row=ri, end_row=ri, start_column=1, end_column=len(headers))
        cell = ws.cell(ri, 1, text)
        cell.font = Font(name="Calibri", bold=ri == 1, size=17 if ri == 1 else 11,
                         color="FFFFFF" if ri == 1 else INK)
        cell.fill = PatternFill("solid", fgColor=NAVY if ri == 1 else BLUE)
        cell.alignment = Alignment(vertical="center", wrap_text=True, indent=1)
        ws.row_dimensions[ri].height = 36 if ri == 1 else 50
    ws.row_dimensions[3].height = 6
    for ri, items in enumerate([headers, *rows], 4):
        assert len(items) == len(headers) == len(widths)
        lines = 1
        for ci, value in enumerate(items, 1):
            cell = ws.cell(ri, ci, value)
            if isinstance(value, str):
                cell.data_type = "s"
            cell.font = Font(name="Calibri", size=11, color="FFFFFF" if ri == 4 else INK,
                             bold=(ri == 4 or ci == 1))
            cell.alignment = Alignment(wrap_text=True, vertical="center", indent=1)
            bg = TEAL if ri == 4 else GREEN if value == "OK" else RED if value == "KO" else (
                PALE if ri % 2 == 0 else "FFFFFF")
            cell.fill = PatternFill("solid", fgColor=bg)
            if isinstance(value, float):
                cell.number_format = "0.000000" if "ms" in headers[ci-1] else "0.000"
            lines = max(lines, sum(ceil(len(x) / max(4, widths[ci - 1] - 5))
                                   for x in str(value).splitlines()))
        ws.row_dimensions[ri].height = min(390, max(42, 17 * lines + 12))
    ws.auto_filter.ref = f"A4:{get_column_letter(len(headers))}{ws.max_row}"


def js(value):
    return value if isinstance(value, str) else json.dumps(
        value, ensure_ascii=False, separators=(",", ":"))


def route(o):
    if not o["transcript"]:
        return "∅"
    if o["model"] == "blocked":
        return o["reply"]
    if o["model"] != "local":
        return o["model"]
    return js(o["calls"]) if o["calls"] else o["reply"] or "locale senza proposta"


def make_report(book, cases, continuity, rows, stats, follow, version, holdout, conversation):
    info = [
        ("Fase", "900 osservazioni offline su 300 scenari. Nessuna prova integrale con provider, microfono, dispositivo o transazione. Celle Esiti e Tracce originali vuote intenzionalmente. Un OK è circoscritto alla singola proprietà controllata."),
        ("Legenda motori", "A corrisponde a P del foglio originale, ossia la configurazione pubblicata. F e S sono i nuovi pianificatori. La lettera A di queste prove segue la richiesta di implementazione. Nel foglio Esiti originario la colonna A indicava invece il cloud separato."),
        ("Baseline A", PIN + " • estratta da Git. SessionBridge.observe sul testo, configurazione iniziale admin e selezione lingua. L’inferenza remota gestita è assente. Nessuna risposta simulata. MODELLO equivale a decisione rimandata al provider."),
        ("Candidati F e S", version + " • planTurn con la stessa trascrizione e decisione locale, prima di rete e budget. I dati del modulo sono sintetici. Nessun aggiornamento dello schermo viene presunto da un’intenzione. Nessun risultato del DB viene inserito nel contesto."),
        ("Fissazione degli ingressi", "SHA-256 " + DIGEST + " • orologio logico del pianificatore al 17/12/26 ore 12 di Madrid. Le parentesi quadre sono rimosse dalla voce. Gli eventi reali restano da riprodurre. Le istruzioni senza testo esercitano solo l’ingresso vuoto."),
        ("Parità del confronto", "Ogni scenario riparte dalla lingua del caso o dalla lingua esplicitamente indicata. Ordine dei tre motori ruotato per ID. Stessa sequenza testuale. I candidati usano lo stato del proprio pianificatore. L’assenza di tool remoti può modificare i turni successivi."),
        ("Misura locale", "P95 al rango superiore di performance.now() per turno non vuoto. A osserva solo la lingua, F e S pianificano. Esclusi avvio, rete, serializzazione, conteggio token, prove di componente e output. Una passata, variabilità CPU. Nessun confronto di velocità della conversazione."),
        ("Token", "Stima ripetibile o200k_base. A solo avvio (prompt e strumenti), nessun costo per turno osservato. F/S intero JSON del primo invio selezionato, zero per piano locale. Nessun conteggio fatturato, ulteriore passaggio, STT, TTS, output o ragionamento misurato."),
        ("Criteri", "Solo Casi contiene il criterio integrale originale. Le prove isolate usano anche argomenti strutturati annotati, estranei all’ingresso del modello. KO richiede revisione. MODELLO e N/D restano senza punteggio. Il benchmark completo richiede tre ripetizioni, dispositivi e ricevute."),
        ("Verifiche aggiuntive", "Dopo lo sviluppo sono state aggiunte 24 formulazioni di navigazione e una sequenza continua di 24 turni in tre lingue. Sono escluse dai 300. Il campione principale è stato usato anche per correggere difetti. Non costituisce una stima indipendente della qualità."),
        ("Sessione supplementare", "I 20 passi originali sono fuori dai 300. Il passo 6 è un evento manuale. I restanti 19 turni testuali sono elaborati nella stessa istanza per motore. La prova non attesta la conservazione nel DOM o il recupero della connessione."),
    ]
    detail, turns, groups = [], [], {}
    for r in rows:
        key, lang, difficulty, group, _, text, criterion = cases[r["i"] - 1]
        id_ = r["id"]
        obs = r["observations"]
        chk = r["result"]
        if chk:
            groups.setdefault(chk["what"], {e: Counter() for e in ENGINES})[id_][chk["status"]] += 1
        elapsed = sum(o["ms"] for o in obs if o["transcript"])
        detail.append([key,id_,lang,difficulty,group,text,criterion,chk["what"] if chk else None,
                       chk["status"] if chk else "N/D",chk["source"] if chk else None,
                       js(chk["expected"]) if chk else None,js(chk["actual"]) if chk else None,
                       " → ".join(o["model"] if o["transcript"] else "∅" for o in obs),
                       elapsed if elapsed else None, "Incompleto"])
        for t, o in enumerate(obs, 1):
            turns.append([key,id_,t,o["transcript"] or "∅",o["locale"],o["model"] if o["transcript"] else "∅",
                          route(o), o["schema"] if o["transcript"] else None,
                          o["size"] if o["transcript"] else None,o["ms"] if o["transcript"] else None, " · ".join(c.get("code",c["type"]) for c in o["checks"])])
    by_component = []
    observed = {"OK", "KO"}
    comparable = [i for i in range(0, len(rows), 3)
                  if all(r["result"] and r["result"]["status"] in observed for r in rows[i:i+3])]
    for offset, engine in enumerate(ENGINES):
        statuses = Counter((r["result"] or {}).get("status", "N/D") for r in rows if r["id"] == engine)
        common = sum(rows[i+offset]["result"]["status"] == "OK" for i in comparable)
        variant_counts = Counter(r["score"] for r in holdout if r["id"] == engine)
        info.append((engine + " • risultati",
                     f'{common}/{len(comparable)} proprietà confrontabili in tutti e tre i motori. '
                     f'Sui 300 casi, {statuses["OK"]} OK isolati, {statuses["KO"]} KO isolati, '
                     f'{statuses["MODELLO"]} rinviati al modello e {statuses["N/D"]} senza verifica puntuale. '
                     f'Varianti extra di navigazione, {variant_counts["OK"]}/24 OK locali e '
                     f'{variant_counts["MODELLO"]} rinvii.'))
    sheet(book, "Lettura", "Confronto tecnico dei componenti", "Ricerca del 17 dicembre 2026   /   Risultati parziali. Nessun punteggio di idoneità commerciale.", ["Voce","Interpretazione"], [32,110], info, 0)
    for group,counts in groups.items():
        total = sum(counts["A"].values())
        for id_, c in counts.items():
            n = c["OK"]+c["KO"]
            delta = None if counts["A"]["MODELLO"] or c["MODELLO"] else (
                100*(c["OK"] - counts["A"]["OK"])/total)
            by_component.append([group,id_,total,c["OK"],c["KO"],c["MODELLO"],
                                 100*c["OK"]/n if n else None,delta])
    sheet(book, "Componenti", "Misure parziali per categoria", "Percentuale su OK + KO, senza i rinvii. Delta in punti percentuali soltanto a parità di copertura completa. Nessun valore è un esito integrale o una misura del modello.", ["Componente","Motore","Prove","OK","KO","Rinvii al modello","% OK verificabili","Delta vs A (pp)"], [35,14,12,10,10,17,20,20], by_component, 1)
    summary = []
    for engine, data in stats.items():
        for model, detail_ in data["models"].items():
            if not detail_["count"]:
                continue
            summary.append([engine,model,detail_["count"],data["turns"],data["zeroInput"],
                            data["startupTokens"],detail_["meanTokens"],detail_["p95Tokens"],
                            data["meanRequestTokens"], data["simpleP95ms"], data["allP95ms"]])
    sheet(book, "Instradamento", "Composizione osservata prima dei vincoli runtime", "Si contano turni testuali, non scenari. Il primo invio è serializzato senza trasmetterlo. Medie complessive e P95 sono ripetuti per motore. Sono escluse le righe prive di parlato.", ["Motore","Percorso","Turni del percorso","Turni motore","Ingressi vuoti","Token avvio","Media token percorso","P95 token percorso","Media token motore","P95 ms semplici","P95 ms tutti"], [12,16,16,15,14,14,18,18,18,18,18], summary, 2)
    sheet(book, "900 osservazioni", "300 scenari con tre configurazioni", "Filtrare per lingua, categoria, stato e motore. La decisione locale è riportata anche se il criterio finale richiede un provider, una sorgente audio, l’interfaccia o una transazione. I criteri originali rimangono invariati.", ["ID","Motore","Lingua","Tipo","Categoria","Frase ed eventi","Criterio integrale","Prova parziale","Esito prova","Ingresso di componente","Atteso parziale","Ottenuto parziale","Piano","ms locali","Esito integrale"], [11,12,12,9,24,44,43,23,16,37,29,30,27,17,17], detail, 3,"C5")
    sheet(book, "Turni", "Tracce testuali individuali", "Input sintetici. ∅ indica assenza di testo. Le proposte non sono ricevute di esecuzione. Uno strumento annunciato non implica autorizzazione effettiva.", ["ID","Motore","Turno","Testo","Lingua scelta","Percorso","Piano o rinvio","Schemi","Token JSON","ms locali","Verifica locale"], [11,12,10,47,14,16,58,14,14,18,24], turns, 4,"C5")
    long = []
    for i, text, target in continuity:
        for record in follow:
            o=record["turns"][i-1]
            long.append([i,record["id"],text,target,o["locale"] if o else None,
                         route(o) if o else "Evento manuale non iniettato",o["ms"] if o else None])
    sheet(book,"Sessione","Sequenza senza azzeramento del pianificatore","Nessun segnale, DOM o recupero di rete simulato. Osservazioni supplementari, escluse dai costi per turno e dalle percentuali.",["Passo","Motore","Ingresso","Invariante originale","Lingua","Piano o rinvio","ms locali"],[12,12,44,38,12,55,18],long,5)
    extras = [[r["lang"],r["text"],r["target"],r["id"],r.get("chosen"),r["score"]] for r in holdout]
    sheet(book, "Varianti", "24 formulazioni ulteriori", "Copertura di navigazione locale. OK significa proposta autorizzata corretta. MODELLO indica che il percorso richiede una decisione remota non richiesta in questa prova. Nessun aggiornamento dello schermo viene presunto.", ["Lingua","Frase","Atteso","Motore","Proposto","Prova"], [12,50,24,12,24,18], extras, 6)
    long = [[i, r["id"],o["transcript"],o["locale"],route(o),o["ms"]]
            for r in conversation for i,o in enumerate(r["turns"],1)]
    sheet(book,"24 turni","Dialogo supplementare con modulo iniziale di iscrizione","Un’istanza per motore. Passaggio fra tre lingue. Nessuna risposta simulata. La versione A richiede una conferma del provider prima del successivo cambio di lingua. Le scelte non attestano un effetto sul modulo.", ["Passo","Motore","Ingresso","Lingua","Piano o rinvio","ms locali"],[12,12,44,12,55,18],long,7)
    book.active=0


def main():
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    source = Path(sys.argv[1]) if len(sys.argv)==3 else ROOT / "scripts/adaptive-benchmark-source.xlsx"
    dest = Path(sys.argv[-1])
    dest.mkdir(exist_ok=True, parents=True)
    output = dest / "SNOOP-Benchmark-esiti.xlsx"
    if source.resolve() == output.resolve():
        raise ValueError("Non sovrascrivere l'originale.")
    book, cases, continuity = read_book(source)
    rows, startup, follow, holdout, conversation = benchmark(cases, continuity)
    stats = metrics(rows, cases, startup)
    fingerprint = hashlib.sha256()
    for path in sorted((ROOT / "src/lib").rglob("*.ts")):
        fingerprint.update(str(path.relative_to(ROOT)).encode())
        fingerprint.update(path.read_bytes())
    version = "SHA-256 src/lib/*.ts ricorsivo " + fingerprint.hexdigest()
    make_report(book, cases, continuity, rows, stats, follow, version, holdout, conversation)
    book.save(output)
    check = xl.load_workbook(output)
    assert list(check["Casi"].values)[4:] == cases
    assert check["900 osservazioni"].max_row == 904
    assert check["Varianti"].max_row == check["24 turni"].max_row == 76
    assert check["Sessione"].max_row == 64
    assert all(v is None for r in list(check["Esiti"].values)[4:] for v in r[4:])
    assert not any(c.data_type=="e" for s in check for row in s for c in row)
    (dest / "SNOOP-Benchmark-metrics.json").write_text(json.dumps(stats, indent=2))
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
