"""Wspólna klasa encji."""
from __future__ import annotations

from typing import Any

from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .coordinator import EkontrolCoordinator


class EkontrolEntity(CoordinatorEntity[EkontrolCoordinator]):
    _attr_has_entity_name = True

    def __init__(self, coordinator: EkontrolCoordinator, key: str, name: str) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{coordinator.device.serial}_{key}"
        self._attr_name = name
        # Nazwy są ustawione wprost; klucz tłumaczenia służy kartom Lovelace
        # (hewalex-ekontrol.js) do znalezienia encji niezależnie od jej entity_id.
        self._attr_translation_key = key
        self._attr_device_info = coordinator.device_info

    def reg(self, adr: int) -> Any:
        data = self.coordinator.data
        return data.values.get(adr) if data else None

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        data = self.coordinator.data
        return {"odczyt_sterownika": data.updated_local} if data and data.updated else None


def present(coordinator: EkontrolCoordinator, adr: int) -> bool:
    return bool(coordinator.data) and adr in coordinator.data.values
