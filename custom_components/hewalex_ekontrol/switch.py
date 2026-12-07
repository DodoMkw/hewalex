"""Przełączniki (tylko gdy włączono sterowanie w opcjach)."""
from __future__ import annotations

from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import PCCO_SWITCHES
from .coordinator import EkontrolCoordinator
from .entity import EkontrolEntity, present


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    entities = []
    for coord in entry.runtime_data.values():
        if not (coord.allow_control and coord.is_pcco):
            continue
        for adr, key, name in PCCO_SWITCHES:
            if present(coord, adr) and adr in coord.device.reg_ids:
                entities.append(ParamSwitch(coord, adr, key, name))
    async_add_entities(entities)


class ParamSwitch(EkontrolEntity, SwitchEntity):
    def __init__(self, coord: EkontrolCoordinator, adr: int, key: str, name: str) -> None:
        super().__init__(coord, key, name)
        self._adr = adr

    @property
    def is_on(self) -> bool | None:
        v = self.reg(self._adr)
        return None if v is None else bool(int(v))

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.async_set({self._adr: 1})

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.async_set({self._adr: 0})
