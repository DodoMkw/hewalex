"""Testy klienta ekontrol bez sieci (fałszywa sesja HTTP, dane z prawdziwego konta)."""
import asyncio
import importlib.util
import json
import pathlib
import sys
import types
from urllib.parse import parse_qsl

ROOT = pathlib.Path(__file__).resolve().parents[1]

# aiohttp nie jest potrzebny do testów – podstawiamy minimalną atrapę
if "aiohttp" not in sys.modules:
    fake = types.ModuleType("aiohttp")
    fake.ClientError = type("ClientError", (Exception,), {})
    fake.ClientTimeout = lambda **kw: None
    fake.ClientSession = object
    sys.modules["aiohttp"] = fake

spec = importlib.util.spec_from_file_location(
    "ek_api", ROOT / "custom_components/hewalex_ekontrol/api.py"
)
api = importlib.util.module_from_spec(spec)
sys.modules["ek_api"] = api
spec.loader.exec_module(api)

VALUES = {
    "19687": {
        "date_change": "2026-12-07 09:42:56", "p106": 3333595, "p128": 2,
        "p130": 14.2, "p132": 30.6, "p138": -50, "p156": -2, "p196": 0,
        "p208": 0, "p322": 0, "p338": 4096, "p1000": 1, "p1030": 0,
        "p1070": 40, "p1176": 20.6, "type_id": 27,
    }
}
MAP = {
    "128": {"adr": 128, "name": "Stan_kontrolera", "multiplier": 1, "action": "r",
            "form_array": ["nieznany", "standby", "normalna praca", "praca ręczna"]},
    "130": {"adr": 130, "name": "temp. CWU - T1", "multiplier": 10, "action": "r", "unit": "°C"},
    "208": {"adr": 208, "name": "Stan_wyjsc", "multiplier": 1, "action": "r",
            "array_bits_text": ["P1 - pompa skraplacza  (RL01)", "x", "y", "Zaw&oacute;r ZT2: <strong>CWU</strong>"]},
    "1000": {"adr": 1000, "name": "Włączenie pompy ciepła", "multiplier": 1,
             "action": "r/w", "form_array": ["nie", "tak"], "min": 0, "max": 1},
    "1070": {"adr": 1070, "name": "temperatura wody użytkowej - komfort. (CWU)",
             "multiplier": 10, "action": "r/w", "unit": "°C", "min": 10, "max": 75},
    "1084": {"adr": 1084, "name": "Program", "multiplier": 1, "action": "r/w",
             "form_array": [f"{h:02d}-{h+1:02d}" for h in range(24)]},
}
LOGGED_IN_PAGE = (
    '<a href="/pl/logoff/">x</a><a href="/pl/3333595/scheme/pg426p04">'
    '<a href="/pl/3461372/scheme/g922p02"><a href="/en/3333595/scheme/pg426p04">'
)
SETTINGS_PAGE = "foo\n$scope.reg1 = {\n'1372': '3300',\n'1000': '3474',\n'1070': '3480',\n'mobile.header.counter_2': '3513',\n};\nbar"
LOGIN_PAGE = '<form id="loginForm" action="/pl/login/">'


# ------------------------------------------------------------ czyste funkcje
def test_clean_name():
    assert api.clean_name("Stan_kontrolera") == "Stan kontrolera"
    assert api.clean_name("Zaw&oacute;r ZT2: <strong>CWU</strong>") == "Zawór ZT2: CWU"
    assert api.clean_name("<span>Konfiguracja</span>&nbsp;x.") == "Konfiguracja x"


def test_parse_map():
    params = api.parse_params_map(MAP)
    assert params[130].unit == "°C" and not params[130].writable
    assert params[1000].writable and params[1000].options == {0: "Nie", 1: "Tak"}
    assert params[208].bits[3] == "Zawór ZT2: CWU"
    assert params[1084].is_time_program and not params[1000].is_time_program


def test_parse_values_and_devices():
    cid, data = api.parse_values(VALUES)
    regs = api.register_values(data)
    assert cid == "19687" and regs[130] == 14.2 and regs[1070] == 40
    assert "date_change" not in regs and "type_id" not in regs
    assert api.parse_devices(LOGGED_IN_PAGE) == {"3333595": "pg426p04", "3461372": "g922p02"}
    assert api.parse_reg_ids(SETTINGS_PAGE) == {1372: "3300", 1000: "3474", 1070: "3480"}


# ------------------------------------------------------------ pełny przepływ
class FakeResp:
    def __init__(self, url, status=200, body=""):
        self.url, self.status, self._body = url, status, body

    async def text(self):
        return self._body


class FakeSession:
    """Udaje ekontrol.pl: sesja po zalogowaniu, wygasanie, zapis nastaw."""

    def __init__(self, json_login=False, captcha=False):
        self.logged = False
        self.calls = []
        self.saved = None
        self.json_login = json_login  # nowe logowanie AJAX (od 2026)
        self.captcha = captcha

    async def request(self, method, url, headers=None, timeout=None, data=None):
        path = url.replace(api.BASE_URL, "")
        self.calls.append((method, path))
        if path == "/pl/login/" and method == "POST":
            ok = dict(data)["userPassword"] == "dobre"
            if self.json_login:
                if self.captcha:
                    return FakeResp(url, body=json.dumps({"response": "error", "message": "Weryfikacja reCAPTCHA nieudana"}))
                self.logged = ok
                body = {"response": "success", "message": "Zalogowano", "redirect": api.BASE_URL + "/pl/"} if ok else \
                    {"response": "error", "message": "B\u0142\u0119dny login lub has\u0142o"}
                return FakeResp(url, body=json.dumps(body))
            self.logged = ok
            return FakeResp(url, body=LOGGED_IN_PAGE if ok else LOGIN_PAGE)
        if path == "/pl/login/":
            return FakeResp(url, body=LOGIN_PAGE)
        if not self.logged:
            return FakeResp(api.BASE_URL + "/pl/login/", body=LOGIN_PAGE)
        if path == "/pl/":
            return FakeResp(url, body=LOGGED_IN_PAGE)
        if path.startswith("/api/device/values"):
            return FakeResp(url, body=json.dumps(VALUES))
        if path.startswith("/public/js/controllers_map/27_pl.js"):
            return FakeResp(url, body=json.dumps(MAP))
        if path.endswith("/settings/"):
            return FakeResp(url, body=SETTINGS_PAGE)
        if path == "/pl/json/validate_params/":
            return FakeResp(url, body="{}")
        if path == "/pl/json/set_params/":
            self.saved = data
            return FakeResp(url, body=json.dumps({"success": True, "message": "ok"}))
        return FakeResp(url, 404)


def run(coro):
    return asyncio.run(coro)


def test_login_and_read():
    s = FakeSession()
    c = api.EkontrolClient(s, "user", "dobre")
    assert run(c.list_devices()) == {"3333595": "pg426p04", "3461372": "g922p02"}
    cid, data = run(c.get_values("3333595"))
    assert cid == "19687" and data["p130"] == 14.2
    params = run(c.get_params_map(27))
    assert params[1070].writable


def test_bad_password():
    c = api.EkontrolClient(FakeSession(), "user", "zle")
    try:
        run(c.login())
    except api.EkontrolAuthError:
        return
    raise AssertionError("powinien być błąd logowania")


def test_relogin_after_session_expiry():
    s = FakeSession()
    c = api.EkontrolClient(s, "user", "dobre")
    run(c.login())
    s.logged = False  # serwer zapomniał sesję
    cid, _ = run(c.get_values("3333595"))
    assert cid == "19687"
    assert sum(1 for m, p in s.calls if m == "POST" and p == "/pl/login/") == 2


def test_set_params_form():
    s = FakeSession()
    c = api.EkontrolClient(s, "user", "dobre")
    dev = api.Device(serial="3333595", scheme="pg426p04")
    run(c.set_params(dev, {1070: 45.0, 1000: 0}))
    form = dict(s.saved)
    assert form["cont"] == "19687"
    assert form["params[0][key]"] == "reg_3480" and form["params[0][value]"] == "45"
    assert form["params[1][key]"] == "reg_3474" and form["params[1][value]"] == "0"
    assert form["params[0][change]"] == "1"
    # walidacja przed zapisem
    paths = [p for _, p in s.calls]
    assert paths.index("/pl/json/validate_params/") < paths.index("/pl/json/set_params/")


def test_set_unknown_param_rejected():
    s = FakeSession()
    c = api.EkontrolClient(s, "user", "dobre")
    dev = api.Device(serial="3333595", scheme="pg426p04")
    try:
        run(c.set_params(dev, {1300: 1}))
    except api.EkontrolError as e:
        assert "1300" in str(e)
        assert s.saved is None
        return
    raise AssertionError("powinien być błąd")


def test_fmt():
    assert api._fmt(20.5) == "20.5" and api._fmt(40.0) == "40" and api._fmt(True) == "1"


def test_range_check_blocks_write():
    s = FakeSession()
    c = api.EkontrolClient(s, "user", "dobre")
    dev = api.Device(serial="3333595", scheme="pg426p04", params=api.parse_params_map(MAP))
    for bad in ({1070: 99}, {1000: 5}, {130: 20}):
        try:
            run(c.set_params(dev, bad))
        except api.EkontrolError:
            continue
        raise AssertionError(f"{bad} powinno zostać zablokowane")
    assert s.saved is None
    run(c.set_params(dev, {1070: 45}))
    assert dict(s.saved)["params[0][value]"] == "45"


# ------------------------------------------------------- logowanie JSON (AJAX)
def test_json_login_success_lists_devices():
    s = FakeSession(json_login=True)
    c = api.EkontrolClient(s, "user", "dobre")
    assert run(c.list_devices()) == {"3333595": "pg426p04", "3461372": "g922p02"}
    assert ("GET", "/pl/") in s.calls  # strona z przekierowania
    cid, _ = run(c.get_values("3333595"))
    assert cid == "19687"


def test_json_login_bad_password():
    c = api.EkontrolClient(FakeSession(json_login=True), "user", "zle")
    try:
        run(c.login())
    except api.EkontrolAuthError as err:
        assert "Błędny login lub hasło" in str(err)
        return
    raise AssertionError("powinien być błąd logowania")


def test_json_login_captcha_is_not_auth_error():
    c = api.EkontrolClient(FakeSession(json_login=True, captcha=True), "user", "dobre")
    try:
        run(c.login())
    except api.EkontrolAuthError:
        raise AssertionError("captcha to nie zły login – nie wolno wywołać reauth")
    except api.EkontrolError as err:
        assert "reCAPTCHA" in str(err)
        return
    raise AssertionError("powinien być błąd")


def test_parse_login_response():
    assert api.parse_login_response('{"response":"error","message":"x"}') == {"response": "error", "message": "x"}
    assert api.parse_login_response("<html>") is None
    assert api.parse_login_response("[1]") is None


# ------------------------------------------------------------- harmonogramy
def test_program_roundtrip():
    # wartości CO1 Pn-Pt z instalacji demo: wł. 06-24, komfort 13-20
    hours = api.decode_program(16777152, 1040384)
    assert hours == "000000" + "1" * 7 + "2" * 7 + "1" * 4
    assert api.encode_program(hours) == (16777152, 1040384)
    assert api.decode_program(0, 0) == "0" * 24 and api.encode_program("2" * 24) == (16777215, 16777215)
    # komfort bez włączenia = wyłączone; brak odczytu = brak harmonogramu
    assert api.decode_program(0, 5) == "0" * 24
    assert api.decode_program(None, 0) is None


def test_program_rejects_bad_text():
    for bad in ("", "2" * 23, "2" * 25, "3" * 24, "2" * 24 + "\n"):
        try:
            api.encode_program(bad)
        except api.EkontrolError:
            continue
        raise AssertionError(f"{bad!r} powinno zostać odrzucone")


def test_set_hour_masks_form():
    s = FakeSession()
    c = api.EkontrolClient(s, "user", "dobre")
    dev = api.Device(serial="3333595", scheme="pg426p04", reg_ids={1198: "3059", 1210: "2799"})
    run(c.set_hour_masks(dev, {1198: 0b100000000000000001100000, 1210: 0}))
    # tak samo wysyła panel WWW: lista godzin, a pusta lista jest pomijana
    assert s.saved == [
        ("cont", "19687"),
        ("params[0][key]", "reg_3059"),
        ("params[0][value][]", "5"), ("params[0][value][]", "6"), ("params[0][value][]", "23"),
        ("params[0][change]", "1"),
        ("params[1][key]", "reg_2799"), ("params[1][change]", "1"),
    ]


def test_set_hour_masks_unknown_register():
    s = FakeSession()
    c = api.EkontrolClient(s, "user", "dobre")
    dev = api.Device(serial="3333595", scheme="pg426p04", reg_ids={1198: "3059"})
    try:
        run(c.set_hour_masks(dev, {1198: 1, 1210: 1}))
    except api.EkontrolError:
        assert s.saved is None
        return
    raise AssertionError("powinien być błąd")


def test_parse_updated_is_utc():
    ts = api.parse_updated("2026-12-16 13:30:09")
    assert ts.isoformat() == "2026-12-16T13:30:09+00:00"
    for bad in (None, "", "wczoraj"):
        assert api.parse_updated(bad) is None
