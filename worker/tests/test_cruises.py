import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cruises import costa_bloco, msc_datas, parse_brl  # noqa: E402


def test_parse_brl():
    assert parse_brl("R$ 4.804") == 4804 and parse_brl("R$4.804") == 4804 and parse_brl("1.038") == 1038


def test_costa_fevereiro():
    o = costa_bloco("Costa Diadema 06 - 13 fev 27, 8 Dias Santos Buenos Aires Preço por pessoa a partir de R$4.804", "DI07270206_ITJ07A18", "2027-02")
    assert o["embark"] == "2027-02-06" and o["disembark"] == "2027-02-13" and o["nights"] == 7 and o["price_pp"] == 4804
    assert o["link"] == "https://www.costacruzeiros.com/cruises/ITJ07A18/DI07270206.html"
    assert o["cabin"] == "A partir de" and o["ship"] == "Costa Diadema"


def test_costa_vira_mes():
    assert costa_bloco("Costa Diadema 27 fev - 06 mar 27, 8 Dias Preço por pessoa a partir de R$ 4.725", "X_Y", "2027-02")["disembark"] == "2027-03-06"


def test_costa_rejeita_outro_mes():
    assert costa_bloco("Costa Diadema 30 jan - 06 fev 27, 8 Dias Preço por pessoa a partir de R$ 4.000", "", "2027-02") is None


def test_costa_outro_mes_generico():
    o = costa_bloco("Costa Diadema 03 - 10 mar 27, 8 Dias Preço por pessoa a partir de R$ 3.000", "A_B", "2027-03")
    assert o["embark"] == "2027-03-03"


def test_msc_datas():
    t = "x 14 Fev ‘27 Sáb 21 Fev ‘27 MELHOR PREÇO R$ 3.100 21 Fev ‘27 Sáb 28 Fev ‘27 R$ 3.500 05 Mar ‘27 Sex 12 Mar ‘27 R$ 9.999"
    assert msc_datas(t, "2027-02") == [(14, 3100), (21, 3500)]


# --- fakes de Playwright (sem rede) ---
import pytest  # noqa: E402
import cruises  # noqa: E402
from cruises import costa_paginas, dedupe, msc_card, opt  # noqa: E402


class FakePg:
    def wait_for_timeout(self, ms): pass


class Btn:
    def __init__(self, on_click=None): self.on_click, self.first = on_click, self
    def click(self):
        if self.on_click: self.on_click()


class Abas:
    def __init__(self, btn=None): self.btn, self.first = btn, btn
    def count(self): return 1 if self.btn else 0


class FakeCard:
    """abas: {cabine: texto do painel após o clique (None = sem aba)}; sem_abas=True não tem nenhuma aba."""
    def __init__(self, abas, sem_abas=False, todas_off=False):
        self.abas, self.sem_abas, self.todas_off, self.text = abas, sem_abas, todas_off, "painel inicial"
    def inner_text(self): return self.text
    def locator(self, sel, has_text=None):
        if sel == cruises.TAB_OFF:
            return Abas(Btn() if self.todas_off else None)
        assert sel == cruises.TAB
        if has_text is None:
            return Abas(Btn() if not self.sem_abas else None)
        t = None if self.sem_abas else self.abas.get(has_text)
        return Abas(Btn(lambda: setattr(self, "text", t)) if t is not None else None)


PAINEL = "MSC Yacht Club 14 Fev ‘27 Sáb 21 Fev ‘27 R$ 3.100"


def test_msc_card_ok_e_esgotada():
    got = []
    msc_card(FakePg(), FakeCard({"Interna": PAINEL, "Varanda": PAINEL.replace("3.100", "4.100")}), "2027-02",
             lambda c, r: got.append((c, r)))
    assert got[0] == ("Interna", [(14, 3100)]) and got[1] == ("Vista para o mar", []) and got[2] == ("Varanda", [(14, 4100)])


def test_msc_card_sem_nenhuma_aba_falha():
    with pytest.raises(RuntimeError, match="abas de cabine"):
        msc_card(FakePg(), FakeCard({}, sem_abas=True), "2027-02", lambda c, r: None)


def test_msc_card_todo_esgotado_so_abas_desabilitadas():
    got = []
    msc_card(FakePg(), FakeCard({}, sem_abas=True, todas_off=True), "2027-02", lambda c, r: got.append((c, r)))
    assert got == [(c, []) for c in cruises.CABINES]



def test_msc_card_leitura_velha_igual_a_anterior_falha():
    with pytest.raises(RuntimeError, match="Varanda"):
        msc_card(FakePg(), FakeCard({"Interna": PAINEL, "Varanda": PAINEL}), "2027-02", lambda c, r: None)


def test_msc_card_aba_sem_datas_falha():
    with pytest.raises(RuntimeError, match="Interna"):
        msc_card(FakePg(), FakeCard({"Interna": "painel vazio"}), "2027-02", lambda c, r: None)


def test_dedupe_prefere_com_preco():
    mk = lambda pp: opt({"line": "msc", "ship": "S", "cabin": "Varanda", "embark": "", "price_pp": pp})
    assert dedupe([mk(None), mk(None)]) == [mk(None)]
    assert dedupe([mk(None), opt({"line": "msc", "ship": "S", "cabin": "Varanda", "embark": "", "price_pp": 5})])[0]["price_pp"] == 5
    assert len(dedupe([mk(None), mk(None), opt({"line": "msc", "ship": "S", "cabin": "Interna", "embark": "", "price_pp": None})])) == 2


class Tile:
    def __init__(self, cid, txt): self.cid, self.txt = cid, txt
    def get_attribute(self, _): return self.cid
    def inner_text(self): return self.txt


def _tile(dia, n=0):
    return Tile(f"DI0727{dia:04d}{n}_ITJ07A18", f"Costa Diadema {dia % 100:02d} - 28 fev 27, 8 Dias Preço por pessoa a partir de R$ 4.000")


class Pags:
    def __init__(self, paginas, quebra_em=None):
        self.paginas, self.atual, self.quebra_em, self.cliques = paginas, 0, quebra_em, []
    def wait_for_timeout(self, ms): pass
    def eval_on_selector_all(self, sel, js):
        assert "tile" in sel
        return [[t.cid, t.txt] for t in self.paginas[self.atual]]
    def locator(self, sel, **kw):
        return self  # "main a, main button"
    def filter(self, has_text):
        self.alvo = int(has_text.pattern[1:-1])
        return self
    def count(self): return 1 if self.alvo <= len(self.paginas) else 0
    @property
    def first(self): return Btn(self._clica)
    def _clica(self):
        self.cliques.append(self.alvo)
        if self.alvo != self.quebra_em:
            self.atual = self.alvo - 1


def test_costa_varre_todas_as_paginas_inclusive_a_ultima():
    pg = Pags([[_tile(1)], [_tile(2)], [_tile(3)]])
    assert len(costa_paginas(pg, "2027-02", "u")) == 3 and pg.cliques == [2, 3]


def test_costa_pagina_nao_carrega_falha():
    with pytest.raises(RuntimeError, match="não carregou"):
        costa_paginas(Pags([[_tile(1)], [_tile(2)]], quebra_em=2), "2027-02", "u")


def test_costa_lista_cheia_sem_paginacao_falha():
    with pytest.raises(RuntimeError, match="paginação"):
        costa_paginas(Pags([[_tile(i, i) for i in range(1, 9)]]), "2027-02", "u")


def test_costa_mes_sem_saidas_e_lista_vazia_nao_erro(monkeypatch):
    from unittest.mock import MagicMock
    import playwright.sync_api
    pw = MagicMock()
    pw.__enter__.return_value.chromium.launch.return_value.new_page.return_value.get_by_role.return_value.count.return_value = 0
    monkeypatch.setattr(playwright.sync_api, "sync_playwright", lambda: pw)
    monkeypatch.setattr(cruises, "costa_paginas", lambda *a: {})
    r = cruises.run('{"lines":["costa"],"ports":["ITJ"],"month":"2027-02","guests":2}')
    assert r == {"ok": True, "options": [], "errors": [], "lines_ok": ["costa"]}


# --- roteiro (ports) ---
import json  # noqa: E402
from cruises import costa_roteiros, msc_ports  # noqa: E402

FIX = Path(__file__).parent / "fixtures"


def test_msc_ports_do_graphql_real():
    p = msc_ports(json.loads((FIX / "msc_itinerary.json").read_text()))
    assert [x["name"] for x in p] == ["Itajaí", "Ilhabela", "Rio de Janeiro", "Búzios", "Ilha Grande", "Navegação", "Paranaguá", "Itajaí"]
    assert [x["day"] for x in p] == list(range(1, 9))


def test_msc_ports_tira_estado_e_pais():
    g = {"data": {"itinerary": {"content": {"days": [{"name": "Santos (São Paulo), Brasil", "isSeaDay": False}]}}}}
    assert msc_ports(g) == [{"name": "Santos", "day": 1}]


def test_msc_ports_resposta_estranha_vira_vazio():
    assert msc_ports({}) == [] and msc_ports({"data": {"itinerary": None}}) == []


def test_costa_roteiros_preenche_dias_no_mar():
    r = costa_roteiros(json.loads((FIX / "costa_recentlyviewed.json").read_text()))
    assert r["DI03270324_ITJ03A09"] == [{"name": "Itajaí", "day": 1}, {"name": "Santos", "day": 2},
                                        {"name": "Ilhabela", "day": 3}, {"name": "Itajaí", "day": 4}]
    assert [x["name"] for x in r["DI03271208_ITJ03A0B"]] == ["Itajaí", "Santos", "Navegação", "Itajaí"]


def test_costa_roteiros_resposta_estranha_vira_vazio():
    assert costa_roteiros({}) == {} and costa_roteiros({"itineraryTiles": [{"cruiseId": "X", "portsList": [{"portName": "A"}]}]}) == {"X": []}


def test_costa_paginas_anexa_roteiro_pelo_id():
    t = _tile(1)
    got = costa_paginas(Pags([[t]]), "2027-02", "u", {t.cid: [{"name": "Itajaí", "day": 1}]})
    assert list(got.values())[0]["ports"] == [{"name": "Itajaí", "day": 1}]
    assert list(costa_paginas(Pags([[t]]), "2027-02", "u").values())[0]["ports"] == []


# --- cabines da Costa (CruiseCategoriesBestPrice, resposta real de 14/12 sem tarifa: Diadema ITJ 8 dias) ---
from cruises import costa_cabines, costa_cid, costa_expandir, costa_precos, costa_vics  # noqa: E402


def test_costa_cabines_da_resposta_real():
    c = costa_cabines(json.loads((FIX / "costa_categories.json").read_text()), 2)
    # Interna bate com o "a partir de" da lista (R$ 5.191 em 06/02); suíte vem da tarifa tudo incluído
    assert c["DI07270206"] == {"Varanda": 7364, "Interna": 5191, "Vista para o mar": 7012, "Suíte": 14041}
    assert set(c) == {"DI07261219", "DI07270206", "DI07270213", "DI07270220", "DI07270227"}


def test_costa_cabines_resposta_estranha():
    assert costa_cabines(None, 2) == {} and costa_cabines({"Cruise": [{"Code": "X"}]}, 2) == {}
    assert costa_cabines({"Cruise": [{"Code": "X", "Room": {"TypeId": "Z"}, "PriceInfo": {"Price": "1"}}]}, 2) == {}


def test_costa_vics():
    assert costa_vics({"itineraryTiles": [{"cruiseId": "A_B", "virtualItineraryCode": "V"}, {"cruiseId": "C"}]}) == {"A_B": "V"}
    assert costa_vics({}) == {}


def _saida(dia):
    return opt(costa_bloco(f"Costa Diadema {dia % 100:02d} - 28 fev 27, 8 Dias Preço por pessoa a partir de R$ 5.191",
                           f"DI07270{dia:03d}_ITJ07A18", "2027-02"))


def test_costa_expandir_troca_a_partir_de_pelas_cabines_e_mantem_a_que_falhou():
    a, b = _saida(206), _saida(213)
    assert costa_cid(a) == "DI07270206_ITJ07A18" and costa_cid({"link": "https://x/cruises.html"}) == ""
    out = costa_expandir([a, b], {"DI07270206": {"Varanda": 7364, "Interna": 5191}})
    assert [(o["cabin"], o["price_pp"]) for o in out] == [("Interna", 5191), ("Varanda", 7364), ("A partir de", 5191)]
    assert out[0]["option_key"] == "costa|Costa Diadema|Interna|2027-02-06" and out[2]["option_key"].endswith("|A partir de|2027-02-13")
    assert out[0]["link"] == a["link"] and out[0]["nights"] == 7


def test_costa_precos_uma_requisicao_por_roteiro_e_falha_nao_derruba():
    chamadas = []

    class Pg:
        def evaluate(self, js, args):
            chamadas.append(args[0]["Cruise"]["Itinerary"]["Code"])
            if args[0]["Cruise"]["Itinerary"]["Code"] == "RUIM":
                raise TimeoutError("abortou")
            assert args[0]["Cruise"]["Occupancy"] == "AAA" and args[1]["agencyid"]
            return {"Cruise": [{"Code": "DI07270206", "Room": {"TypeId": "I"}, "PriceInfo": {"Price": "9000"}}]}

    a, b, c = _saida(206), _saida(213), _saida(220)
    vics = {costa_cid(a): "V1", costa_cid(b): "V1", costa_cid(c): "RUIM"}
    assert costa_precos(Pg(), [a, b, c], vics, 3) == {"DI07270206": {"Interna": 3000}}
    assert chamadas == ["V1", "RUIM"]


def test_portos_sem_a_linha_devolvem_vazio_sem_abrir_navegador(monkeypatch):
    import playwright.sync_api
    monkeypatch.setattr(playwright.sync_api, "sync_playwright", lambda: (_ for _ in ()).throw(AssertionError("abriu")))
    r = cruises.run('{"lines":["msc","costa"],"ports":["SFS"],"month":"2027-02","guests":2}')
    assert r == {"ok": True, "options": [], "errors": [], "lines_ok": ["msc", "costa"]}


def test_costa_dois_navios_na_mesma_data_nao_colidem():
    a = Tile("DI07270206_ITJ07A18", "Costa Diadema 06 - 13 fev 27, 8 Dias Preço por pessoa a partir de R$ 5.191")
    b = Tile("SR07270206_RIO07A01", "Costa Serena 06 - 13 fev 27, 8 Dias Preço por pessoa a partir de R$ 4.000")
    assert len(costa_paginas(Pags([[a, b]]), "2027-02", "u")) == 2


# --- paginação da MSC (stub do paginador) ---
from cruises import Parcial, msc_paginas  # noqa: E402


class PagMsc:
    """botoes[i]: textos do paginador depois de ler a página i+1 (None = paginador não renderizou)."""
    def __init__(self, botoes): self.botoes, self.atual = botoes, None
    def wait_for_timeout(self, ms): pass
    def locator(self, sel):
        assert sel == cruises.MSC_PAG
        return self
    def filter(self, has_text):
        return type("F", (), {"count": lambda _s: sum(bool(has_text.match(t)) for t in self.atual or [])})()
    def count(self): return len(self.atual or [])


def _ler(pg, cards, falha_em=None):
    lidas, out = [], []

    def ler(url):
        n = len(lidas) + 1
        if n == falha_em:
            raise TimeoutError("lento")
        lidas.append(url)
        pg.atual = pg.botoes[n - 1]
        out.extend([f"p{n}"] * cards[n - 1])
        return cards[n - 1]
    return ler, lidas, out


def test_msc_paginas_le_todas_e_para_na_ultima():
    pg = PagMsc([["1", "2", "3", ">"], ["<", "1", "2", "3", ">"], ["<", "1", "2", "3"]])
    ler, lidas, out = _ler(pg, [8, 8, 8])
    msc_paginas(pg, "u?page={}", ler, out)
    assert lidas == ["u?page=1", "u?page=2", "u?page=3"] and len(out) == 24


def test_msc_paginas_pagina_incompleta_encerra_sem_paginador():
    pg = PagMsc([None])
    ler, lidas, out = _ler(pg, [5])
    msc_paginas(pg, "u{}", ler, out)
    assert lidas == ["u1"]


def test_msc_paginas_pagina_cheia_sem_paginador_e_parcial():
    pg = PagMsc([None])
    ler, _, out = _ler(pg, [8])
    with pytest.raises(Parcial, match="paginação não apareceu") as e:
        msc_paginas(pg, "u{}", ler, out)
    assert len(e.value.options) == 8


def test_msc_paginas_falha_na_pagina_2_guarda_a_1():
    pg = PagMsc([["1", "2"], ["1", "2"]])
    ler, _, out = _ler(pg, [8, 3], falha_em=2)
    with pytest.raises(Parcial, match="página 2") as e:
        msc_paginas(pg, "u{}", ler, out)
    assert e.value.options == ["p1"] * 8


def test_msc_paginas_falha_na_primeira_e_erro_normal():
    pg = PagMsc([None])
    ler, _, out = _ler(pg, [8], falha_em=1)
    with pytest.raises(TimeoutError):
        msc_paginas(pg, "u{}", ler, out)


def test_parcial_entra_nas_opcoes_mas_fica_fora_de_lines_ok(monkeypatch):
    o = opt({"line": "msc", "ship": "MSC Musica", "cabin": "Interna", "embark": "2027-02-07", "price_pp": 5000})
    monkeypatch.setattr(cruises, "msc", lambda p: (_ for _ in ()).throw(Parcial("MSC: a página 2 falhou (TimeoutError); ficaram só as anteriores", [o])))
    monkeypatch.setattr(cruises, "costa", lambda p: [])
    r = cruises.run('{"lines":["msc","costa"],"ports":["ITJ"],"month":"2027-02","guests":2}')
    assert r["ok"] and r["options"] == [o] and r["lines_ok"] == ["costa"] and r["errors"][0].startswith("MSC: a página 2")
    r = cruises.run('{"lines":["msc"],"ports":["ITJ"],"month":"2027-02","guests":2}')
    assert r["ok"] and r["options"] == [o] and r["lines_ok"] == []
