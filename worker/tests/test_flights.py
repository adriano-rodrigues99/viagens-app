import json
import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from flights import pairs, parse_input  # noqa: E402


def test_flex_desloca_juntas():
    p = pairs({"depart": "2027-05-06", "return": "2027-05-10", "flex_days": 1})
    assert p == [(date(2027, 5, 5), date(2027, 5, 9)), (date(2027, 5, 6), date(2027, 5, 10)), (date(2027, 5, 7), date(2027, 5, 11))]


def test_flex_zero():
    assert len(pairs({"depart": "2027-05-06", "return": "2027-05-10", "flex_days": 0})) == 1


def test_periodo_curto():
    p = pairs({"window": {"from": "2027-02-14", "to": "2027-02-28"}, "durations": [6, 7, 8]})
    assert (date(2027, 2, 14), date(2027, 2, 20)) in p and all(v <= date(2027, 2, 28) for _, v in p)


def test_periodo_longo_so_quarta_7_dias():
    p = pairs({"window": {"from": "2027-03-01", "to": "2027-05-31"}, "durations": [6, 7, 8]})
    assert p and all(i.weekday() == 2 and (v - i).days == 7 for i, v in p)


def test_entrada_invalida():
    with pytest.raises(ValueError, match="obrigat"):
        parse_input('{"origin":"FLN"}')
    with pytest.raises(ValueError):
        parse_input("nao e json")


def test_parse_ok_default_adults():
    d = parse_input('{"origin":"fln","destination":"gig","depart":"2027-05-06","return":"2027-05-10"}')
    assert d["origin"] == "FLN" and d["adults"] == 1 and d["flex_days"] == 0


import flights  # noqa: E402


class _T:  # voo falso do fast_flights
    def __init__(self, code): self.code = code


def _fake_flight():
    from types import SimpleNamespace as N
    seg = N(from_airport=_T("FLN"), to_airport=_T("GIG"), departure=N(time=(8, 0)), arrival=N(time=(10, 0)))
    return N(price=500, airlines=["Gol"], flights=[seg])


P = {"origin": "FLN", "destination": "GIG", "adults": 1, "depart": "2027-05-06", "return": "2027-05-10", "flex_days": 0}


def test_google_retry_ok_sem_resultado_nao_e_erro(monkeypatch):
    import fast_flights
    calls = iter([RuntimeError("x"), []])

    def fake(q):
        r = next(calls)
        if isinstance(r, Exception): raise r
        return r
    monkeypatch.setattr(fast_flights, "get_flights", fake)
    assert flights.google(P, flights.pairs(P)) == ([], [])


def test_google_par_falho_mantem_parciais(monkeypatch):
    import fast_flights
    p = {**P, "flex_days": 1}

    def fake(q):
        fake.n += 1
        if fake.n <= 2: raise RuntimeError("bloqueado")  # 1º par: 2 tentativas falham
        return [_fake_flight()]
    fake.n = 0
    monkeypatch.setattr(fast_flights, "get_flights", fake)
    offers, errs = flights.google(p, flights.pairs(p))
    assert len(offers) == 2 and len(errs) == 1


def test_kiwi_bloco_falho_mantem_parciais_e_filtra_pares(monkeypatch):
    p = {**P, "window": {"from": "2027-03-01", "to": "2027-05-31"}, "durations": [7]}
    prs = flights.pairs(p)
    ok = flights.offer("kiwi", 100, 1, "X", 0, [], prs[0][0], prs[0][1], "", "", "GIG", "l")
    fora = flights.offer("kiwi", 90, 1, "X", 0, [], date(2027, 3, 2), date(2027, 3, 9), "", "", "GIG", "l")  # quinta
    calls = iter([[ok, fora], RuntimeError("timeout"), RuntimeError("timeout")])

    def fake(*a):
        r = next(calls)
        if isinstance(r, Exception): raise r
        return r
    monkeypatch.setattr(flights, "kiwi_bloco", fake)
    offers, errs = flights.kiwi(p, prs)
    assert offers == [ok] and len(errs) == 2


def _fontes(monkeypatch):
    """Troca Google e Kiwi por fakes que anotam o destino pedido e devolvem 1 oferta chegando nele."""
    calls = {"google": [], "kiwi": []}

    def fake(nome, preco):
        def f(p, prs):
            calls[nome].append(p["destination"])
            i, v = prs[0]
            dst = p["destination"] if p["destination"] not in flights.CITY else "GIG"
            return [flights.offer(nome, preco, 1, "Gol", 0, [], i, v, "08:00", "10:00", dst, "l")], []
        return f
    monkeypatch.setattr(flights, "google", fake("google", 500))
    monkeypatch.setattr(flights, "kiwi", fake("kiwi", 600))
    return calls


def test_cidade_datas_fixas_expande_aeroportos(monkeypatch):
    calls = _fontes(monkeypatch)
    r = flights.run(json.dumps({**P, "destination": "RIO"}))
    assert calls == {"google": ["GIG", "SDU"], "kiwi": ["GIG", "SDU"]}
    keys = {o["option_key"] for o in r["offers"]}
    assert "Gol|2027-05-06|2027-05-10|0|GIG" in keys and "Gol|2027-05-06|2027-05-10|0|SDU" in keys
    assert {o["destination"] for o in r["offers"]} == {"GIG", "SDU"}


def test_cidade_periodo_google_usa_codigo_da_cidade(monkeypatch):
    calls = _fontes(monkeypatch)
    p = {"origin": "FLN", "destination": "RIO", "adults": 1, "window": {"from": "2027-03-01", "to": "2027-03-15"}, "durations": [7]}
    flights.run(json.dumps(p))
    assert calls == {"google": ["RIO"], "kiwi": ["GIG", "SDU"]}


def test_aeroporto_nao_expande_nem_muda_option_key(monkeypatch):
    calls = _fontes(monkeypatch)
    r = flights.run(json.dumps(P))
    assert calls == {"google": ["GIG"], "kiwi": ["GIG"]}
    assert all(o["option_key"] == "Gol|2027-05-06|2027-05-10|0" for o in r["offers"])


def test_google_destino_e_o_aeroporto_de_chegada(monkeypatch):
    import fast_flights
    monkeypatch.setattr(fast_flights, "get_flights", lambda q: [_fake_flight()])
    offers, _ = flights.google({**P, "destination": "RIO"}, flights.pairs(P))
    assert offers[0]["destination"] == "GIG"
