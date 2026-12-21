# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright==1.66.1"]
# ///
"""Worker de hospedagem: JSON no stdin, JSON no stdout. Fonte: Google Hotels (pt-BR, BRL) com o Chrome do sistema.
Entrada: {"place":"Palermo, Buenos Aires","checkin":"2027-04-21","checkout":"2027-04-28" | "period":{"from","to","nights"},
"near":"Farmasi Arena" (opcional),"adults":2,"children_ages":[7],"rooms":1,"min_rating":4.0,"types":["hotel","pousada","apartamento"]}. Nada é gravado em disco."""
import json, os, re, sys, time
from datetime import date, timedelta
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import log, main  # noqa: E402

BASE = "https://www.google.com"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
TYPES = ("hotel", "pousada", "apartamento")
MAX_SEARCHES = 6  # período: no máximo 6 datas de entrada por checagem
DETAILS = 6  # quantos hotéis (os mais baratos) abrem a página de preços pra listar os sites
BUDGET = 8 * 60  # segundos; o app mata o worker aos 10 min, então paramos antes e devolvemos o que já achamos
PASSADO = "O período já passou — edite as datas."
POUSADA = re.compile(r"(?i)\b(pousada|posada|hostel|hostal|albergue|guest ?house|b ?& ?b|bed and breakfast|pens[aã]o|inn)\b")
# Card do Google Hotels: cada hotel num bloco com um <h2>; sobe até o maior ancestral com só esse <h2>.
CARDS_JS = """() => [...document.querySelectorAll('h2')].map(h => {
  let c = h;
  while (c.parentElement && c.parentElement.querySelectorAll('h2').length === 1) c = c.parentElement;
  return {name: h.innerText, text: c.innerText, hrefs: [...c.querySelectorAll('a[href]')].map(a => a.getAttribute('href'))};
})"""


def parse_brl(s: str) -> int:
    return int(re.sub(r"\D", "", s))


def parse_input(raw: str) -> dict:
    try:
        d = json.loads(raw)
        assert isinstance(d, dict)
    except Exception:
        raise ValueError("Entrada inválida: esperado um objeto JSON.")
    if not str(d.get("place") or "").strip():
        raise ValueError("Campo obrigatório ausente: place.")
    try:
        if d.get("period"):
            per = d["period"]
            ini, fim, n = date.fromisoformat(per["from"]), date.fromisoformat(per["to"]), int(per["nights"])
            if not 1 <= n <= 30:
                raise ValueError("Noites de 1 a 30.")
            if ini + timedelta(n) > fim:
                raise ValueError("As noites precisam caber dentro do período.")
            d["period"] = {"from": ini.isoformat(), "to": fim.isoformat(), "nights": n}
        elif d.get("checkin") and d.get("checkout"):
            if date.fromisoformat(d["checkout"]) <= date.fromisoformat(d["checkin"]):
                raise ValueError("A saída precisa ser depois da entrada.")
        else:
            raise ValueError("Campo obrigatório ausente: checkin/checkout ou period.")
    except (KeyError, TypeError) as e:
        raise ValueError(f"Campo obrigatório ausente ou inválido: {e}.")
    except ValueError as e:
        if "isoformat" in str(e) or "Invalid" in str(e):
            raise ValueError("Data inválida (use AAAA-MM-DD).")
        raise
    d["near"] = str(d.get("near") or "").strip()
    d["adults"] = int(d.get("adults") or 2)
    if not 1 <= d["adults"] <= 8:
        raise ValueError("Adultos de 1 a 8.")
    ages = d.get("children_ages") or []
    if len(ages) > 6 or any(a is None or not 0 <= int(a) <= 17 for a in ages):
        raise ValueError("Cada criança precisa de idade (0 a 17), até 6 crianças.")
    d["children_ages"] = [int(a) for a in ages]
    d["rooms"] = min(max(1, int(d.get("rooms") or 1)), d["adults"])
    d["min_rating"] = float(d["min_rating"]) if d.get("min_rating") else None
    d["types"] = [t for t in d.get("types") or [] if t in TYPES]
    return d


def stays(p: dict, today: date | None = None) -> list[tuple[str, str]]:
    """(entrada, saída) a buscar, a partir de amanhã (o Google recusa data passada).
    Período: até MAX_SEARCHES entradas espalhadas por igual, da primeira à última possível."""
    amanha = (today or date.today()) + timedelta(1)
    if not p.get("period"):
        if date.fromisoformat(p["checkin"]) < amanha:
            raise ValueError(PASSADO)
        return [(p["checkin"], p["checkout"])]
    ini, fim, n = date.fromisoformat(p["period"]["from"]), date.fromisoformat(p["period"]["to"]), p["period"]["nights"]
    ini = max(ini, amanha)
    if ini + timedelta(n) > fim:
        raise ValueError(PASSADO)
    ultimas = (fim - ini).days - n  # última entrada que ainda cabe
    k = min(MAX_SEARCHES, ultimas + 1)
    offs = sorted({round(i * ultimas / (k - 1)) for i in range(k)}) if k > 1 else [0]
    return [((ini + timedelta(o)).isoformat(), (ini + timedelta(o + n)).isoformat()) for o in offs]


MESES = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")


def date_shown(campo: str, iso: str) -> bool:
    """O campo de entrada mostra "qua., 21 de abr." para 2027-04-21?"""
    return re.search(rf"\b0?{int(iso[8:10])} de {MESES[int(iso[5:7]) - 1]}", campo) is not None


def kind_of(name: str, text: str) -> str:
    if "ALUGUEL POR TEMPORADA" in text or "Aluguel por temporada" in text or re.search(r"(?m)^Apartamento$", text) or re.search(r"(?i)\bapart(amento|ment)?s?\b", name):
        return "apartamento"
    if POUSADA.search(name):
        return "pousada"
    return "hotel"


def parse_distance(text: str) -> float | None:
    """km em linha reta até o ponto de referência ("Farmasi Arena1,9 km de distância"); só existe na busca "perto de"."""
    m = re.search(r"(\d[\d.]*(?:,\d+)?)\s?(km|m) de distância", text)
    if not m:
        return None
    n = float(m.group(1).replace(".", "").replace(",", "."))
    return n if m.group(2) == "km" else n / 1000


def parse_card(name: str, text: str, hrefs: list[str]) -> dict | None:
    """Um hotel da lista do Google Hotels (texto do card). None = sem preço (sem quarto nessas datas) ou anúncio."""
    if name.startswith("Patrocinado") or "Patrocinado" in text.split("\n", 2)[0]:
        return None
    real = re.search(r"Comodidades de (.+?)(?:, um [^:]*?\.?:|:)", text)  # aluguel por temporada: o h2 é genérico
    if real and real.group(1).strip() != name.strip():
        name = real.group(1).strip()
    m = re.search(r"R\$\s?([\d.]+)", text)
    nota = re.search(r"(?m)^(\d,\d)(?:/5)?\s*$\n^\(([\d,]+(?:\s*mil)?)\)", text)
    estrelas = re.search(r"Hotel (\d) estrelas", text)
    prices = [h for h in hrefs if h.endswith("ZwcmljZXM")]  # aba "Preços" do hotel (ap=...prices em base64)
    link = (prices or [h for h in hrefs if h.startswith("/travel/")] or [""])[0]
    return {
        "name": re.sub(r"\s+", " ", name).strip(),
        "type": kind_of(name, text),
        "rating": float(nota.group(1).replace(",", ".")) if nota else None,
        "stars": int(estrelas.group(1)) if estrelas else None,
        "price_night": parse_brl(m.group(1)) if m else None,
        "distance_km": parse_distance(text),
        "link": BASE + link if link.startswith("/") else link,
    }


def parse_providers(text: str) -> list[dict]:
    """Sites e preços por noite da aba Preços de um hotel (entre "Todas as opções" e "Monitorar este hotel")."""
    i, j = text.find("Todas as opções"), text.find("Monitorar este hotel")
    if i < 0:
        return []
    bloco = text[i + len("Todas as opções"): j if j > i else None]
    out = []
    for parte in bloco.split("Acessar site")[:-1]:
        linhas = [l.strip(" ,·") for l in parte.strip().split("\n") if l.strip(" ,·")]
        preco = next((l for l in reversed(linhas) if re.fullmatch(r"R\$\s?[\d.]+", l)), None)
        if not linhas or not preco:
            continue
        nome = linhas[0]
        if len(linhas) > 1 and linhas[1] == "Site oficial":
            nome = "site do hotel"
        nota = next((l for l in linhas[1:] if l.startswith("Cancelamento gratuito")), None)
        out.append({"provider": nome, "price_night": parse_brl(preco), "note": nota})
    return sorted(out, key=lambda r: r["price_night"])


def keep(h: dict, p: dict) -> bool:
    """Nota e tipo valem pra todos; quem passa e está sem preço aparece como "sem quarto nessas datas"."""
    if p.get("min_rating") and (h["rating"] is None or h["rating"] < p["min_rating"]):
        return False
    return not p.get("types") or h["type"] in p["types"]


def option(h: dict, checkin: str, checkout: str) -> dict:
    n = (date.fromisoformat(checkout) - date.fromisoformat(checkin)).days
    pn = h["price_night"]
    return {**h, "checkin": checkin, "checkout": checkout, "nights": n, "price_pp": pn,
            "price_total": pn * n if pn is not None else None, "sold_out": pn is None, "rooms": h.get("rooms", []),
            "option_key": f"hotel|{h['name']}|{checkin}|{n}"}


def cheapest_per_hotel(found: list[dict]) -> list[dict]:
    """Uma opção por hotel: a de menor preço por noite entre as datas buscadas (sem preço só se nunca teve)."""
    por = {}
    for o in found:
        a = por.get(o["name"])
        if a is None or (o["price_pp"] is not None and (a["price_pp"] is None or o["price_pp"] < a["price_pp"])):
            por[o["name"]] = o
    return sorted(por.values(), key=lambda o: (o["price_pp"] is None, o["price_pp"] or 0, o["name"]))


# --- navegador ---

def _ate(pg, cond, segundos=8):
    for _ in range(int(segundos * 2)):
        if cond():
            return True
        pg.wait_for_timeout(500)
    return cond()


def _br(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}"


def set_guests(pg, adults: int, ages: list[int]) -> None:
    pg.locator('[aria-label^="Quantidade de pessoas"]').first.click()
    dlg = pg.locator('[role="dialog"]:visible').first
    dlg.wait_for(timeout=10000)

    def ajusta(rotulo, add, rem, alvo):
        for _ in range(12):
            atual = int(re.search(rf"{rotulo}\D*?(\d+)", dlg.inner_text()).group(1))
            if atual == alvo:
                return
            dlg.locator(f'button[aria-label="{add if atual < alvo else rem}"]').click()
            pg.wait_for_timeout(250)
        raise RuntimeError(f"Google Hotels: não consegui marcar {alvo} em {rotulo}")
    ajusta("Adultos", "Adicionar adulto", "Remover adulto", adults)
    ajusta("Crianças", "Adicionar criança", "Remover criança", len(ages))
    for i, idade in enumerate(ages):
        dlg.locator('[role="listbox"]').nth(i).click()
        pg.wait_for_timeout(300)
        rot = "0 - 1" if idade <= 1 else str(idade)
        pg.locator('[role="option"]:visible').filter(has_text=re.compile(rf"^\s*{re.escape(rot)}\s*$")).first.click()
        pg.wait_for_timeout(300)
    dlg.locator("button", has_text="Concluído").first.click()


def set_dates(pg, checkin: str, checkout: str) -> None:
    pg.locator('input[placeholder="Fazer check-in"]').first.click()
    pg.wait_for_timeout(800)
    for ph, v in (("Fazer check-in", checkin), ("Fazer check-out", checkout)):
        x = pg.locator(f'input[placeholder="{ph}"]:visible').last
        x.fill(_br(v))
        x.press("Enter")
        pg.wait_for_timeout(400)
    ok = pg.locator("button:visible", has_text="Concluído")
    ok.first.click(timeout=5000) if ok.count() else pg.keyboard.press("Escape")  # às vezes o Enter já fecha o calendário


def query(p: dict) -> str:
    return f"hotéis perto de {p['near']}, {p['place']}" if p.get("near") else p["place"]


def check_near(hotels: list[dict], near: str) -> list[dict]:
    """Sem nenhuma distância o Google não achou o lugar e mostrou hotéis quaisquer: melhor falhar que avisar preço errado."""
    if near and hotels and all(h["distance_km"] is None for h in hotels):
        raise RuntimeError(f"Google Hotels: não achei o ponto de referência \"{near}\". Use o nome de um lugar conhecido, não o endereço")
    return hotels


def search(pg, p: dict, checkin: str, checkout: str) -> list[dict]:
    url = f"{BASE}/travel/search?q={quote(query(p))}&hl=pt-BR&gl=br&curr=BRL"
    pg.goto(url, wait_until="domcontentloaded", timeout=30000)
    pg.locator('input[placeholder="Fazer check-in"]').first.wait_for(timeout=20000)
    recusar = pg.get_by_role("button", name=re.compile("Rejeitar tudo", re.I))
    if recusar.count():
        recusar.first.click()
    nomes = lambda: [c["name"] for c in pg.evaluate(CARDS_JS)]  # noqa: E731
    set_dates(pg, checkin, checkout)
    antes = nomes()
    _ate(pg, lambda: "ts=" in pg.url and nomes() != antes, 12)
    if p["adults"] != 2 or p["children_ages"]:
        antes = nomes()
        set_guests(pg, p["adults"], p["children_ages"])
        _ate(pg, lambda: nomes() != antes, 12)
    pg.wait_for_timeout(1500)
    marcado = pg.locator('input[placeholder="Fazer check-in"]').first.input_value()
    if not date_shown(marcado, checkin):  # o Google às vezes ignora a data digitada
        raise RuntimeError(f"Google Hotels: a data {_br(checkin)} não pegou")
    cards = pg.evaluate(CARDS_JS)
    if os.environ.get("HOTELS_DUMP"):  # só pra regravar as fixtures dos testes
        with open(os.environ["HOTELS_DUMP"], "w") as f:
            json.dump(cards, f, ensure_ascii=False, indent=1)
    if not cards:
        raise RuntimeError("Google Hotels: a lista de hotéis não apareceu (site mudou?)")
    return check_near([h for c in cards if (h := parse_card(c["name"], c["text"], c["hrefs"]))], p["near"])


def providers(pg, link: str) -> list[dict]:
    try:
        pg.goto(link, wait_until="domcontentloaded", timeout=30000)
        _ate(pg, lambda: "Acessar site" in pg.inner_text("body"), 10)
        texto = pg.inner_text("body")
        if os.environ.get("HOTELS_DUMP"):
            with open(os.environ["HOTELS_DUMP"] + ".prices.txt", "w") as f:
                f.write(texto)
        return parse_providers(texto)
    except Exception as e:
        log(f"hotels: preços indisponíveis: {e!r}")
        return []


def collect(p: dict, buscas: list, search_fn, providers_fn, clock=time.monotonic, budget=BUDGET) -> dict:
    """Busca cada data (uma nova tentativa se falhar) e os sites dos mais baratos, sem passar de `budget` segundos:
    estourou, para de começar coisa nova e devolve o que achou com um erro (checagem parcial)."""
    t0, found, errors, feitas = clock(), [], [], 0
    late = lambda: clock() - t0 > budget  # noqa: E731
    for ci, co in buscas:
        if late():
            break
        feitas += 1
        try:
            try:
                achou = search_fn(ci, co)
            except Exception as e:
                if late():
                    raise
                log(f"hotels {ci}: tentando de novo: {e!r}")
                achou = search_fn(ci, co)
            found += [option(h, ci, co) for h in achou if keep(h, p)]
        except Exception as e:
            log(f"hotels {ci}: {e!r}")
            errors.append(str(e) if str(e).startswith("Google Hotels") else f"Google Hotels {_br(ci)}: {e}")
    if feitas < len(buscas):
        errors.append(f"Google Hotels: sem tempo pra {len(buscas) - feitas} de {len(buscas)} datas; tenta de novo na próxima checagem")
    if len(errors) >= len(buscas) and not found:
        return {"ok": False, "error": " | ".join(errors)}
    options = cheapest_per_hotel(found)
    for o in [o for o in options if o["price_pp"] is not None][:DETAILS]:
        if late():
            break
        if o["link"]:
            o["rooms"] = providers_fn(o["link"])
    return {"ok": True, "options": options, "errors": errors, "lines_ok": None}


def run(raw: str) -> dict:
    from playwright.sync_api import sync_playwright
    p = parse_input(raw)
    buscas = stays(p)
    with sync_playwright() as pw:
        try:
            b = pw.chromium.launch(headless=True, channel="chrome")
        except Exception as e:
            log(f"hotels: chrome indisponível: {e!r}")
            raise RuntimeError("O Google Hotels precisa do Google Chrome instalado")
        pg = b.new_page(locale="pt-BR", user_agent=UA, viewport={"width": 1300, "height": 900})
        out = collect(p, buscas, lambda ci, co: search(pg, p, ci, co), lambda link: providers(pg, link))
        b.close()
    return out


if __name__ == "__main__":
    main(run)
