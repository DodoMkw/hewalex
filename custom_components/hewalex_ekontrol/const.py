"""Stałe i opis najważniejszych parametrów pompy PCCO (sterownik G-426-P04)."""
from __future__ import annotations

from dataclasses import dataclass

DOMAIN = "hewalex_ekontrol"
MANUFACTURER = "Hewalex"

CONF_DEVICES = "devices"
CONF_SCAN_INTERVAL = "scan_interval"
CONF_ALLOW_CONTROL = "allow_control"

DEFAULT_SCAN_INTERVAL = 120  # s – ekontrol i tak odświeża dane co ~1-2 min
MIN_SCAN_INTERVAL = 60

SERVICE_SET_PARAMETER = "set_parameter"
SERVICE_SET_SCHEDULE = "set_schedule"

# Rejestry, których nie wystawiamy jako encje (data/godzina, techniczne).
SKIP_REGISTERS = set(range(118, 128)) | {100, 104, 110, 112, 114, 116, 998}

# Sterowniki, dla których mamy dopracowany zestaw encji.
PCCO_SCHEMES = {"pg426p04", "pg426p03", "pg426p05", "pg426"}


def is_pcco(scheme: str) -> bool:
    return scheme in PCCO_SCHEMES or scheme.startswith("pg426")


# ---------------------------------------------------------------- sensory
@dataclass(frozen=True)
class SensorDef:
    adr: int
    key: str
    name: str | None = None  # None = nazwa ze słownika ekontrol
    device_class: str | None = None
    unit: str | None = None
    precision: int | None = None
    diagnostic: bool = False


T = "temperature"
PCCO_SENSORS: list[SensorDef] = [
    SensorDef(130, "t1_cwu", "T1 – woda użytkowa (CWU)", T),
    SensorDef(132, "t2_bufor", "T2 – bufor CO", T),
    SensorDef(134, "t3_wlot_skraplacza", "T3 – wlot do skraplacza", T),
    SensorDef(136, "t4_czynnik", "T4 – czynnik za skraplaczem", T, diagnostic=True),
    SensorDef(140, "t6_wylot_skraplacza", "T6 – wylot ze skraplacza", T),
    SensorDef(142, "t7", "T7", T),
    SensorDef(144, "t8", "T8 – wylot z pompy / pokój CO3", T),
    SensorDef(146, "t9_cyrkulacja", "T9 – powrót cyrkulacji", T),
    SensorDef(150, "t11_za_mieszaczem", "T11 – za mieszaczem CO1", T),
    SensorDef(152, "t12_pokoj_co1", "T12 – pokój CO1", T),
    SensorDef(154, "t13_pokoj_co2", "T13 – pokój CO2", T),
    SensorDef(156, "t14_zewnetrzna", "T14 – temperatura zewnętrzna", T),
    SensorDef(300, "ta_powietrze", "Ta – powietrze na wlocie", T),
    SensorDef(302, "tp_parownik", "Tp – parownik", T, diagnostic=True),
    SensorDef(304, "td_tloczenie", "Td – za sprężarką", T, diagnostic=True),
    SensorDef(306, "ts_ssanie", "Ts – przed sprężarką", T, diagnostic=True),
    SensorDef(408, "cwu_zadana", "CWU – temperatura zadana", T),
    SensorDef(410, "co1_zadana", "CO1 – temperatura wody zadana", T),
    SensorDef(412, "co2_zadana", "CO2 – temperatura wody zadana", T),
    SensorDef(406, "srednia_auto_co", "Średnia temp. (auto CO)", T, diagnostic=True),
    SensorDef(322, "sprezarka_hz", "Częstotliwość sprężarki", "frequency", "Hz", 0),
    SensorDef(200, "sprezarka_bieg", "Bieg sprężarki", None, None, 0),
    SensorDef(318, "prad", "Prąd sprężarki", "current", "A", 1),
    SensorDef(320, "napiecie", "Napięcie zasilania", "voltage", "V", 0),
    SensorDef(326, "cisnienie_lp", "Ciśnienie parowania (LP)", "pressure", "bar", 1, True),
    SensorDef(330, "cisnienie_hp", "Ciśnienie skraplania (HP)", "pressure", "bar", 1, True),
    SensorDef(316, "zawor_rozprezny", "Otwarcie zaworu rozprężnego", None, None, 0, True),
    SensorDef(216, "pompa_skraplacza_pwm", "Pompa skraplacza – prędkość", None, "%", 0),
    SensorDef(212, "pompa_skraplacza_bieg", "Pompa skraplacza – bieg", None, None, 0, True),
    SensorDef(490, "wentylator_1", "Prędkość wentylatora", None, None, 0, True),
]

# Rejestry wyliczeniowe pokazywane jako tekst
PCCO_ENUM_SENSORS: list[tuple[int, str, str]] = [
    (128, "stan_sterownika", "Stan sterownika"),
    (1030, "tryb_co_stan", "Tryb pracy CO"),
    (100005, "program_cwu", "Program czasowy CWU"),
    (100006, "program_co1", "Program czasowy CO1"),
]

# Rejestry bitowe -> czujnik tekstowy z listą aktywnych bitów
PCCO_BITFIELD_SENSORS: list[tuple[int, str, str]] = [
    (196, "stan_algorytmu", "Stan algorytmu"),
    (208, "aktywne_wyjscia", "Aktywne wyjścia"),
]

# Rejestry alarmowe (każdy ustawiony bit = alarm)
ALARM_REGISTERS = [336, 338, 340, 414, 418, 422, 426]


@dataclass(frozen=True)
class BitDef:
    adr: int
    bit: int
    key: str
    name: str
    device_class: str | None = "running"


PCCO_BINARY: list[BitDef] = [
    BitDef(196, 0, "grzanie_co", "Grzanie CO"),
    BitDef(196, 1, "grzanie_cwu", "Grzanie CWU"),
    BitDef(196, 4, "pc_wylaczona", "Pompa ciepła wyłączona", None),
    BitDef(196, 12, "wysoka_taryfa", "Wysoka taryfa", None),
    BitDef(208, 0, "pompa_p1", "Pompa skraplacza P1"),
    BitDef(208, 3, "zawor_cwu", "Zawór ZT2 na CWU", "opening"),
    BitDef(208, 4, "pompa_cyrkulacji", "Pompa cyrkulacyjna CWU"),
    BitDef(208, 5, "pompa_co1", "Pompa obiegu CO1"),
    BitDef(208, 8, "pompa_co2", "Pompa obiegu CO2"),
    BitDef(208, 9, "zawor_chlodzenie", "Zawór ZT2 na chłodzenie", "opening"),
    BitDef(208, 11, "grzalka_cwu", "Grzałka CWU", "heat"),
    BitDef(208, 12, "grzalka_co", "Grzałka CO", "heat"),
]

# Liczniki z /api/device/ext-params (godziny pracy)
EXT_COUNTERS: list[tuple[str, str]] = [
    ("sum_work_hp_heating", "Czas pracy – grzanie CO"),
    ("sum_work_hp_cwu", "Czas pracy – grzanie CWU"),
    ("sum_work_hp_cooling", "Czas pracy – chłodzenie"),
    ("sum_work_add_source_co_heating", "Czas pracy – dodatkowe źródło CO"),
    ("sum_work_heater_cwu", "Czas pracy – grzałka CWU"),
    ("sum_work_defrost_pc1", "Czas rozmrażania"),
]

# --------------------------------------------------------------- sterowanie
PCCO_SWITCHES: list[tuple[int, str, str]] = [
    (1000, "pompa_wlaczona", "Pompa ciepła – włączona"),
    (1160, "cwu_wlaczone", "Grzanie CWU"),
    (1172, "co1_wlaczony", "Obieg CO1"),
    (1270, "co2_wlaczony", "Obieg CO2"),
    (1074, "cyrkulacja", "Pompa cyrkulacyjna"),
    (1372, "tryb_goscie", "Tryb Goście CWU"),
    (1370, "grzalka_cwu_zezwolenie", "Grzałka CWU – zezwolenie"),
    (1364, "auto_co", "Automatyczne wł./wył. ogrzewania"),
]


@dataclass(frozen=True)
class NumberDef:
    adr: int
    key: str
    name: str
    min: float
    max: float
    step: float
    unit: str | None = "°C"


PCCO_NUMBERS: list[NumberDef] = [
    NumberDef(1070, "cwu_komfort", "CWU – temperatura komfort", 10, 65, 1),
    NumberDef(1072, "cwu_eko", "CWU – temperatura eko", 10, 65, 1),
    NumberDef(1176, "co1_pokoj_komfort", "CO1 – temp. pokojowa komfort", 10, 30, 0.5),
    NumberDef(1178, "co1_pokoj_eko", "CO1 – temp. pokojowa eko", 10, 30, 0.5),
    NumberDef(1186, "co1_woda_komfort", "CO1 – temp. wody komfort (ręczne)", 25, 65, 1),
    NumberDef(1188, "co1_woda_eko", "CO1 – temp. wody eko (ręczne)", 25, 65, 1),
    NumberDef(1192, "co1_krzywa", "CO1 – numer krzywej grzewczej", 0, 12, 1, None),
    NumberDef(1222, "co1_korekta", "CO1 – korekta temp. wody", -5, 7, 0.5),
    NumberDef(1274, "co2_pokoj_komfort", "CO2 – temp. pokojowa komfort", 10, 30, 0.5),
    NumberDef(1276, "co2_pokoj_eko", "CO2 – temp. pokojowa eko", 10, 30, 0.5),
    NumberDef(1280, "co2_woda_komfort", "CO2 – temp. wody komfort (ręczne)", 25, 65, 1),
    NumberDef(1282, "co2_woda_eko", "CO2 – temp. wody eko (ręczne)", 25, 65, 1),
    NumberDef(1286, "co2_krzywa", "CO2 – numer krzywej grzewczej", 0, 12, 1, None),
    NumberDef(1312, "co2_korekta", "CO2 – korekta temp. wody", -5, 5, 0.5),
    NumberDef(1366, "auto_co_temp", "Temp. zewn. wł./wył. ogrzewania", 5, 25, 0.5),
]

PCCO_SELECTS: list[tuple[int, str, str]] = [
    (1030, "tryb_co", "Tryb pracy CO"),
    (1170, "sterowanie_co", "Sterowanie temp. wody CO"),
]

# ------------------------------------------------------------- harmonogramy
# grupa dni = atrybut czujnika i pole usługi set_schedule
PROGRAM_DAYS = ("pn_pt", "sobota", "niedziela")


@dataclass(frozen=True)
class ProgramDef:
    circuit: str
    name: str
    # (rejestr wł./wył., rejestr eko/komfort) w kolejności PROGRAM_DAYS
    regs: tuple[tuple[int, int], ...]


PCCO_PROGRAMS: list[ProgramDef] = [
    ProgramDef("cwu", "CWU – harmonogram", ((1084, 1096), (1088, 1100), (1092, 1104))),
    ProgramDef("co1", "CO1 – harmonogram", ((1198, 1210), (1202, 1214), (1206, 1218))),
    ProgramDef("co2", "CO2 – harmonogram", ((1288, 1300), (1292, 1304), (1296, 1308))),
]
