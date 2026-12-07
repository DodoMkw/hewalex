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
        self._attr_device_info = coordinator.device_info

    def reg(self, adr: int) -> Any:
        data = self.coordinator.data
        return data.values.get(adr) if data else None

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        data = self.coordinator.data
        return {"odczyt_sterownika": data.updated} if data and data.updated else None


def present(coordinator: EkontrolCoordinator, adr: int) -> bool:
    return bool(coordinator.data) and adr in coordinator.data.values
