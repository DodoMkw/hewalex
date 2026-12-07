"""Konfiguracja przez interfejs HA: login, hasło, wybór urządzeń."""
from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import logging

import aiohttp
import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from homeassistant.core import callback
from homeassistant.helpers import selector
from homeassistant.helpers.aiohttp_client import async_create_clientsession

from .api import EkontrolAuthError, EkontrolClient, EkontrolError
from .const import (
    CONF_ALLOW_CONTROL,
    CONF_DEVICES,
    CONF_SCAN_INTERVAL,
    DEFAULT_SCAN_INTERVAL,
    DOMAIN,
    MIN_SCAN_INTERVAL,
)

_LOGGER = logging.getLogger(__name__)

SCHEME_NAMES = {"pg426": "Pompa ciepła PCCO", "g922": "Licznik energii", "g422": "Solar / PCWU"}


def _label(serial: str, scheme: str) -> str:
    for prefix, name in SCHEME_NAMES.items():
        if scheme.lstrip("p").startswith(prefix.lstrip("p")):
            return f"{name} ({serial}, {scheme})"
    return f"{serial} ({scheme})"


class EkontrolConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    def __init__(self) -> None:
        self._creds: dict[str, Any] = {}
        self._devices: dict[str, str] = {}

    async def _fetch_devices(self, username: str, password: str) -> dict[str, str]:
        # Osobna sesja (własne ciasteczka) tylko na czas sprawdzenia logowania.
        # Korzysta ze wspólnego konektora HA, więc jej nie zamykamy (HA to zgłasza
        # jako błąd), tylko odłączamy po użyciu – zgodnie z async_create_clientsession.
        session = async_create_clientsession(
            self.hass, auto_cleanup=False, cookie_jar=aiohttp.CookieJar()
        )
        try:
            return await EkontrolClient(session, username, password).list_devices()
        finally:
            session.detach()

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            await self.async_set_unique_id(user_input[CONF_USERNAME].lower())
            self._abort_if_unique_id_configured()
            try:
                self._devices = await self._fetch_devices(
                    user_input[CONF_USERNAME], user_input[CONF_PASSWORD]
                )
            except EkontrolAuthError as err:
                _LOGGER.warning("Logowanie do ekontrol.pl nieudane: %s", err)
                errors["base"] = "invalid_auth"
            except EkontrolError as err:
                _LOGGER.warning("Błąd połączenia z ekontrol.pl: %s", err)
                errors["base"] = "cannot_connect"
            else:
                if not self._devices:
                    errors["base"] = "no_devices"
                else:
                    self._creds = user_input
                    return await self.async_step_devices()

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_USERNAME): str,
                    vol.Required(CONF_PASSWORD): selector.TextSelector(
                        selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
                    ),
                    vol.Optional(CONF_ALLOW_CONTROL, default=False): bool,
                }
            ),
            errors=errors,
        )

    async def async_step_devices(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            chosen = {s: self._devices[s] for s in user_input[CONF_DEVICES]}
            return self.async_create_entry(
                title=f"Ekontrol ({self._creds[CONF_USERNAME]})",
                data={**self._creds, CONF_DEVICES: chosen},
            )
        options = [
            selector.SelectOptionDict(value=s, label=_label(s, sch))
            for s, sch in self._devices.items()
        ]
        return self.async_show_form(
            step_id="devices",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_DEVICES, default=list(self._devices)): selector.SelectSelector(
                        selector.SelectSelectorConfig(options=options, multiple=True)
                    )
                }
            ),
        )

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        entry = self._get_reauth_entry()
        if user_input is not None:
            try:
                await self._fetch_devices(entry.data[CONF_USERNAME], user_input[CONF_PASSWORD])
            except EkontrolAuthError as err:
                _LOGGER.warning("Logowanie do ekontrol.pl nieudane: %s", err)
                errors["base"] = "invalid_auth"
            except EkontrolError as err:
                _LOGGER.warning("Błąd połączenia z ekontrol.pl: %s", err)
                errors["base"] = "cannot_connect"
            else:
                return self.async_update_reload_and_abort(
                    entry, data_updates={CONF_PASSWORD: user_input[CONF_PASSWORD]}
                )
        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({vol.Required(CONF_PASSWORD): str}),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return EkontrolOptionsFlow()


class EkontrolOptionsFlow(OptionsFlow):
    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        opts = self.config_entry.options
        data = self.config_entry.data
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_SCAN_INTERVAL,
                        default=opts.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL),
                    ): vol.All(vol.Coerce(int), vol.Range(min=MIN_SCAN_INTERVAL, max=3600)),
                    vol.Required(
                        CONF_ALLOW_CONTROL,
                        default=opts.get(CONF_ALLOW_CONTROL, data.get(CONF_ALLOW_CONTROL, False)),
                    ): bool,
                }
            ),
        )
