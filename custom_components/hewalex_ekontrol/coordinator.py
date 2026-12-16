"""Koordynator odpytujący ekontrol.pl dla jednego urządzenia."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, HomeAssistantError
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .api import (
    Device,
    EkontrolAuthError,
    EkontrolClient,
    EkontrolError,
    encode_program,
    parse_updated,
    register_values,
)
from .const import DOMAIN, MANUFACTURER, PCCO_PROGRAMS, PROGRAM_DAYS, ProgramDef, is_pcco

_LOGGER = logging.getLogger(__name__)


@dataclass
class EkontrolData:
    values: dict[int, Any]
    ext: dict[str, Any]
    updated: datetime | None  # UTC

    @property
    def updated_local(self) -> str | None:
        """Czas odczytu w strefie Home Assistant, do pokazania użytkownikowi."""
        if self.updated is None:
            return None
        return dt_util.as_local(self.updated).strftime("%Y-%m-%d %H:%M:%S")


class EkontrolCoordinator(DataUpdateCoordinator[EkontrolData]):
    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        client: EkontrolClient,
        device: Device,
        scan_interval: int,
        allow_control: bool,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN}_{device.serial}",
            update_interval=timedelta(seconds=scan_interval),
        )
        self.client = client
        self.device = device
        self.allow_control = allow_control

    @property
    def is_pcco(self) -> bool:
        return is_pcco(self.device.scheme)

    @property
    def device_info(self) -> dict[str, Any]:
        model = "Pompa ciepła PCCO" if self.is_pcco else self.device.scheme.upper()
        return {
            "identifiers": {(DOMAIN, self.device.serial)},
            "name": f"Hewalex {model}" if self.is_pcco else f"Hewalex {self.device.serial}",
            "manufacturer": MANUFACTURER,
            "model": model,
            "serial_number": self.device.serial,
            "configuration_url": f"https://ekontrol.pl/pl/{self.device.serial}/scheme/{self.device.scheme}",
        }

    async def async_setup(self) -> None:
        """Wczytuje słownik parametrów i (opcjonalnie) identyfikatory do zapisu."""
        try:
            cid, data = await self.client.get_values(self.device.serial)
            self.device.controller_id = cid
            self.device.type_id = int(data.get("type_id") or 0) or None
            if self.device.type_id:
                self.device.params = await self.client.get_params_map(self.device.type_id)
            if self.allow_control:
                try:
                    self.device.reg_ids = await self.client.get_reg_ids(self.device.serial)
                except EkontrolError as err:
                    _LOGGER.warning("Nie udało się pobrać listy nastaw: %s", err)
        except EkontrolAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except EkontrolError as err:
            raise UpdateFailed(str(err)) from err

    async def _async_update_data(self) -> EkontrolData:
        try:
            _, data = await self.client.get_values(self.device.serial)
            ext = await self.client.get_ext_params(self.device.serial)
        except EkontrolAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except EkontrolError as err:
            raise UpdateFailed(str(err)) from err
        return EkontrolData(register_values(data), ext, parse_updated(data.get("date_change")))

    async def async_set(self, values: dict[int, float | int]) -> None:
        self._require_control()
        try:
            await self.client.set_params(self.device, values)
        except EkontrolError as err:
            raise HomeAssistantError(f"Ekontrol: {err}") from err
        self._show_written(values)

    def program_editable(self, program: ProgramDef) -> bool:
        """Czy sterowanie jest włączone i ekontrol udostępnia wszystkie rejestry."""
        return self.allow_control and all(
            adr in self.device.reg_ids for pair in program.regs for adr in pair
        )

    async def async_set_schedule(self, circuit: str, days: dict[str, str]) -> None:
        """Zapisuje harmonogram obiegu; days = {"pn_pt": "0001222…", …}."""
        self._require_control()
        program = next((p for p in PCCO_PROGRAMS if p.circuit == circuit), None)
        if program is None or not self.is_pcco:
            raise HomeAssistantError(f"To urządzenie nie ma harmonogramu {circuit}")
        if not days:
            raise HomeAssistantError("Podaj harmonogram dla co najmniej jednej grupy dni")
        masks: dict[int, int] = {}
        try:
            for day, (status_adr, mode_adr) in zip(PROGRAM_DAYS, program.regs):
                if day in days:
                    masks[status_adr], masks[mode_adr] = encode_program(days[day])
            await self.client.set_hour_masks(self.device, masks)
        except EkontrolError as err:
            raise HomeAssistantError(f"Ekontrol: {err}") from err
        self._show_written(masks)

    def _require_control(self) -> None:
        if not self.allow_control:
            raise HomeAssistantError(
                "Sterowanie jest wyłączone – włącz je w opcjach integracji Hewalex Ekontrol."
            )

    def _show_written(self, values: dict[int, Any]) -> None:
        # od razu pokaż nową wartość; sterownik potwierdzi ją przy kolejnym odczycie
        if self.data:
            self.data.values.update(values)
            self.async_set_updated_data(self.data)
