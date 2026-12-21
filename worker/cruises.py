# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright==1.66.1"]
# ///
"""Worker de cruzeiro: JSON no stdin, JSON no stdout. Linhas MSC e Costa (a Costa com preço por cabine). Portado de passagens/cruzeiro.py.
Entrada: {"lines":["msc","costa"],"ports":["ITJ","CBU"],"month":"2027-02","guests":2}. Nada é gravado em disco."""
import calendar, json, os, re, subprocess, sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import log, main  # noqa: E402

MESES = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
PORTOS = ("Santos", "Rio de Janeiro", "Ilhabela", "Ilha Grande", "Búzios", "Buenos Aires", "Montevidéu", "Punta del Este")
CABINES = ("Interna", "Vista para o mar", "Varanda", "Suíte")  # Yacht Club fica de fora: outra faixa de preço
CARD = re.compile(r"(\d+) NOITES.*?IDA E VOLTA DE:\s*([^,\n]+).*?VISITANDO:\s*([^\n]+)\n\s*(MSC [^\n]+?)\s*\n", re.S)
COSTA_DATA = re.compile(r"(Costa \w+) (\d{2})(?: (\w{3}))? - (\d{2}) (\w{3}) (\d{2}), (\d+) Dias", re.I)
MSC_BASE = "https://www.msccruzeiros.com.br"
COSTA_BASE = "https://www.costacruzeiros.com"
MSC_PORTOS = ("ITJ", "CBU", "PNG", "SSZ", "RIO")  # embarques da MSC no Sul/Sudeste (conferido no site, temporada 26/27)
COSTA_PORTOS = {"ITJ": "ITJ", "CBU": "CAM", "SSZ": "SSZ", "RIO": "RIO"}  # nosso código → o da Costa; SFS e PNG ela não usa
COSTA_CABINES = {"I": "Interna", "O": "Vista para o mar", "B": "Varanda", "S": "Suíte"}  # Room.TypeId → nome da MSC
# shortcut: cabeçalhos fixos que o próprio site manda; se a Costa trocar o agencyid, as cabines somem e fica o "A partir de"
COSTA_API = {"agencyid": "12401966", "country": "BR", "locale": "pt_BR", "brand": "costa",
             "content-type": "application/json", "accept": "application/json"}


class Parcial(RuntimeError):
    """Linha que leu só parte: as opções lidas entram, mas a linha fica fora de lines_ok (nada vira "esgotou")."""
    def __init__(self, msg: str, options: list):
        super().__init__(msg)
        self.options = options


def parse_brl(s: str) -> int:
    return int(re.sub(r"\D", "", s))


def _mes(s: str) -> int:
    return MESES.index(s.lower()) + 1


def costa_bloco(texto: str, cid: str, month: str) -> dict | None:
    """Um cruzeiro da lista da Costa, se embarcar em `month` (AAAA-MM). A lista só dá o 'a partir de'."""
    s = re.sub(r"\s+", " ", texto)
    d, p = COSTA_DATA.search(s), re.search(r"Preço por pessoa a partir de R\$ ?([\d.]+)", s)
    if not d or not p:
        return None
    navio, ini, m_ini, fim, m_fim, yy, dias = d.groups()
    try:
        mf = _mes(m_fim)
        mi = _mes(m_ini) if m_ini else mf
    except ValueError:
        return None
    ano_fim = 2000 + int(yy)
    ano_ini = ano_fim - 1 if mi > mf else ano_fim
    embark, disembark = date(ano_ini, mi, int(ini)), date(ano_fim, mf, int(fim))
    if embark.strftime("%Y-%m") != month:
        return None
    link = f"{COSTA_BASE}/cruises/{cid.split('_')[1]}/{cid.split('_')[0]}.html" if "_" in cid else ""
    return {"line": "costa", "ship": navio, "nights": int(dias) - 1, "itinerary": " · ".join(x for x in PORTOS if x in s),
            "cabin": "A partir de", "embark": embark.isoformat(), "disembark": disembark.isoformat(),
            "price_pp": int(p.group(1).replace(".", "")), "link": link, "sold_out": False}


def msc_datas(texto: str, month: str) -> list[tuple[int, int]]:
    """(dia de embarque, preço por pessoa) do painel de datas aberto, só do mês pedido."""
    ab = MESES[int(month[5:7]) - 1]
    i = texto.find("MSC Yacht Club")
    painel = texto[i:] if i >= 0 else texto  # o painel é o fim do card
    rx = re.compile(rf"(\d{{2}}) {ab} ‘\d{{2}}\s+\S+\s+\d{{2}} \w{{3}} ‘\d{{2}}\s+(?:MELHOR PREÇO\s+)?R\$ ([\d.]+)", re.I)
    return [(int(d), parse_brl(v)) for d, v in rx.findall(painel)]


MAR = "Navegação"


def msc_ports(gql: dict) -> list:
    """Paradas dia a dia do GraphQL de itinerário da MSC (o que o "Ver Roteiro" carrega). Formato estranho: []."""
    try:
        days = gql["data"]["itinerary"]["content"]["days"]
        nome = lambda d: re.sub(r"\s*\(.*?\)", "", d["name"].split(",")[0]).strip()  # "Santos (São Paulo), Brasil" → "Santos"
        return [{"name": MAR if d["isSeaDay"] else nome(d), "day": i} for i, d in enumerate(days, 1)]
    except (KeyError, TypeError, AttributeError):
        return []


def costa_roteiros(body: dict) -> dict:
    """{cruiseId: paradas} da resposta "recentlyviewed" que monta os tiles da Costa; dia sem porto vira Navegação."""
    out = {}
    for t in body.get("itineraryTiles") or []:
        try:
            ps, prev = [], 0
            for x in t["portsList"]:
                d = int(x["dayIndicator"])
                ps += [{"name": MAR, "day": n} for n in range(prev + 1, d)] if prev else []
                ps.append({"name": x["portName"].split("|")[0].strip(), "day": d})
                prev = d
            out[t["cruiseId"]] = ps
        except (KeyError, TypeError, ValueError):
            out[t.get("cruiseId", "")] = []
    return out


def costa_vics(body: dict) -> dict:
    """{cruiseId: virtualItineraryCode} da mesma resposta dos tiles: é a chave do preço por cabine."""
    return {t["cruiseId"]: t["virtualItineraryCode"] for t in body.get("itineraryTiles") or []
            if t.get("cruiseId") and t.get("virtualItineraryCode")}


def costa_cabines(body, guests: int) -> dict:
    """{código do cruzeiro: {cabine: preço por pessoa}} do CruiseCategoriesBestPrice (Price é da cabine inteira).
    Sem tarifa pedida, a Costa devolve a melhor de cada tipo; a suíte só existe na tarifa tudo incluído."""
    out = {}
    for c in (body.get("Cruise") or [] if isinstance(body, dict) else []):
        try:
            if cab := COSTA_CABINES.get(c["Room"]["TypeId"]):
                out.setdefault(c["Code"], {})[cab] = round(float(c["PriceInfo"]["Price"]) / guests)
        except (KeyError, TypeError, ValueError):
            continue
    return out


def costa_cid(o: dict) -> str:
    """".../cruises/ITJ07A18/DI07270206.html" → "DI07270206_ITJ07A18" (o id do tile); link genérico → ""."""
    m = re.search(r"/cruises/(\w+)/(\w+)\.html$", o.get("link") or "")
    return f"{m.group(2)}_{m.group(1)}" if m else ""


def costa_expandir(options: list, cabines: dict) -> list:
    """Troca o "A partir de" de cada saída pelas cabines dela; saída sem cabines fica como veio."""
    out = []
    for o in options:
        cabs = cabines.get(costa_cid(o).split("_")[0])
        if not cabs:
            out.append(o)
            continue
        out += [opt({**o, "cabin": cab, "price_pp": cabs[cab]}) for cab in CABINES if cab in cabs]
    return out


COSTA_FETCH = """async ([b, h]) => {
  const c = new AbortController(); setTimeout(() => c.abort(), 10000);
  const r = await fetch('/api/v2/costaservices/CruiseCategoriesBestPrice', {method: 'POST', headers: h, body: JSON.stringify(b), signal: c.signal});
  return r.ok ? r.json() : null;
}"""


def costa_precos(pg, options: list, vics: dict, n: int) -> dict:
    """Uma requisição por roteiro (não por saída), em sequência; roteiro que falhar só fica sem cabines."""
    out = {}
    for vic in dict.fromkeys(vics.get(costa_cid(o)) for o in options):
        if not vic:
            continue
        try:
            body = {"Cruise": {"Occupancy": "A" * n, "CostaClubCategory": "", "Itinerary": {"Code": vic}}}
            out.update(costa_cabines(pg.evaluate(COSTA_FETCH, [body, COSTA_API]), n))
        except Exception as e:
            log(f"costa: cabines de {vic} indisponíveis: {e!r}")
    return out


def opt(o: dict) -> dict:
    o["option_key"] = f"{o['line']}|{o['ship']}|{o['cabin']}|{o['embark']}"
    return o


def parse_input(raw: str) -> dict:
    try:
        d = json.loads(raw)
        assert isinstance(d, dict)
    except Exception:
        raise ValueError("Entrada inválida: esperado um objeto JSON.")
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", str(d.get("month", ""))):
        raise ValueError("Mês inválido (use AAAA-MM).")
    d["lines"] = [l for l in d.get("lines") or ["msc", "costa"] if l in ("msc", "costa")]
    if not d["lines"]:
        raise ValueError("Nenhuma linha de cruzeiro pedida (msc, costa).")
    d["ports"] = [str(p).upper() for p in d.get("ports") or ["ITJ", "CBU", "SFS", "PNG", "SSZ", "RIO"]]  # sem porto: todos
    d["guests"] = max(1, int(d.get("guests") or 2))
    return d


def _chromium_ready() -> None:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        if os.path.exists(p.chromium.executable_path):
            return
    print("preparando o navegador, só na primeira vez", file=sys.stderr)
    subprocess.run([sys.executable, "-m", "playwright", "install", "chromium"], check=True, stdout=sys.stderr)


TAB = "button.cabin-selection-tabs__button"
TAB_OFF = "div.cabin-selection-tabs__button-disabled"  # aba esgotada (conferido no site): div desabilitado, sem botão


def _ate(pg, cond, segundos=6):
    """Espera (em passos de 0,5 s) até cond() ficar verdadeiro; devolve se ficou."""
    for _ in range(int(segundos * 2)):
        if cond():
            return True
        pg.wait_for_timeout(500)
    return cond()


def msc_card(pg, card, month: str, emit) -> None:
    """Lê as cabines de um card com o painel aberto; emit(cabine, [(dia, preço)]) com [] = esgotada.
    Falha (raise) em vez de devolver resultado parcial: sem abas, ou aba clicada sem datas."""
    if not _ate(pg, lambda: card.locator(TAB).count() > 0, 10):
        if not card.locator(TAB_OFF).count():
            raise RuntimeError("MSC: abas de cabine não apareceram (site mudou ou lento)")
        for cab in CABINES:  # só abas desabilitadas, nenhum botão: card inteiro esgotado
            emit(cab, [])
        return
    ultimas = None
    for cab in CABINES:
        aba = card.locator(TAB, has_text=cab)
        if not aba.count():  # esgotada: o site mostra a aba desabilitada, sem botão
            emit(cab, [])
            continue
        antes = card.inner_text()
        aba.first.click()
        _ate(pg, lambda: card.inner_text() != antes)  # a aba já marcada não muda o painel
        rows = msc_datas(card.inner_text(), month)
        if not rows:  # uma nova tentativa antes de desistir
            aba.first.click()
            pg.wait_for_timeout(2500)
            rows = msc_datas(card.inner_text(), month)
        if rows and rows == ultimas:  # leitura velha da cabine anterior: tenta de novo
            aba.first.click()
            pg.wait_for_timeout(2500)
            rows = msc_datas(card.inner_text(), month)
        if not rows or rows == ultimas:
            raise RuntimeError(f"MSC: sem datas novas para a cabine {cab} (painel não atualizou?)")
        ultimas = rows
        emit(cab, rows)


def costa_paginas(pg, month: str, url: str, roteiros: dict | None = None) -> dict:
    """roteiros: {cruiseId: paradas} lidos das respostas da própria página. Varre todas as páginas da lista da Costa (a 1ª e cada uma clicada). Falha se a paginação parecer quebrada."""
    achou, pagina = {}, 1

    def tiles():  # leitura de uma vez: a lista re-renderiza e um tile lido um a um some no meio (timeout)
        return pg.eval_on_selector_all(".costa-itinerary-tile[data-cc-cruise-id]", "ts => ts.map(t => [t.dataset.ccCruiseId, t.innerText])")

    def ids():
        return [cid for cid, _ in tiles()]

    while pagina <= 40:
        lidos = tiles()
        atuais = [cid for cid, _ in lidos]
        for cid, texto in lidos:
            if c := costa_bloco(texto, cid, month):
                achou[c["ship"], c["embark"]] = opt({**c, "link": c["link"] or url, "ports": (roteiros or {}).get(cid, [])})
        prox = pg.locator("main a, main button").filter(has_text=re.compile(rf"^{pagina + 1}$"))
        if not prox.count():
            if pagina == 1 and len(atuais) >= 8:  # lista cheia sem paginação: não renderizou
                raise RuntimeError("Costa: a paginação não apareceu (resultado truncado)")
            break
        prox.first.click()
        if not _ate(pg, lambda: ids() not in ([], atuais), 12):
            raise RuntimeError(f"Costa: a página {pagina + 1} não carregou (resultado truncado)")
        pagina += 1
    return achou


def dedupe(options: list) -> list:
    """Uma opção por option_key; entre repetidas, a com preço ganha (esgotadas de cards repetidos colidem)."""
    por = {}
    for o in options:
        k = o["option_key"]
        if k not in por or (por[k]["price_pp"] is None and o["price_pp"] is not None):
            por[k] = o
    return list(por.values())


def msc_roteiro(pg, card) -> list:
    """Abre o "Ver Roteiro" do card (1 requisição, timeout curto), lê o dia a dia e fecha. Falhou: [], a checagem segue."""
    try:
        with pg.expect_response(lambda r: "itinerary/graphql" in r.url, timeout=10000) as resp:
            card.locator("button.description__itinerary-button:visible").first.click(timeout=5000)
        ports = msc_ports(resp.value.json())
        fechar = pg.locator("button.itinerary-modal__close:visible")
        fechar.first.click(timeout=3000) if fechar.count() else pg.keyboard.press("Escape")
        return ports
    except Exception as e:
        log(f"msc: roteiro indisponível: {e!r}")
        pg.keyboard.press("Escape")
        return []


def msc(p: dict) -> list:
    from playwright.sync_api import sync_playwright
    y, m = int(p["month"][:4]), int(p["month"][5:])
    last = calendar.monthrange(y, m)[1]
    portos = [x for x in p["ports"] if x in MSC_PORTOS]
    if not portos:  # nenhum porto onde a MSC embarca: a linha respondeu, só não tem nada
        return []
    url = (f"{MSC_BASE}/Search%20Result?departureDateFrom=01%2F{m:02d}%2F{y}&departureDateTo={last:02d}%2F{m:02d}%2F{y}"
           f"&passengers={p['guests']}%7C0%7C0%7C0&page={{}}&embkPort={'%2C'.join(portos)}")
    _chromium_ready()
    out = []
    with sync_playwright() as pw:
        b = pw.chromium.launch(headless=True)
        try:
            pg = b.new_page(locale="pt-BR", user_agent=UA)
            msc_paginas(pg, url, lambda u: msc_pagina(pg, u, y, m, p, out), out)
        finally:
            b.close()
    if not out:
        raise RuntimeError("MSC não devolveu nenhum cruzeiro (site mudou?)")
    return out


MSC_PAG = "[class*=pagination] a, [class*=pagination] button"
MSC_POR_PAGINA = 8  # shortcut: tamanho de página visto no site em 12/2026; se mudar, página cheia sem paginação vira Parcial


def msc_paginas(pg, url: str, ler, out: list) -> None:
    """Percorre as páginas da busca (url com {} no número). ler(url) lê uma e devolve quantos cards tinha.
    Só para quando sabe que acabou (página incompleta, ou paginação sem a próxima); senão Parcial com o que já leu."""
    for pagina in range(1, 11):
        try:
            n = ler(url.format(pagina))
        except Exception as e:
            if not out:
                raise
            raise Parcial(f"MSC: a página {pagina} falhou ({e.__class__.__name__}); ficaram só as anteriores", out) from e
        if n < MSC_POR_PAGINA:
            return
        pags = pg.locator(MSC_PAG)
        if not _ate(pg, lambda: pags.count() > 0, 10):
            raise Parcial("MSC: a paginação não apareceu (resultado talvez incompleto)", out)
        if not pags.filter(has_text=re.compile(rf"^{pagina + 1}$")).count():
            return
    raise Parcial("MSC: mais de 10 páginas (resultado incompleto)", out)


def msc_pagina(pg, url: str, y: int, m: int, p: dict, out: list) -> int:
    """Lê os cards de uma página da busca da MSC, acrescentando as opções em `out`; devolve quantos cards tinha."""
    pg.goto(url, wait_until="domcontentloaded", timeout=60000)
    pg.get_by_text("Por pessoa*").first.wait_for(timeout=60000)
    cards = pg.locator(".cruise-card")
    for i in range(cards.count()):
        card = cards.nth(i)
        mm = CARD.search(card.inner_text())
        if not mm:
            continue
        nights, ship = int(mm.group(1)), mm.group(4).strip()
        itin = " · ".join(c.split(",")[0].strip() for c in mm.group(3).split("•"))
        ids = card.evaluate("c => [...c.querySelectorAll('[data-id]')].map(e => e.dataset.id)")
        pid = {int(x[8:10]): x for x in ids if re.fullmatch(r"[A-Z]{2}\d{4}\d{4}\w*", x) and x[6:8] == f"{m:02d}"}
        card.locator("button.departure-dates__date-item").first.click()  # abre o painel de datas e cabines
        base = {"line": "msc", "ship": ship, "nights": nights, "itinerary": itin}
        n_antes = len(out)

        def emit(cab, rows, base=base, pid=pid):
            if not rows:
                out.append(opt({**base, "cabin": cab, "embark": "", "disembark": "", "price_pp": None, "link": url, "sold_out": True}))
            for d, v in rows:
                e = date(y, m, d)
                out.append(opt({**base, "cabin": cab, "embark": e.isoformat(), "disembark": (e + timedelta(base["nights"])).isoformat(),
                                "price_pp": v, "sold_out": False,
                                "link": f"{MSC_BASE}/Booking?CruiseID={pid[d]}" if d in pid else url}))
        msc_card(pg, card, p["month"], emit)
        ports = msc_roteiro(pg, card)
        for o in out[n_antes:]:
            o["ports"] = ports
    return cards.count()


def costa(p: dict) -> list:
    from playwright.sync_api import sync_playwright
    portos = [COSTA_PORTOS[x] for x in p["ports"] if x in COSTA_PORTOS]
    if not portos:  # nenhum porto onde a Costa embarca: a linha respondeu, só não tem nada
        return []
    n = p["guests"]
    url = (f"{COSTA_BASE}/cruises.html?page=1#occupancy_BRL_anonymous={'A' * n}&guestAges={','.join(['30'] * n)}"
           "&sameEmbarkDisembarkPort=true&group.sort=pricelow&{!tag=embarkTag}embarkPortCode=" + ",".join(portos))
    with sync_playwright() as pw:
        try:
            b = pw.chromium.launch(headless=True, channel="chrome")  # o Chromium do Playwright é barrado pela Costa
        except Exception as e:
            log(f"costa: chrome indisponível: {e!r}")
            raise RuntimeError("A Costa precisa do Google Chrome instalado")
        try:
            pg = b.new_page(locale="pt-BR", user_agent=UA)
            roteiros, vics = {}, {}

            def leu(r):  # os tiles vêm desta resposta: o roteiro sai sem requisição extra
                if "recentlyviewed" in r.url:
                    try:
                        body = r.json()
                        roteiros.update(costa_roteiros(body))
                        vics.update(costa_vics(body))
                    except Exception as e:
                        log(f"costa: roteiro ilegível: {e!r}")
            pg.on("response", leu)
            pg.goto(url, wait_until="commit", timeout=60000)
            # porto sem saída da Costa: a lista vem vazia com "Não existem resultados"
            pg.get_by_text("Preço por pessoa a partir de").or_(pg.get_by_text("Não existem resultados")).first.wait_for(timeout=60000)
            pg.wait_for_timeout(4000)
            recusar = pg.get_by_role("button", name=re.compile("Rejeitar todos", re.I))  # banner de cookies tapa a paginação
            if recusar.count():
                recusar.first.click()
            achou = list(costa_paginas(pg, p["month"], url, roteiros).values())
            achou = costa_expandir(achou, costa_precos(pg, achou, vics, n))
        finally:
            b.close()
    return achou  # mês sem saídas da Costa: lista vazia, a linha respondeu


def run(raw: str) -> dict:
    p = parse_input(raw)
    options, errors, ok = [], [], []
    for nome, f in (("msc", msc), ("costa", costa)):
        if nome not in p["lines"]:
            continue
        try:
            options += f(p)
            ok.append(nome)
        except Parcial as e:
            log(f"{nome}: {e!r}")
            options += e.options
            errors.append(str(e))
        except Exception as e:
            log(f"{nome}: {e!r}")
            errors.append(str(e) if str(e).startswith(("MSC", "A Costa")) else f"{nome}: {e}")
    if not ok and not options:  # só parcial: as opções lidas valem, sem nenhuma linha em lines_ok
        return {"ok": False, "error": " | ".join(errors)}
    return {"ok": True, "options": dedupe(options), "errors": errors, "lines_ok": ok}


if __name__ == "__main__":
    main(run)
