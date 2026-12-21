# /// script
# requires-python = ">=3.11"
# dependencies = ["fast-flights==3.1.0", "typing_extensions==4.16.0", "certifi>=2026.11.20"]
# ///
"""Worker de passagem: JSON no stdin, JSON no stdout. Fontes: Google Flights (fast-flights) e Kiwi (MCP público).
Portado de passagens/track.py. Nada é gravado em disco; logs em stderr."""
import json, os, ssl, sys, urllib.request
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import log, main  # noqa: E402


# Código de cidade → aeroportos (o mesmo mapa do autocomplete, src/lib/places.ts).
CITY = {"RIO": ["GIG", "SDU"], "SAO": ["GRU", "CGH", "VCP"], "BUE": ["EZE", "AEP"]}


def parse_input(raw: str) -> dict:
    try:
        d = json.loads(raw)
        assert isinstance(d, dict)
    except Exception:
        raise ValueError("Entrada inválida: esperado um objeto JSON.")
    for k in ("origin", "destination"):
        if not d.get(k):
            raise ValueError(f"Campo obrigatório ausente: {k}.")
    try:
        if d.get("window"):
            d["window"] = {k: date.fromisoformat(d["window"][k]).isoformat() for k in ("from", "to")}
            if d["window"]["from"] >= d["window"]["to"]:
                raise ValueError("O período precisa ter início antes do fim.")
            d["durations"] = [int(n) for n in d.get("durations") or (6, 7, 8)]
        elif d.get("depart") and d.get("return"):
            ida, volta = date.fromisoformat(d["depart"]), date.fromisoformat(d["return"])
            if volta <= ida:
                raise ValueError("A volta precisa ser depois da ida.")
            d["flex_days"] = int(d.get("flex_days") or 0)
        else:
            raise ValueError("Campo obrigatório ausente: depart/return ou window/durations.")
        d["adults"] = max(1, int(d.get("adults") or 1))
    except (KeyError, TypeError) as e:
        raise ValueError(f"Campo obrigatório ausente ou inválido: {e}.")
    except ValueError as e:
        if "isoformat" in str(e) or "Invalid" in str(e):
            raise ValueError("Data inválida (use AAAA-MM-DD).")
        raise
    d["origin"], d["destination"] = d["origin"].upper(), d["destination"].upper()
    return d


def pairs(p: dict) -> list:
    if "window" not in p:
        ida, volta, f = date.fromisoformat(p["depart"]), date.fromisoformat(p["return"]), int(p.get("flex_days") or 0)
        return [(ida + timedelta(k), volta + timedelta(k)) for k in range(-f, f + 1)]
    ini, fim = (date.fromisoformat(p["window"][k]) for k in ("from", "to"))
    durs = p.get("durations") or [6, 7, 8]
    # shortcut: janela longa (> 3 semanas) busca só saídas de quarta com 7 dias, senão são centenas de buscas
    longa = (fim - ini).days > 21
    out, d = [], ini
    while d <= fim:
        for n in ((7,) if longa and d.weekday() == 2 else () if longa else durs):
            if d + timedelta(n) <= fim:
                out.append((d, d + timedelta(n)))
        d += timedelta(1)
    return out


def google(p: dict, prs: list) -> list:
    from fast_flights import FlightQuery, Passengers, create_query, get_flights
    o, dst, n = p["origin"], p["destination"], p["adults"]
    offers, errs = [], []
    for ida, volta in prs:
        q = create_query(
            flights=[FlightQuery(date=ida.isoformat(), from_airport=o, to_airport=dst),
                     FlightQuery(date=volta.isoformat(), from_airport=dst, to_airport=o)],
            trip="round-trip", passengers=Passengers(adults=n), currency="BRL", language="pt-BR")
        res, err = [], None
        for tentativa in (1, 2):  # Google às vezes devolve página sem resultado
            try:
                res, err = list(get_flights(q)), None
                break
            except Exception as e:
                err = e
                log(f"google {ida}>{volta} tentativa {tentativa}: {e}")
        if not res and err:
            errs.append(f"Google Flights {ida}>{volta}: {err}")
            continue
        for f in res:
            via = [s.to_airport.code for s in f.flights[:-1]]
            last = f.flights[-1]
            try:
                arr = "%02d:%02d" % last.arrival.time
            except Exception:
                arr = ""
            chegada = getattr(getattr(last, "to_airport", None), "code", None) or dst  # cidade (RIO) → aeroporto real
            offers.append(offer("google", f.price, n, "/".join(f.airlines), len(f.flights) - 1, via,
                                ida, volta, "%02d:%02d" % f.flights[0].departure.time, arr, chegada, q.url()))
    return offers, errs


def offer(source, total, n, airline, stops, via, ida, volta, dep_t, arr_t, dst, link):
    ida, volta = str(ida), str(volta)
    return {"source": source, "price_total": int(total), "price_pp": int(total) // n, "airline": airline,
            "stops": stops, "via": via, "depart": ida, "return": volta, "depart_time": dep_t,
            "arrive_time": arr_t, "destination": dst, "link": link,
            "option_key": f"{airline}|{ida}|{volta}|{stops}"}


def kiwi(p: dict, prs: list) -> list:
    durs = sorted({(v - i).days for i, v in prs})
    ini, fim = min(i for i, _ in prs), max(v for _, v in prs)
    offers, errs, a = [], [], ini
    # Kiwi devolve só ~15 ofertas por busca; fatia em blocos de 30 dias
    while a + timedelta(durs[0]) <= fim:
        b = min(a + timedelta(30), fim)
        try:
            offers += kiwi_bloco(p, a, b, durs, fim)
        except Exception as e:
            log(f"kiwi {a}: {e!r}")
            errs.append(f"Kiwi {a}: {e}")
        a = b + timedelta(1)
    keep = {(str(i), str(v)) for i, v in prs}  # janela longa: só os pares pedidos
    return [o for o in offers if (o["depart"], o["return"]) in keep], errs


def kiwi_bloco(p, ini, fim, durs, limite):
    import certifi
    args = {"flyFrom": p["origin"], "flyTo": p["destination"], "adults": p["adults"], "currency": "BRL", "locale": "pt",
            "departureDate": ini.strftime("%d/%m/%Y"),
            "departureDateTo": max(ini, fim - timedelta(durs[0])).strftime("%d/%m/%Y"),
            "returnDate": (ini + timedelta(durs[0])).strftime("%d/%m/%Y"),
            "returnDateTo": min(fim + timedelta(durs[-1]), limite).strftime("%d/%m/%Y"),
            "nights_in_dst_from": durs[0], "nights_in_dst_to": durs[-1]}
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                       "params": {"name": "search-flight", "arguments": args}}).encode()
    req = urllib.request.Request("https://mcp.kiwi.com", body, {
        "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
    raw = urllib.request.urlopen(req, timeout=90, context=ssl.create_default_context(cafile=certifi.where())).read().decode()
    msg = json.loads(next(l[6:] for l in raw.splitlines() if l.startswith("data: ")))
    res = msg["result"].get("structuredContent") or json.loads(msg["result"]["content"][0]["text"])
    offers = []
    for it in res.get("itineraries", []):
        o, i = it["outbound"], it.get("inbound") or {}
        ci, cv = ("/".join(dict.fromkeys(s["carrierName"] for s in leg.get("segments", []))) for leg in (o, i))
        route = o["route"]
        arr = (o.get("arrivalTime") or "")[11:16]
        offers.append(offer("kiwi", round(it["price"]), p["adults"], ci if ci == cv or not cv else f"{ci} (ida) · {cv} (volta)",
                            max(len(route) - 2, 0), route[1:-1], o["departureTime"][:10], i.get("departureTime", "")[:10],
                            o["departureTime"][11:16], arr, route[-1] if route else p["destination"], it["bookingUrl"]))
    return offers


def run(raw: str) -> dict:
    p = parse_input(raw)
    prs = pairs(p)
    dst = p["destination"]
    aeroportos = CITY.get(dst, [dst])
    # cidade: datas fixas buscam aeroporto por aeroporto; no período o Google aceita o código da cidade (metade das buscas)
    fontes = (("Google Flights", google, [dst] if "window" in p else aeroportos), ("Kiwi", kiwi, aeroportos))
    offers, errors, falhou = [], [], 0
    for nome, fonte, destinos in fontes:
        achou, erros = [], []
        for d in destinos:
            try:
                o, e = fonte({**p, "destination": d}, prs)
            except Exception as ex:
                o, e = [], [f"{nome}{f' {d}' if len(destinos) > 1 else ''}: {ex}"]
            achou += o
            erros += e
        offers += achou
        errors += erros
        falhou += not achou and bool(erros)
    if falhou == 2:
        return {"ok": False, "error": " | ".join(errors)}
    if dst in CITY:  # mesma companhia/datas/paradas para GIG e SDU não pode virar a mesma opção
        for o in offers:
            o["option_key"] += "|" + o["destination"]
    uniq = {o["option_key"] + o["source"] + str(o["price_total"]): o for o in offers}  # Google repete ofertas
    return {"ok": True, "offers": sorted(uniq.values(), key=lambda o: o["price_total"]), "errors": errors}


if __name__ == "__main__":
    main(run)
