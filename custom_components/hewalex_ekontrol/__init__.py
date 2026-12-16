"""Integracja Hewalex Ekontrol (ekontrol.pl) dla Home Assistant."""
from __future__ import annotations

from pathlib import Path

import aiohttp
import voluptuous as vol

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME, Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ConfigEntryAuthFailed, ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_create_clientsession
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .api import Device, EkontrolAuthError, EkontrolClient, EkontrolError
from .const import (
    CONF_ALLOW_CONTROL,
    CONF_DEVICES,
    CONF_SCAN_INTERVAL,
    DEFAULT_SCAN_INTERVAL,
    DOMAIN,
    PCCO_PROGRAMS,
    PROGRAM_DAYS,
    SERVICE_SET_PARAMETER,
    SERVICE_SET_SCHEDULE,
)
from .coordinator import EkontrolCoordinator

PLATFORMS = [
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.SWITCH,
    Platform.NUMBER,
    Platform.SELECT,
]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

FRONTEND_URL = f"/{DOMAIN}/hewalex-ekontrol.js"
FRONTEND_FILE = Path(__file__).parent / "frontend" / "hewalex-ekontrol.js"

SET_PARAMETER_SCHEMA = vol.Schema(
    {
        vol.Required("serial"): cv.string,
        vol.Required("register"): vol.Coerce(int),
        vol.Required("value"): vol.Coerce(float),
    }
)

SET_SCHEDULE_SCHEMA = vol.Schema(
    {
        vol.Required("serial"): cv.string,
        vol.Required("circuit"): vol.In([p.circuit for p in PCCO_PROGRAMS]),
        **{vol.Optional(day): cv.string for day in PROGRAM_DAYS},
    }
)


def _coordinator(hass: HomeAssistant, serial: str) -> EkontrolCoordinator:
    for coords in hass.data.get(DOMAIN, {}).values():
        if serial in coords:
            return coords[serial]
    raise HomeAssistantError(f"Nie znaleziono urządzenia {serial}")


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Udostępnia karty Lovelace (schemat pompy i strategię dashboardu).

    Plik JS ładuje się automatycznie w interfejsie – nie trzeba dodawać zasobu.
    Parametr ?v= wymusza odświeżenie pamięci podręcznej przeglądarki po aktualizacji.
    """
    integration = await async_get_integration(hass, DOMAIN)
    await hass.http.async_register_static_paths(
        [StaticPathConfig(FRONTEND_URL, str(FRONTEND_FILE), cache_headers=False)]
    )
    add_extra_js_url(hass, f"{FRONTEND_URL}?v={integration.version}")
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    session = async_create_clientsession(
        hass, cookie_jar=aiohttp.CookieJar(unsafe=False)
    )
    client = EkontrolClient(
        session, entry.data[CONF_USERNAME], entry.data[CONF_PASSWORD]
    )
    try:
        await client.login()
    except EkontrolAuthError as err:
        raise ConfigEntryAuthFailed(str(err)) from err
    except EkontrolError as err:
        raise ConfigEntryNotReady(str(err)) from err

    scan = entry.options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL)
    allow = entry.options.get(CONF_ALLOW_CONTROL, entry.data.get(CONF_ALLOW_CONTROL, False))

    coordinators: dict[str, EkontrolCoordinator] = {}
    for serial, scheme in entry.data[CONF_DEVICES].items():
        coord = EkontrolCoordinator(
            hass, entry, client, Device(serial=serial, scheme=scheme), scan, allow
        )
        await coord.async_setup()
        await coord.async_config_entry_first_refresh()
        coordinators[serial] = coord

    entry.runtime_data = coordinators
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coordinators

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_reload))

    if not hass.services.has_service(DOMAIN, SERVICE_SET_PARAMETER):

        async def _set_parameter(call: ServiceCall) -> None:
            coord = _coordinator(hass, call.data["serial"])
            adr = call.data["register"]
            param = coord.device.params.get(adr)
            if param and not param.writable:
                raise HomeAssistantError(f"Parametr {adr} jest tylko do odczytu")
            await coord.async_set({adr: call.data["value"]})

        async def _set_schedule(call: ServiceCall) -> None:
            coord = _coordinator(hass, call.data["serial"])
            days = {day: call.data[day] for day in PROGRAM_DAYS if day in call.data}
            await coord.async_set_schedule(call.data["circuit"], days)

        hass.services.async_register(
            DOMAIN, SERVICE_SET_PARAMETER, _set_parameter, schema=SET_PARAMETER_SCHEMA
        )
        hass.services.async_register(
            DOMAIN, SERVICE_SET_SCHEDULE, _set_schedule, schema=SET_SCHEDULE_SCHEMA
        )
    return True


async def _async_reload(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        hass.data.get(DOMAIN, {}).pop(entry.entry_id, None)
        if not hass.data.get(DOMAIN):
            hass.services.async_remove(DOMAIN, SERVICE_SET_PARAMETER)
            hass.services.async_remove(DOMAIN, SERVICE_SET_SCHEDULE)
    return ok
