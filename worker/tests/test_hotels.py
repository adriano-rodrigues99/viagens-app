import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from datetime import date  # noqa: E402

from hotels import PASSADO, check_near, cheapest_per_hotel, collect, date_shown, keep, option, parse_card, parse_distance, parse_input, parse_providers, query, stays  # noqa: E402

HOJE = date(2026, 12, 14)

FX = Path(__file__).parent / "fixtures"
BASE = {"place": "Palermo, Buenos Aires", "checkin": "2027-04-21", "checkout": "2027-04-28"}


def inp(**kw):
    return parse_input(json.dumps({**BASE, **kw}))


def cards():
    """Lista real do Google Hotels (Palermo, 21 → 28/04/2027, 2 adultos), gravada com HOTELS_DUMP."""
    return {h["name"]: h for c in json.loads((FX / "hotels_cards.json").read_text()) if (h := parse_card(c["name"], c["text"], c["hrefs"]))}


def test_input_padrao():
    p = inp()
    assert (p["adults"], p["children_ages"], p["rooms"], p["min_rating"], p["types"]) == (2, [], 1, None, [])


@pytest.mark.parametrize("kw,msg", [
    ({"checkout": "2027-04-21"}, "A saída precisa ser depois da entrada."),
    ({"children_ages": [7, None]}, "Cada criança precisa de idade"),
    ({"children_ages": [18]}, "Cada criança precisa de idade"),
    ({"adults": 9}, "Adultos de 1 a 8."),
    ({"checkin": "21/04/2027"}, "Data inválida"),
    ({"place": " "}, "Campo obrigatório ausente: place."),
])
def test_input_invalido(kw, msg):
    with pytest.raises(ValueError, match=msg):
        inp(**kw)


def test_input_periodo():
    with pytest.raises(ValueError, match="caber dentro"):
        parse_input(json.dumps({"place": "x", "period": {"from": "2027-04-01", "to": "2027-04-05", "nights": 7}}))
    with pytest.raises(ValueError, match="Noites de 1 a 30"):
        parse_input(json.dumps({"place": "x", "period": {"from": "2027-04-01", "to": "2027-06-30", "nights": 31}}))


def test_quartos_ate_adultos_e_tipos_validos():
    p = inp(adults=2, rooms=5, types=["hotel", "castelo"], min_rating="4")
    assert (p["rooms"], p["types"], p["min_rating"]) == (2, ["hotel"], 4.0)


def test_stays_fixas_e_periodo():
    assert stays(inp(), HOJE) == [("2027-04-21", "2027-04-28")]
    s = stays(parse_input(json.dumps({"place": "x", "period": {"from": "2027-04-01", "to": "2027-04-30", "nights": 7}})), HOJE)
    assert len(s) == 6 and s[0] == ("2027-04-01", "2027-04-08") and s[-1] == ("2027-04-23", "2027-04-30")
    curto = stays(parse_input(json.dumps({"place": "x", "period": {"from": "2027-04-01", "to": "2027-04-09", "nights": 7}})), HOJE)
    assert curto == [("2027-04-01", "2027-04-08"), ("2027-04-02", "2027-04-09")]


def test_parse_card_hotel_real():
    h = cards()["Palermo Soho Hostel"]
    assert (h["price_night"], h["rating"], h["stars"], h["type"]) == (222, 3.8, 2, "pousada")
    assert h["link"].startswith("https://www.google.com/travel/search?") and h["link"].endswith("ZwcmljZXM")


def test_parse_card_aluguel_usa_nome_real():
    c = cards()
    assert "Alto Palermo" in c and c["Alto Palermo"]["type"] == "apartamento" and c["Alto Palermo"]["price_night"] == 255
    assert not any(n.startswith("Apartamento com 1 quarto") for n in c)


def test_parse_card_ignora_anuncio_e_sem_preco():
    assert parse_card("Patrocinado·Palermo hotéis", "Patrocinado·Palermo hotéis\nX\nR$ 900", []) is None
    h = parse_card("Legado Mítico", "Legado Mítico\n4,7\n(300)\nHotel 5 estrelas\nVer disponibilidade", [])
    assert (h["price_night"], h["rating"], h["link"]) == (None, 4.7, "")


def test_parse_providers_real():
    r = parse_providers((FX / "hotels_prices.txt").read_text())
    assert [(x["provider"], x["price_night"]) for x in r] == [("Booking.com", 239), ("Hostelworld", 289), ("br.Bluepillow.com", 318)]
    assert r[0]["note"] == "Cancelamento gratuito até 19 de abr."
    assert parse_providers("nada aqui") == []


def test_parse_providers_site_oficial():
    t = "Todas as opções\nHoteis.com\nCancelamento gratuito até 19 de abr.\n,\n · 2 hóspedes\n,\nR$ 321\nAcessar site\nUp Recoleta\n Site oficial\n2 hóspedes\n,\nR$ 406\nAcessar site\nMonitorar este hotel"
    assert [(x["provider"], x["price_night"]) for x in parse_providers(t)] == [("Hoteis.com", 321), ("site do hotel", 406)]


def test_filtros():
    h = {"price_night": 400, "rating": 4.2, "type": "pousada"}
    assert keep(h, {"min_rating": 4.0, "types": []})
    assert not keep(h, {"min_rating": 4.5, "types": []})
    assert not keep(h, {"min_rating": None, "types": ["hotel"]})
    assert keep({**h, "price_night": None}, {"min_rating": 4.0, "types": []})  # sem quarto que passa no filtro: fica
    assert not keep({**h, "price_night": None}, {"min_rating": 4.5, "types": []})  # sem quarto também passa pelo filtro


def test_option_e_mais_barato_por_hotel():
    a = option({"name": "Casa", "price_night": 500}, "2027-04-01", "2027-04-08")
    assert (a["option_key"], a["nights"], a["price_pp"], a["price_total"], a["sold_out"]) == ("hotel|Casa|2027-04-01|7", 7, 500, 3500, False)
    b = option({"name": "Casa", "price_night": 450}, "2027-04-10", "2027-04-17")
    c = option({"name": "Outro", "price_night": None}, "2027-04-01", "2027-04-08")
    r = cheapest_per_hotel([a, c, b])
    assert [(o["name"], o["checkin"]) for o in r] == [("Casa", "2027-04-10"), ("Outro", "2027-04-01")]
    assert r[1]["sold_out"] and r[1]["price_total"] is None


def test_date_shown():
    assert date_shown("qua., 21 de abr.", "2027-04-21")
    assert not date_shown("seg., 21 de dez.", "2027-04-21")
    assert date_shown("qui., 1 de abr.", "2027-04-01")


def per(frm, to, n=7):
    return parse_input(json.dumps({"place": "x", "period": {"from": frm, "to": to, "nights": n}}))


def test_stays_pula_datas_passadas():
    s = stays(per("2026-12-01", "2026-12-31"), HOJE)
    assert s[0] == ("2026-12-15", "2026-12-22") and s[-1] == ("2026-12-24", "2026-12-31")
    with pytest.raises(ValueError, match=PASSADO):
        stays(per("2026-12-01", "2026-12-20"), HOJE)  # 15 + 7 noites não cabe
    with pytest.raises(ValueError, match=PASSADO):
        stays(inp(checkin="2026-12-14", checkout="2026-12-20"), HOJE)


class Relogio:
    def __init__(self): self.t = 0.0
    def __call__(self): return self.t


def test_orcamento_para_de_buscar_e_devolve_o_que_achou():
    r = Relogio()
    feitas, sites = [], []

    def busca(ci, co):  # cada data leva 200 s no relógio falso
        feitas.append(ci); r.t += 200
        return [{"name": f"H{ci}", "price_night": 400 + len(feitas), "rating": 4.5, "type": "hotel", "link": "L"}]

    def provs(link):
        sites.append(link); r.t += 30
        return [{"provider": "Booking.com", "price_night": 400, "note": None}]
    buscas = stays(per("2027-04-01", "2027-04-30"), HOJE)
    out = collect(inp(), buscas, busca, provs, clock=r, budget=480)
    assert out["ok"] and len(feitas) == 3 and len(out["options"]) == 3  # 0, 200, 400 s começam; aos 600 s para
    assert out["errors"] == ["Google Hotels: sem tempo pra 3 de 6 datas; tenta de novo na próxima checagem"]
    assert sites == []  # depois do orçamento, nada de páginas de preço


def test_falha_numa_data_tenta_de_novo_e_segue():
    chamadas = []

    def busca(ci, co):
        chamadas.append(ci)
        if ci == "2027-04-21":
            raise RuntimeError("Google Hotels: a lista de hotéis não apareceu (site mudou?)")
        return []
    out = collect(inp(), [("2027-04-21", "2027-04-28")], busca, lambda link: [], clock=Relogio())
    assert chamadas == ["2027-04-21", "2027-04-21"]
    assert out == {"ok": False, "error": "Google Hotels: a lista de hotéis não apareceu (site mudou?)"}


def test_ponto_de_referencia():
    assert [parse_distance(f"Ver\nFarmasi Arena{t} de distância\nX") for t in ("1,9 km", "780 m", "6 km", "1.200 km")] == [1.9, 0.78, 6, 1200]
    assert parse_distance("5 km da praia") is None
    assert query(inp()) == "Palermo, Buenos Aires"
    assert query(inp(near=" Estádio Monumental ")) == "hotéis perto de Estádio Monumental, Palermo, Buenos Aires"
    assert parse_card("A", "A\nR$ 300\nArena410 m de distância", [])["distance_km"] == 0.41
    longe, sem = {"distance_km": 2.0}, {"distance_km": None}
    assert check_near([longe, sem], "Arena") == [longe, sem]
    assert check_near([sem], "") == [sem]
    with pytest.raises(RuntimeError, match="não achei o ponto de referência"):
        check_near([sem, sem], "xqzwv")
