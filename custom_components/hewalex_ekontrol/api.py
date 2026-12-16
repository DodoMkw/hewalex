"""Klient serwisu ekontrol.pl (Hewalex).

Nieoficjalne API odczytane z panelu WWW:
  POST /pl/login/                         logowanie (userLogin, userPassword)
  GET  /api/device/values?serial=S        bieżące wartości {controller_id: {pXXX: wartość}}
  GET  /api/device/ext-params?serial=S    liczniki czasu pracy
  GET  /public/js/controllers_map/T_pl.js słownik parametrów dla typu sterownika T
  GET  /pl/S/settings/                    strona ustawień ($scope.reg1: adres -> id parametru)
  POST /pl/json/validate_params/          walidacja nastaw
  POST /pl/json/set_params/               zapis nastaw

Moduł nie zależy od Home Assistant, więc da się go testować i używać samodzielnie.
"""
from __future__ import annotations

import html
import json
import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import aiohttp

_LOGGER = logging.getLogger(__name__)

BASE_URL = "https://ekontrol.pl"
LANG = "pl"
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)

_DEVICE_LINK_RE = re.compile(r"/[a-z]{2}/(\d+)/scheme/([a-z0-9_]+)")
_REG1_RE = re.compile(r"\$scope\.reg1\s*=\s*\{(.*?)\};", re.S)
_PAIR_RE = re.compile(r"'([^']+)'\s*:\s*'([^']*)'")
_TAG_RE = re.compile(r"<[^>]+>")
_CAPTCHA_RE = re.compile(r"captcha|robot", re.I)


class EkontrolError(Exception):
    """Ogólny błąd komunikacji."""


class EkontrolAuthError(EkontrolError):
    """Zły login/hasło albo wygasła sesja."""


def clean_name(raw: str) -> str:
    """Usuwa HTML i podkreślenia z nazw parametrów."""
    txt = html.unescape(_TAG_RE.sub("", raw or "")).replace("\xa0", " ")
    txt = txt.replace("_", " ")
    txt = re.sub(r"\s+", " ", txt).strip(" .")
    return txt[:1].upper() + txt[1:] if txt else txt


@dataclass
class Param:
    """Opis jednego parametru sterownika (ze słownika ekontrol)."""

    adr: int
    name: str
    multiplier: float = 1
    writable: bool = False
    unit: str = ""
    options: dict[int, str] | None = None  # wartości wyliczeniowe
    bits: list[str] | None = None  # znaczenie bitów (rejestry stanu)
    min: float | None = None
    max: float | None = None

    @property
    def is_time_program(self) -> bool:
        return bool(self.options) and len(self.options) == 24 and "00-01" in (
            self.options.get(0, "")
        )


@dataclass
class Device:
    serial: str
    scheme: str  # np. pg426p04
    controller_id: str | None = None
    type_id: int | None = None
    params: dict[int, Param] = field(default_factory=dict)
    reg_ids: dict[int, str] = field(default_factory=dict)  # adres -> id do zapisu


def parse_params_map(raw: dict[str, Any]) -> dict[int, Param]:
    out: dict[int, Param] = {}
    for key, item in raw.items():
        try:
            adr = int(key)
        except ValueError:
            continue
        opts = item.get("form_array")
        options: dict[int, str] | None = None
        if isinstance(opts, list) and opts:
            options = {i: clean_name(str(v)) for i, v in enumerate(opts)}
        elif isinstance(opts, dict) and opts:
            options = {int(k): clean_name(str(v)) for k, v in opts.items()}
        bits = item.get("array_bits_text")
        out[adr] = Param(
            adr=adr,
            name=clean_name(item.get("name", f"Parametr {adr}")),
            multiplier=item.get("multiplier") or 1,
            writable="w" in str(item.get("action", "")),
            unit=(item.get("unit") or "").replace("˚", "°"),
            options=options,
            bits=[clean_name(b) for b in bits] if isinstance(bits, list) else None,
            min=item.get("min"),
            max=item.get("max"),
        )
    return out


def parse_login_response(text: str) -> dict[str, Any] | None:
    """Odpowiedź JSON z /pl/login/ albo None, gdy serwer zwrócił HTML."""
    try:
        data = json.loads(text)
    except ValueError:
        return None
    return data if isinstance(data, dict) and "response" in data else None


def parse_reg_ids(page: str) -> dict[int, str]:
    m = _REG1_RE.search(page)
    if not m:
        return {}
    out: dict[int, str] = {}
    for k, v in _PAIR_RE.findall(m.group(1)):
        if k.isdigit():
            out[int(k)] = v
    return out


def parse_devices(page: str) -> dict[str, str]:
    """Zwraca {serial: scheme} na podstawie linków w panelu."""
    return {s: sch for s, sch in _DEVICE_LINK_RE.findall(page)}


def parse_values(payload: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Rozpakowuje odpowiedź /api/device/values -> (controller_id, dane)."""
    if not isinstance(payload, dict) or not payload:
        raise EkontrolError("pusta odpowiedź z /api/device/values")
    controller_id, data = next(iter(payload.items()))
    if not isinstance(data, dict):
        raise EkontrolError("nieoczekiwany format danych")
    return str(controller_id), data


def parse_updated(raw: Any) -> datetime | None:
    """Czas ostatniej paczki danych (date_change). Ekontrol podaje go w UTC."""
    try:
        return datetime.strptime(raw, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def register_values(data: dict[str, Any]) -> dict[int, Any]:
    """{'p130': 14.2, ...} -> {130: 14.2}"""
    out: dict[int, Any] = {}
    for k, v in data.items():
        if len(k) > 1 and k[0] == "p" and k[1:].isdigit():
            out[int(k[1:])] = v
    return out


# ------------------------------------------------------------- harmonogramy
# Program godzinowy to dwa rejestry 24-bitowe na grupę dni (bit 0 = 00-01):
# "włącz/wyłącz" i "eko/komfort". Na zewnątrz używamy 24 znaków, po jednym na
# godzinę: 0 = wyłączone, 1 = eko, 2 = komfort (jak suwaki na ekontrol.pl).
def decode_program(status: Any, mode: Any) -> str | None:
    """(maska wł./wył., maska eko/komfort) -> np. '000000222222221111112200'."""
    try:
        s, m = int(status), int(mode)
    except (TypeError, ValueError):
        return None
    return "".join(
        "0" if not s >> h & 1 else "2" if m >> h & 1 else "1" for h in range(24)
    )


def encode_program(hours: str) -> tuple[int, int]:
    """Odwrotność decode_program. Błąd, gdy zapis nie ma 24 znaków 0/1/2."""
    if not re.fullmatch(r"[012]{24}", hours):
        raise EkontrolError(
            "harmonogram musi mieć 24 znaki 0/1/2 (0 = wyłączone, 1 = eko, 2 = komfort)"
        )
    status = sum(1 << h for h, c in enumerate(hours) if c != "0")
    mode = sum(1 << h for h, c in enumerate(hours) if c == "2")
    return status, mode


class EkontrolClient:
    def __init__(
        self, session: aiohttp.ClientSession, username: str, password: str
    ) -> None:
        self._session = session
        self._username = username
        self._password = password
        self._logged_in = False
        self._maps: dict[int, dict[int, Param]] = {}

    # ---------------------------------------------------------------- HTTP
    async def _request(self, method: str, path: str, **kw) -> aiohttp.ClientResponse:
        headers = kw.pop("headers", {})
        headers.setdefault("User-Agent", USER_AGENT)
        headers.setdefault("Referer", f"{BASE_URL}/{LANG}/")
        try:
            resp = await self._session.request(
                method,
                BASE_URL + path,
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=30),
                **kw,
            )
        except (aiohttp.ClientError, TimeoutError) as err:
            raise EkontrolError(f"błąd połączenia: {err}") from err
        if resp.status in (401, 403):
            body = await resp.text()
            if "cf-" in body or "Cloudflare" in body:
                raise EkontrolError(
                    "Cloudflare zablokował zapytanie (HTTP %s)" % resp.status
                )
            raise EkontrolAuthError(f"HTTP {resp.status}")
        if resp.status >= 400:
            raise EkontrolError(f"HTTP {resp.status} dla {path}")
        return resp

    async def _get_text(self, path: str) -> str:
        resp = await self._request("GET", path)
        text = await resp.text()
        if "/login/" in str(resp.url) and 'id="loginForm"' in text:
            self._logged_in = False
            raise EkontrolAuthError("sesja wygasła")
        return text

    async def _get_json(self, path: str) -> Any:
        resp = await self._request(
            "GET", path, headers={"Accept": "application/json, text/plain, */*"}
        )
        text = await resp.text()
        try:
            return json.loads(text)
        except ValueError as err:
            if "loginForm" in text or "/login/" in str(resp.url):
                self._logged_in = False
                raise EkontrolAuthError("sesja wygasła") from err
            raise EkontrolError(f"odpowiedź {path} to nie JSON") from err

    # --------------------------------------------------------------- login
    async def login(self) -> str:
        """Loguje i zwraca HTML strony po zalogowaniu (z linkami do urządzeń).

        Od 2026 r. formularz jest wysyłany AJAX-em (z tokenem reCAPTCHA v3)
        i serwer odpowiada JSON-em {"response": "success"|"error", "message",
        "redirect"}. Starszą odpowiedź HTML (strona panelu) też obsługujemy.
        """
        await self._request("GET", f"/{LANG}/login/")  # ciasteczka sesji
        resp = await self._request(
            "POST",
            f"/{LANG}/login/",
            data={
                "userLogin": self._username,
                "ldapUserLogin": "",
                "userPassword": self._password,
                "submit_login": "zaloguj",
                "AdBlockDetected": "false",
            },
            headers={
                "Referer": f"{BASE_URL}/{LANG}/login/",
                "X-Requested-With": "XMLHttpRequest",
                "Accept": "application/json, text/javascript, */*; q=0.01",
            },
        )
        page = await resp.text()
        result = parse_login_response(page)
        if result is None:  # dawna odpowiedź HTML
            if f"/{LANG}/logoff/" not in page:
                raise EkontrolAuthError("logowanie nieudane – sprawdź login i hasło")
            self._logged_in = True
            return page

        message = clean_name(str(result.get("message") or ""))
        if result.get("response") != "success":
            _LOGGER.debug("ekontrol odrzucił logowanie: %s", result)
            if _CAPTCHA_RE.search(message):
                raise EkontrolError(f"ekontrol wymaga potwierdzenia reCAPTCHA: {message}")
            raise EkontrolAuthError(f"logowanie nieudane: {message or 'sprawdź login i hasło'}")

        self._logged_in = True
        # strona, na którą przekierowuje panel – zawiera linki do urządzeń
        redirect = str(result.get("redirect") or f"/{LANG}/")
        if redirect.startswith(BASE_URL):
            redirect = redirect[len(BASE_URL):]
        if not redirect.startswith("/"):
            redirect = f"/{LANG}/"
        try:
            return await self._get_text(redirect)
        except EkontrolAuthError:
            raise
        except EkontrolError as err:
            _LOGGER.debug("Nie udało się pobrać strony po zalogowaniu: %s", err)
            return ""

    async def _ensure_login(self) -> None:
        if not self._logged_in:
            await self.login()

    async def _with_relogin(self, coro_factory):
        await self._ensure_login()
        try:
            return await coro_factory()
        except EkontrolAuthError:
            _LOGGER.debug("Sesja wygasła, loguję ponownie")
            await self.login()
            return await coro_factory()

    # ------------------------------------------------------------- odczyty
    async def list_devices(self) -> dict[str, str]:
        page = await self.login()
        devices = parse_devices(page)
        if not devices:
            page = await self._get_text(f"/{LANG}/")
            devices = parse_devices(page)
        return devices

    async def get_values(self, serial: str) -> tuple[str, dict[str, Any]]:
        payload = await self._with_relogin(
            lambda: self._get_json(f"/api/device/values?serial={serial}")
        )
        return parse_values(payload)

    async def get_ext_params(self, serial: str) -> dict[str, Any]:
        try:
            payload = await self._with_relogin(
                lambda: self._get_json(f"/api/device/ext-params?serial={serial}")
            )
            _, data = parse_values(payload)
            return data
        except EkontrolError as err:
            _LOGGER.debug("ext-params niedostępne: %s", err)
            return {}

    async def get_params_map(self, type_id: int) -> dict[int, Param]:
        if type_id not in self._maps:
            raw = await self._with_relogin(
                lambda: self._get_json(f"/public/js/controllers_map/{type_id}_{LANG}.js")
            )
            self._maps[type_id] = parse_params_map(raw)
        return self._maps[type_id]

    async def get_reg_ids(self, serial: str) -> dict[int, str]:
        page = await self._with_relogin(
            lambda: self._get_text(f"/{LANG}/{serial}/settings/")
        )
        return parse_reg_ids(page)

    # --------------------------------------------------------------- zapis
    async def set_params(
        self, device: Device, values: dict[int, float | int]
    ) -> None:
        """Zapisuje nastawy. Wartości w jednostkach wyświetlanych (np. 45 = 45°C)."""
        # Serwer nie pilnuje zakresów (przyjmuje np. 99°C), więc sprawdzamy sami.
        for adr, value in values.items():
            p = device.params.get(adr)
            if p is None:
                continue
            if not p.writable:
                raise EkontrolError(f"Parametr {adr} ({p.name}) jest tylko do odczytu")
            if p.min is not None and value < p.min or p.max is not None and value > p.max:
                raise EkontrolError(
                    f"Wartość {value} poza zakresem {p.min}–{p.max} dla: {p.name}"
                )
            if p.options and int(value) not in p.options:
                raise EkontrolError(f"Niedozwolona wartość {value} dla: {p.name}")
        if not device.reg_ids:
            device.reg_ids = await self.get_reg_ids(device.serial)
        if not device.controller_id:
            device.controller_id, _ = await self.get_values(device.serial)

        form_validate: list[tuple[str, str]] = [("cont", device.controller_id)]
        form_set: list[tuple[str, str]] = [("cont", device.controller_id)]
        for i, (adr, value) in enumerate(values.items()):
            reg_id = device.reg_ids.get(adr)
            if reg_id is None:
                raise EkontrolError(
                    f"Parametru {adr} nie można zmieniać przez ekontrol (brak w ustawieniach)"
                )
            val = _fmt(value)
            form_validate += [(f"params[{i}][id]", reg_id), (f"params[{i}][value]", val)]
            form_set += [
                (f"params[{i}][key]", f"reg_{reg_id}"),
                (f"params[{i}][value]", val),
                (f"params[{i}][change]", "1"),
            ]

        async def _do() -> None:
            hdrs = self._write_headers(device)
            vresp = await self._request(
                "POST", f"/{LANG}/json/validate_params/", data=form_validate, headers=hdrs
            )
            vtext = await vresp.text()
            try:
                vres = json.loads(vtext)
            except ValueError as err:
                if "loginForm" in vtext:
                    self._logged_in = False
                    raise EkontrolAuthError("sesja wygasła") from err
                vres = {}
            if vres.get("success") is False or vres.get("errors"):
                raise EkontrolError(f"ekontrol odrzucił wartość: {vres.get('errors')}")
            await self._post_set_params(device, form_set)

        await self._with_relogin(_do)

    async def set_hour_masks(self, device: Device, masks: dict[int, int]) -> None:
        """Zapisuje rejestry programów godzinowych (maski 24-bitowe).

        Panel WWW wysyła je inaczej niż zwykłe nastawy: jako listę włączonych
        godzin (value[]=6, value[]=7…), a pustą listę pomija. Robimy to samo.
        """
        if not device.reg_ids:
            device.reg_ids = await self.get_reg_ids(device.serial)
        if not device.controller_id:
            device.controller_id, _ = await self.get_values(device.serial)
        form: list[tuple[str, str]] = [("cont", device.controller_id)]
        for i, (adr, mask) in enumerate(masks.items()):
            reg_id = device.reg_ids.get(adr)
            if reg_id is None:
                raise EkontrolError(
                    f"Harmonogramu {adr} nie można zmieniać przez ekontrol (brak w ustawieniach)"
                )
            form.append((f"params[{i}][key]", f"reg_{reg_id}"))
            form += [(f"params[{i}][value][]", str(h)) for h in range(24) if mask >> h & 1]
            form.append((f"params[{i}][change]", "1"))
        await self._with_relogin(lambda: self._post_set_params(device, form))

    @staticmethod
    def _write_headers(device: Device) -> dict[str, str]:
        return {
            "Referer": f"{BASE_URL}/{LANG}/{device.serial}/settings/",
            "X-Requested-With": "XMLHttpRequest",
            "Accept": "application/json, text/plain, */*",
        }

    async def _post_set_params(self, device: Device, form: list[tuple[str, str]]) -> None:
        resp = await self._request(
            "POST",
            f"/{LANG}/json/set_params/",
            data=form,
            headers=self._write_headers(device),
        )
        text = await resp.text()
        try:
            result = json.loads(text)
        except ValueError as err:
            if "loginForm" in text:
                self._logged_in = False
                raise EkontrolAuthError("sesja wygasła") from err
            raise EkontrolError("nieoczekiwana odpowiedź przy zapisie") from err
        if not result.get("success"):
            raise EkontrolError(
                clean_name(str(result.get("message") or "zapis nieudany"))
            )


def _fmt(value: float | int) -> str:
    if isinstance(value, bool):
        return "1" if value else "0"
    if float(value).is_integer():
        return str(int(value))
    return f"{value:.1f}"
