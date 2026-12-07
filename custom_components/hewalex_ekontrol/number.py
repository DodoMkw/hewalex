"""Nastawy liczbowe (temperatury CWU/CO, krzywa grzewcza)."""
from __future__ import annotations

from homeassistant.components.number import NumberDeviceClass, NumberEntity, NumberMode
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import UnitOfTemperature
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import PCCO_NUMBERS, NumberDef
from .coordinator import EkontrolCoordinator
from .entity import EkontrolEntity, present


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    entities = []
    for coord in entry.runtime_data.values():
        if not (coord.allow_control and coord.is_pcco):
            continue
        for d in PCCO_NUMBERS:
            if present(coord, d.adr) and d.adr in coord.device.reg_ids:
                entities.append(ParamNumber(coord, d))
    async_add_entities(entities)


class ParamNumber(EkontrolEntity, NumberEntity):
    _attr_mode = NumberMode.BOX

    def __init__(self, coord: EkontrolCoordinator, d: NumberDef) -> None:
        super().__init__(coord, d.key, d.name)
        self._d = d
        p = coord.device.params.get(d.adr)
        # zakres ze słownika ekontrol, jeśli węższy niż nasz domyślny
        lo = max(d.min, p.min) if p and p.min is not None else d.min
        hi = min(d.max, p.max) if p and p.max is not None else d.max
        self._attr_native_min_value = lo if lo < hi else d.min
        self._attr_native_max_value = hi if lo < hi else d.max
        self._attr_native_step = d.step
        if d.unit == "°C":
            self._attr_device_class = NumberDeviceClass.TEMPERATURE
            self._attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS

    @property
    def native_value(self) -> float | None:
        v = self.reg(self._d.adr)
        return None if v is None else float(v)

    async def async_set_native_value(self, value: float) -> None:
        await self.coordinator.async_set({self._d.adr: value})
