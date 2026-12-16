"""Czujniki: temperatury, parametry sprężarki, liczniki i wszystkie pozostałe rejestry."""
from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory, UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .api import Param, decode_program
from .const import (
    ALARM_REGISTERS,
    EXT_COUNTERS,
    PCCO_BINARY,
    PCCO_BITFIELD_SENSORS,
    PCCO_ENUM_SENSORS,
    PCCO_NUMBERS,
    PCCO_PROGRAMS,
    PCCO_SELECTS,
    PCCO_SENSORS,
    PCCO_SWITCHES,
    PROGRAM_DAYS,
    SKIP_REGISTERS,
    ProgramDef,
    SensorDef,
)
from .coordinator import EkontrolCoordinator
from .entity import EkontrolEntity, present

UNIT_CLASS: dict[str, tuple[SensorDeviceClass | None, str | None, SensorStateClass | None]] = {
    "°C": (SensorDeviceClass.TEMPERATURE, UnitOfTemperature.CELSIUS, SensorStateClass.MEASUREMENT),
    "C": (SensorDeviceClass.TEMPERATURE, UnitOfTemperature.CELSIUS, SensorStateClass.MEASUREMENT),
    "V": (SensorDeviceClass.VOLTAGE, "V", SensorStateClass.MEASUREMENT),
    "A": (SensorDeviceClass.CURRENT, "A", SensorStateClass.MEASUREMENT),
    "Hz": (SensorDeviceClass.FREQUENCY, "Hz", SensorStateClass.MEASUREMENT),
    "W": (SensorDeviceClass.POWER, "W", SensorStateClass.MEASUREMENT),
    "kW": (SensorDeviceClass.POWER, "kW", SensorStateClass.MEASUREMENT),
    "Wh": (SensorDeviceClass.ENERGY, "Wh", SensorStateClass.TOTAL_INCREASING),
    "kWh": (SensorDeviceClass.ENERGY, "kWh", SensorStateClass.TOTAL_INCREASING),
    "Bar": (SensorDeviceClass.PRESSURE, "bar", SensorStateClass.MEASUREMENT),
    "bar": (SensorDeviceClass.PRESSURE, "bar", SensorStateClass.MEASUREMENT),
    "%": (None, "%", SensorStateClass.MEASUREMENT),
    "min": (SensorDeviceClass.DURATION, UnitOfTime.MINUTES, None),
    "h": (SensorDeviceClass.DURATION, UnitOfTime.HOURS, None),
}

# czujnik odłączony raportuje -50 (lub skrajne wartości)
DISCONNECTED = {-50, -50.0, 6553.5, 3276.7, -3276.8}


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    entities: list[SensorEntity] = []
    for coord in entry.runtime_data.values():
        entities.extend(_build(coord))
    async_add_entities(entities)


def _build(coord: EkontrolCoordinator) -> list[SensorEntity]:
    out: list[SensorEntity] = []
    params = coord.device.params
    used: set[int] = set()

    if coord.is_pcco:
        for d in PCCO_SENSORS:
            if present(coord, d.adr):
                out.append(CuratedSensor(coord, d))
                used.add(d.adr)
        for adr, key, name in PCCO_ENUM_SENSORS:
            if present(coord, adr) and adr in params and params[adr].options:
                out.append(EnumSensor(coord, params[adr], key, name, enabled=True))
                used.add(adr)
        for adr, key, name in PCCO_BITFIELD_SENSORS:
            if present(coord, adr):
                out.append(BitfieldSensor(coord, params.get(adr), adr, key, name))
                used.add(adr)
        if any(present(coord, a) for a in ALARM_REGISTERS):
            out.append(AlarmTextSensor(coord))
            used.update(ALARM_REGISTERS)
        for program in PCCO_PROGRAMS:
            if all(present(coord, adr) for pair in program.regs for adr in pair):
                out.append(ProgramSensor(coord, program))
        # rejestry obsługiwane przez inne platformy
        used.update(b.adr for b in PCCO_BINARY)
        used.update(a for a, *_ in PCCO_SWITCHES)
        used.update(n.adr for n in PCCO_NUMBERS)
        used.update(a for a, *_ in PCCO_SELECTS)

    if coord.data and coord.data.ext:
        for key, name in EXT_COUNTERS:
            if key in coord.data.ext:
                out.append(CounterSensor(coord, key, name))

    # Wszystkie pozostałe parametry ze słownika ekontrol.
    # Dla PCCO są domyślnie wyłączone (można je włączyć w HA), dla innych urządzeń – włączone.
    for adr, p in params.items():
        if adr in used or adr in SKIP_REGISTERS or not present(coord, adr) or p.is_time_program:
            continue
        enabled = not coord.is_pcco and not p.writable
        if p.bits:
            out.append(BitfieldSensor(coord, p, adr, f"r{adr}", p.name, enabled=enabled))
        elif p.options:
            out.append(EnumSensor(coord, p, f"r{adr}", p.name, enabled=enabled))
        else:
            out.append(GenericSensor(coord, p, enabled=enabled))
    out.append(LastUpdateSensor(coord))
    return out


def _num(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return None if v in DISCONNECTED else v


class CuratedSensor(EkontrolEntity, SensorEntity):
    def __init__(self, coord: EkontrolCoordinator, d: SensorDef) -> None:
        super().__init__(coord, d.key, d.name or coord.device.params[d.adr].name)
        self._adr = d.adr
        if d.device_class == "temperature":
            self._attr_device_class = SensorDeviceClass.TEMPERATURE
            self._attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
            self._attr_suggested_display_precision = 1
        elif d.device_class:
            self._attr_device_class = SensorDeviceClass(d.device_class)
        if d.unit:
            self._attr_native_unit_of_measurement = d.unit
        if d.precision is not None:
            self._attr_suggested_display_precision = d.precision
        self._attr_state_class = SensorStateClass.MEASUREMENT
        if d.diagnostic:
            self._attr_entity_category = EntityCategory.DIAGNOSTIC

    @property
    def native_value(self) -> float | None:
        return _num(self.reg(self._adr))


class GenericSensor(EkontrolEntity, SensorEntity):
    def __init__(self, coord: EkontrolCoordinator, p: Param, enabled: bool) -> None:
        super().__init__(coord, f"r{p.adr}", p.name)
        self._adr = p.adr
        self._attr_entity_registry_enabled_default = enabled
        dc, unit, sc = UNIT_CLASS.get(p.unit, (None, p.unit or None, SensorStateClass.MEASUREMENT))
        self._attr_device_class = dc
        self._attr_native_unit_of_measurement = unit
        self._attr_state_class = sc
        if p.writable:
            self._attr_entity_category = EntityCategory.DIAGNOSTIC
            self._attr_name = f"{p.name} (nastawa)"

    @property
    def native_value(self) -> float | None:
        return _num(self.reg(self._adr))


class EnumSensor(EkontrolEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.ENUM

    def __init__(self, coord, p: Param, key: str, name: str, enabled: bool) -> None:
        super().__init__(coord, key, name)
        self._adr = p.adr
        self._map = p.options or {}
        self._attr_options = list(dict.fromkeys(self._map.values()))
        self._attr_entity_registry_enabled_default = enabled
        if p.writable:
            self._attr_entity_category = EntityCategory.DIAGNOSTIC

    @property
    def native_value(self) -> str | None:
        v = self.reg(self._adr)
        try:
            return self._map.get(int(v))
        except (TypeError, ValueError):
            return None


def active_bits(value: Any, names: list[str] | None, only_named: bool = False) -> list[str]:
    """Lista nazw ustawionych bitów. only_named=True pomija bity bez opisu
    (np. w rejestrze 338 sterownik ustawia nieopisany bit 12 podczas normalnej pracy)."""
    try:
        v = int(value)
    except (TypeError, ValueError):
        return []
    out = []
    for i in range(32):
        if v >> i & 1:
            named = bool(names and i < len(names) and names[i])
            if only_named and not named:
                continue
            name = names[i] if named else f"bit {i}"
            if name not in out:
                out.append(name)
    return out


class BitfieldSensor(EkontrolEntity, SensorEntity):
    def __init__(self, coord, p: Param | None, adr: int, key: str, name: str, enabled: bool = True) -> None:
        super().__init__(coord, key, name)
        self._adr = adr
        self._names = p.bits if p else None
        self._attr_entity_registry_enabled_default = enabled

    @property
    def native_value(self) -> str | None:
        v = self.reg(self._adr)
        if v is None:
            return None
        bits = active_bits(v, self._names)
        return (", ".join(bits) or "brak")[:255]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"aktywne": active_bits(self.reg(self._adr), self._names), "surowa_wartosc": self.reg(self._adr)}


class AlarmTextSensor(EkontrolEntity, SensorEntity):
    _attr_icon = "mdi:alert-circle-outline"

    def __init__(self, coord: EkontrolCoordinator) -> None:
        super().__init__(coord, "alarmy", "Alarmy")

    def _alarms(self) -> list[str]:
        out: list[str] = []
        params = self.coordinator.device.params
        for adr in ALARM_REGISTERS:
            p = params.get(adr)
            out += active_bits(self.reg(adr), p.bits if p else None, only_named=True)
        return out

    @property
    def native_value(self) -> str:
        alarms = self._alarms()
        return (", ".join(alarms) if alarms else "brak")[:255]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"lista": self._alarms()}


class CounterSensor(EkontrolEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.DURATION
    _attr_native_unit_of_measurement = UnitOfTime.HOURS
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_suggested_display_precision = 1

    def __init__(self, coord: EkontrolCoordinator, key: str, name: str) -> None:
        super().__init__(coord, key, name)
        self._key = key

    @property
    def native_value(self) -> float | None:
        data = self.coordinator.data
        return _num(data.ext.get(self._key)) if data else None

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        data = self.coordinator.data
        if not data:
            return None
        return {
            "ten_rok": data.ext.get(f"{self._key}_current_year"),
            "ten_miesiac": data.ext.get(f"{self._key}_current_month"),
            "dzisiaj": data.ext.get(f"{self._key}_current_day"),
        }


class LastUpdateSensor(EkontrolEntity, SensorEntity):
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_icon = "mdi:cloud-clock-outline"

    def __init__(self, coord: EkontrolCoordinator) -> None:
        super().__init__(coord, "ostatni_odczyt", "Ostatni odczyt ze sterownika")

    @property
    def native_value(self) -> str | None:
        return self.coordinator.data.updated_local if self.coordinator.data else None


class ProgramSensor(EkontrolEntity, SensorEntity):
    """Harmonogram obiegu: stan = tryb w bieżącej godzinie, atrybuty = cały tydzień."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = ["wyłączony", "eko", "komfort"]
    _attr_icon = "mdi:calendar-clock"

    def __init__(self, coord: EkontrolCoordinator, program: ProgramDef) -> None:
        super().__init__(coord, f"harmonogram_{program.circuit}", program.name)
        self._program = program

    def _days(self) -> dict[str, str | None]:
        return {
            day: decode_program(self.reg(status), self.reg(mode))
            for day, (status, mode) in zip(PROGRAM_DAYS, self._program.regs)
        }

    @property
    def native_value(self) -> str | None:
        now = dt_util.now()
        hours = self._days()[PROGRAM_DAYS[max(0, now.weekday() - 4)]]
        return self.options[int(hours[now.hour])] if hours else None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            **(super().extra_state_attributes or {}),
            **self._days(),
            "obieg": self._program.circuit,
            "numer_seryjny": self.coordinator.device.serial,
            "edytowalny": self.coordinator.program_editable(self._program),
        }
