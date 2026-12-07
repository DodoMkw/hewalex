"""Wybór trybu (grzanie/chłodzenie, sposób sterowania CO)."""
from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import PCCO_SELECTS
from .coordinator import EkontrolCoordinator
from .entity import EkontrolEntity, present


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    entities = []
    for coord in entry.runtime_data.values():
        if not (coord.allow_control and coord.is_pcco):
            continue
        for adr, key, name in PCCO_SELECTS:
            p = coord.device.params.get(adr)
            if p and p.options and present(coord, adr) and adr in coord.device.reg_ids:
                entities.append(ParamSelect(coord, adr, key, name, p.options))
    async_add_entities(entities)


class ParamSelect(EkontrolEntity, SelectEntity):
    def __init__(self, coord: EkontrolCoordinator, adr: int, key: str, name: str, options: dict[int, str]) -> None:
        super().__init__(coord, key, name)
        self._adr = adr
        self._map = options
        self._rev = {v: k for k, v in options.items()}
        self._attr_options = list(self._rev)

    @property
    def current_option(self) -> str | None:
        v = self.reg(self._adr)
        try:
            return self._map.get(int(v))
        except (TypeError, ValueError):
            return None

    async def async_select_option(self, option: str) -> None:
        await self.coordinator.async_set({self._adr: self._rev[option]})
