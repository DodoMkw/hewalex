"""Czujniki binarne: praca sprężarki, pomp, grzałek, rozmrażanie, alarm, połączenie."""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import ALARM_REGISTERS, PCCO_BINARY, BitDef
from .coordinator import EkontrolCoordinator
from .entity import EkontrolEntity, present
from .sensor import active_bits


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    entities: list[BinarySensorEntity] = []
    for coord in entry.runtime_data.values():
        if coord.is_pcco:
            entities += [BitSensor(coord, d) for d in PCCO_BINARY if present(coord, d.adr)]
            if present(coord, 322):
                entities.append(CompressorSensor(coord))
            if present(coord, 332):
                entities.append(DefrostSensor(coord))
            if any(present(coord, a) for a in ALARM_REGISTERS):
                entities.append(AlarmSensor(coord))
        entities.append(OnlineSensor(coord))
    async_add_entities(entities)


class BitSensor(EkontrolEntity, BinarySensorEntity):
    def __init__(self, coord: EkontrolCoordinator, d: BitDef) -> None:
        super().__init__(coord, d.key, d.name)
        self._d = d
        if d.device_class:
            self._attr_device_class = BinarySensorDeviceClass(d.device_class)

    @property
    def is_on(self) -> bool | None:
        v = self.reg(self._d.adr)
        try:
            return bool(int(v) >> self._d.bit & 1)
        except (TypeError, ValueError):
            return None


class CompressorSensor(EkontrolEntity, BinarySensorEntity):
    _attr_device_class = BinarySensorDeviceClass.RUNNING
    _attr_icon = "mdi:heat-pump"

    def __init__(self, coord: EkontrolCoordinator) -> None:
        super().__init__(coord, "sprezarka", "Sprężarka")

    @property
    def is_on(self) -> bool | None:
        hz, level = self.reg(322), self.reg(200)
        if hz is None and level is None:
            return None
        return bool((hz or 0) > 0 or (level or 0) > 0)


class DefrostSensor(EkontrolEntity, BinarySensorEntity):
    _attr_device_class = BinarySensorDeviceClass.RUNNING
    _attr_icon = "mdi:snowflake-melt"

    def __init__(self, coord: EkontrolCoordinator) -> None:
        super().__init__(coord, "rozmrazanie", "Rozmrażanie")

    @property
    def is_on(self) -> bool | None:
        v = self.reg(332)
        return None if v is None else bool(v)


class AlarmSensor(EkontrolEntity, BinarySensorEntity):
    _attr_device_class = BinarySensorDeviceClass.PROBLEM

    def __init__(self, coord: EkontrolCoordinator) -> None:
        super().__init__(coord, "alarm", "Alarm")

    @property
    def is_on(self) -> bool:
        params = self.coordinator.device.params
        return any(
            active_bits(self.reg(a), params[a].bits if a in params else None, only_named=True)
            for a in ALARM_REGISTERS
        )

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        params = self.coordinator.device.params
        alarms: list[str] = []
        for a in ALARM_REGISTERS:
            alarms += active_bits(self.reg(a), params[a].bits if a in params else None, only_named=True)
        return {"alarmy": alarms}


class OnlineSensor(EkontrolEntity, BinarySensorEntity):
    """Czy modem EKO-LAN wysyła świeże dane (odczyt nie starszy niż 15 min)."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coord: EkontrolCoordinator) -> None:
        super().__init__(coord, "modem_online", "Modem online")

    @property
    def is_on(self) -> bool | None:
        data = self.coordinator.data
        if not data or not data.updated:
            return None
        try:
            ts = datetime.strptime(data.updated, "%Y-%m-%d %H:%M:%S")
        except ValueError:
            return None
        ts = ts.replace(tzinfo=dt_util.get_time_zone("Europe/Warsaw"))
        return dt_util.now() - ts < timedelta(minutes=15)

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        return super().extra_state_attributes
