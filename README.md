# Hewalex Ekontrol – integracja Home Assistant

[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5.svg)](https://hacs.xyz/docs/faq/custom_repositories)
[![Validate](https://github.com/DodoMkw/hewalex/actions/workflows/validate.yml/badge.svg)](https://github.com/DodoMkw/hewalex/actions/workflows/validate.yml)
![Wersja](https://img.shields.io/badge/wersja-0.3.0-blue)
![Home Assistant](https://img.shields.io/badge/Home%20Assistant-2024.11%2B-03a9f4)

<!-- TODO: opis projektu -->

Nieoficjalna integracja, która pobiera dane z pomp ciepła Hewalex (i innych urządzeń podłączonych do modemu **EKO-LAN**) z serwisu **[ekontrol.pl](https://ekontrol.pl)**. Wystarczy login i hasło do Ekontrol. Nie potrzeba żadnego dodatkowego sprzętu.

Integracja została przygotowana i sprawdzona na **pompie ciepła PCCO** (sterownik G-426-P04, schemat `pg426…`). Inne urządzenia z konta, np. licznik energii, też się pojawią, ale z ogólnym zestawem czujników zbudowanym automatycznie ze słownika parametrów Ekontrol.

> [!WARNING]
> To **nie jest** oficjalny produkt firmy Hewalex. Integracja korzysta z tych samych zapytań co strona ekontrol.pl. Jeśli Hewalex zmieni stronę, integracja może przestać działać do czasu poprawki. Zmiany nastaw robisz na własną odpowiedzialność.

## Spis treści

- [Wymagania](#wymagania)
- [Instalacja](#instalacja)
- [Konfiguracja](#konfiguracja)
- [Opcje](#opcje)
- [Dashboard](#dashboard)
- [Encje](#encje)
- [Usługa `set_parameter`](#usługa-hewalex_ekontrolset_parameter)
- [Przykłady automatyzacji](#przykłady-automatyzacji)
- [Jak to działa](#jak-to-działa)
- [Rozwiązywanie problemów](#rozwiązywanie-problemów)
- [Rozwój i testy](#rozwój-i-testy)
- [Licencja](#licencja)

## Wymagania

- Home Assistant **2024.11** lub nowszy.
- Konto na [ekontrol.pl](https://ekontrol.pl) z przypisanym urządzeniem (modem EKO-LAN podłączony do sterownika).
- Dostęp Home Assistant do internetu (integracja odpytuje chmurę, `iot_class: cloud_polling`).

## Instalacja

### Przez HACS (zalecane)

1. W Home Assistant otwórz **HACS**.
2. Menu ⋮ w prawym górnym rogu → **Niestandardowe repozytoria**.
3. Wklej adres `https://github.com/DodoMkw/hewalex`, wybierz kategorię **Integracja** i kliknij **Dodaj**.
4. Wyszukaj **Hewalex Ekontrol**, kliknij **Pobierz**.
5. Zrestartuj Home Assistant.

[![Otwórz w HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=DodoMkw&repository=hewalex&category=integration)

### Ręcznie

1. Pobierz to repozytorium (zielony przycisk **Code → Download ZIP**).
2. Skopiuj folder `custom_components/hewalex_ekontrol` do `config/custom_components/` w Home Assistant (np. przez dodatek *File editor*, *Samba* albo *Studio Code Server*).
3. Zrestartuj Home Assistant.

## Konfiguracja

[![Dodaj integrację](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=hewalex_ekontrol)

1. *Ustawienia → Urządzenia i usługi → Dodaj integrację* → **Hewalex Ekontrol**.
2. Podaj **login (e-mail) i hasło** z ekontrol.pl.
3. Pole **Włącz sterowanie** – za pierwszym razem zostaw je **wyłączone**. Najpierw sprawdź, czy odczyty się zgadzają.
4. Wybierz urządzenia z konta, które mają trafić do Home Assistant.

Każde konto Ekontrol można dodać tylko raz. Gdy hasło się zmieni, Home Assistant sam poprosi o ponowne zalogowanie (*reauth*).

## Opcje

*Ustawienia → Urządzenia i usługi → Hewalex Ekontrol → Konfiguruj*

| Opcja | Domyślnie | Opis |
|---|---|---|
| **Odświeżanie** | 120 s | Co ile sekund pobierać dane (60–3600 s). Ekontrol dostaje dane z modemu mniej więcej co 1–2 minuty, więc częstsze odpytywanie nic nie da. |
| **Włącz sterowanie** | wyłączone | Dodaje przełączniki, nastawy liczbowe i listy wyboru oraz pozwala używać usługi `set_parameter`. |

Po zmianie opcji integracja przeładowuje się sama.

## Dashboard

Integracja ma wbudowane karty Lovelace. Plik JS ładuje się sam – **nie trzeba** dodawać zasobu w *Ustawienia → Dashboardy → Zasoby* ani instalować nic z HACS-a.

![Schemat pompy ciepła](docs/schemat.png)

### Gotowy dashboard (strategia)

1. *Ustawienia → Panele → Dodaj panel → **Nowy panel od podstaw***, wpisz tytuł (np. „Pompa ciepła”) i kliknij **Utwórz**.
2. Otwórz nowy panel z paska bocznego i kliknij ✏️ w **prawym górnym rogu**.
3. Menu ⋮ (prawy górny róg) → **Edytor konfiguracji YAML**.
4. Zastąp całą treść tym i kliknij **Zapisz**:

```yaml
strategy:
  type: custom:hewalex-ekontrol
```

> [!IMPORTANT]
> Nie wklejaj tego w okno **„Edytuj panel”** (ołówek obok nazwy panelu albo kliknięcie panelu na liście w *Ustawienia → Panele*). To okno ustawia tylko tytuł, ikonę i adres. Po wklejeniu strategii pokazuje błąd *„Cannot read properties of undefined (reading 'startsWith')”*.
>
> W starszych wersjach Home Assistant „Panele” nazywały się „Dashboardy”, a edytor nazywał się „Edytor surowej konfiguracji”.
>
> Jeśli panel pokazuje *„No strategy type found”*, jego konfiguracja zapisała się bez `type`. Usuń taki panel i utwórz go od nowa według kroków powyżej.

Dashboard buduje się sam z urządzeń integracji i nie wymaga podawania żadnych `entity_id`:

- **Pompa ciepła** – schemat na żywo, kafelki temperatur, wykresy 24 h (CWU, bufor, zewnętrzna, zasilanie/powrót), sprężarka (częstotliwość, prąd, napięcie, oś czasu pracy, grzałek i taryfy), godziny pracy (słupki dzienne z 14 dni i tabela dziś / miesiąc / rok / łącznie), sterowanie pogrupowane na Ogólne / CWU / CO1 / CO2 oraz stan sterownika.
- **Diagnostyka** – obieg chłodniczy (Td, Ts, Tp, T4, ciśnienia HP/LP), zawór rozprężny, wentylator, pompa skraplacza, oś czasu wszystkich wyjść.

Encje, których sterownik nie zwraca (np. brak obiegu CO2), są pomijane. Sekcja „Sterowanie” pokazuje się z kontrolkami tylko przy włączonej opcji *Włącz sterowanie*. Przy kilku urządzeniach na koncie każde dostaje swoje widoki; urządzenia inne niż PCCO (np. licznik energii) dostają widok ogólny z odczytami.

Opcje strategii:

```yaml
strategy:
  type: custom:hewalex-ekontrol
  title: Pompa ciepła     # tytuł dashboardu
  device_id: 0123abcd...  # tylko jedno urządzenie (domyślnie wszystkie)
```

Chcesz coś zmienić? W edytorze dashboardu wybierz ⋮ → **Przejmij kontrolę**. Home Assistant zamieni strategię na zwykłą konfigurację, którą edytujesz jak każdy inny dashboard (wtedy nie będzie się już sama aktualizować).

### Karta schematu

Kartę można też dodać do dowolnego dashboardu: *Dodaj kartę* → wyszukaj **Hewalex – schemat pompy ciepła**, albo w YAML:

```yaml
type: custom:hewalex-pcco-card
# wszystkie pola opcjonalne:
device_id: 0123abcd...      # domyślnie pierwsza pompa PCCO
title: Pompa ciepła         # domyślnie nazwa urządzenia
entities:                   # nadpisanie pojedynczych encji, klucz = domena.klucz_encji
  sensor.t14_zewnetrzna: sensor.moj_czujnik_zewnetrzny
```

Co pokazuje karta:

- **Przepływy** – animowane rury: zasilanie (T6) i powrót (T3) skraplacza, kierunek zaworu ZT2 (CWU albo bufor CO), obiegi CO1/CO2 i cyrkulacja CWU. Kolor rury i zbiornika zależy od temperatury wody (niebieski 10 °C → pomarańczowo-czerwony 60 °C). Przy chłodzeniu zasilanie jest niebieskie.
- **Jednostka** – wentylator kręci się szybciej przy wyższej częstotliwości sprężarki; obok Hz, bieg i prąd, temperatura powietrza Ta i znacznik rozmrażania.
- **Zbiorniki** – T1 CWU z temperaturą zadaną i T2 bufora; zygzak u dołu świeci, gdy pracuje grzałka.
- **Pompy** – zielone, gdy pracują (P1, CO1, CO2, cyrkulacja).
- **Nagłówek** – co pompa teraz robi (grzanie CWU / CO, rozmrażanie, postój…), stan sterownika, temperatura zewnętrzna oraz plakietki: alarm, modem, taryfa, tryb CO. Lista alarmów pojawia się na dole karty.

**Okno obiegu.** Kliknij **CO1**, **CO2** albo zbiornik **CWU**, żeby otworzyć okno, w którym:

- włączysz lub wyłączysz obieg,
- ustawisz temperaturę komfort i eko,
- ustawisz harmonogram: wybierz tryb (komfort / eko / wyłączone) i przeciągnij po godzinach, osobno dla Pn–Pt, soboty i niedzieli,
- zmienisz krzywą grzewczą, korektę i ręczne temperatury wody (CO1 i CO2).

Zmiany trafiają do sterownika dopiero po kliknięciu **Zapisz**. Harmonogram działa w samym sterowniku, więc pompa trzyma się go także wtedy, gdy Home Assistant jest wyłączony. Bez opcji *Włącz sterowanie* okno tylko pokazuje ustawienia.

Pozostałe elementy otwierają okno szczegółów encji. Na wąskim ekranie (telefon) karta przechodzi w układ pionowy, a przy włączonym w systemie „ograniczeniu ruchu” animacje są wyłączone. Kolory gorącej i zimnej wody można zmienić w motywie zmiennymi `hewalex-hot-color` i `hewalex-cold-color`.

<img src="docs/schemat-telefon.png" alt="Karta na telefonie, motyw ciemny" width="320">

## Encje

Wszystkie encje należą do urządzenia **Hewalex Pompa ciepła PCCO** (albo **Hewalex _numer seryjny_** dla innych urządzeń). Nazwy encji są po polsku. Encje pojawiają się tylko wtedy, gdy sterownik faktycznie zwraca dany rejestr.

### Czujniki (pompa PCCO)

| Encja | Rejestr | Jednostka |
|---|---|---|
| T1 – woda użytkowa (CWU) | 130 | °C |
| T2 – bufor CO | 132 | °C |
| T3 – wlot do skraplacza | 134 | °C |
| T4 – czynnik za skraplaczem *(diagnostyczny)* | 136 | °C |
| T6 – wylot ze skraplacza | 140 | °C |
| T7 | 142 | °C |
| T8 – wylot z pompy / pokój CO3 | 144 | °C |
| T9 – powrót cyrkulacji | 146 | °C |
| T11 – za mieszaczem CO1 | 150 | °C |
| T12 – pokój CO1 | 152 | °C |
| T13 – pokój CO2 | 154 | °C |
| T14 – temperatura zewnętrzna | 156 | °C |
| Ta – powietrze na wlocie | 300 | °C |
| Tp – parownik / Td – za sprężarką / Ts – przed sprężarką *(diagnostyczne)* | 302 / 304 / 306 | °C |
| CWU / CO1 / CO2 – temperatura zadana | 408 / 410 / 412 | °C |
| Średnia temp. (auto CO) *(diagnostyczny)* | 406 | °C |
| Częstotliwość sprężarki | 322 | Hz |
| Bieg sprężarki | 200 | – |
| Prąd sprężarki | 318 | A |
| Napięcie zasilania | 320 | V |
| Ciśnienie parowania (LP) / skraplania (HP) *(diagnostyczne)* | 326 / 330 | bar |
| Otwarcie zaworu rozprężnego *(diagnostyczny)* | 316 | – |
| Pompa skraplacza – prędkość / bieg | 216 / 212 | % / – |
| Prędkość wentylatora *(diagnostyczny)* | 490 | – |

Czujnik odłączony od sterownika raportuje `-50` (albo inną skrajną wartość). Integracja pokazuje wtedy stan **nieznany** zamiast fałszywej temperatury.

**Czujniki tekstowe**

| Encja | Rejestr | Opis |
|---|---|---|
| Stan sterownika | 128 | np. `standby`, `normalna praca` |
| Tryb pracy CO | 1030 | grzanie / chłodzenie |
| Program czasowy CWU / CO1 | 100005 / 100006 | aktywny program |
| CWU / CO1 / CO2 – harmonogram | 1084–1104 / 1198–1218 / 1288–1308 | tryb zaplanowany na bieżącą godzinę; atrybuty `pn_pt`, `sobota`, `niedziela` (24 znaki: 0 = wyłączone, 1 = eko, 2 = komfort) |
| Stan algorytmu | 196 | lista aktywnych bitów stanu; atrybuty `aktywne`, `surowa_wartosc` |
| Aktywne wyjścia | 208 | lista włączonych wyjść (pompy, zawory, grzałki) |
| Alarmy | 336, 338, 340, 414, 418, 422, 426 | lista kodów, np. `[S15] Brak przepływu`, albo `brak`; atrybut `lista` |
| Ostatni odczyt ze sterownika *(diagnostyczny)* | – | czas ostatniej paczki danych z modemu |

**Liczniki czasu pracy** (h, `total_increasing`). W atrybutach `ten_rok`, `ten_miesiac`, `dzisiaj`:

- Czas pracy – grzanie CO
- Czas pracy – grzanie CWU
- Czas pracy – chłodzenie
- Czas pracy – dodatkowe źródło CO
- Czas pracy – grzałka CWU
- Czas rozmrażania

**Pozostałe parametry.** Wszystkie inne rejestry ze słownika Ekontrol (ok. 370) też są tworzone jako czujniki, ale dla pompy PCCO są **domyślnie wyłączone**. Włączysz je w *Ustawienia → Urządzenia → Hewalex Pompa ciepła PCCO → Encje* (filtr „wyłączone”). Nastawy (rejestry do zapisu) mają dopisek „(nastawa)” i kategorię diagnostyczną. Dla urządzeń innych niż PCCO parametry tylko do odczytu są włączone od razu.

### Czujniki binarne

| Encja | Źródło | Klasa |
|---|---|---|
| Sprężarka | 322 > 0 Hz lub bieg 200 > 0 | running |
| Grzanie CO / Grzanie CWU | 196, bit 0 / 1 | running |
| Pompa ciepła wyłączona | 196, bit 4 | – |
| Wysoka taryfa | 196, bit 12 | – |
| Pompa skraplacza P1 | 208, bit 0 | running |
| Zawór ZT2 na CWU / na chłodzenie | 208, bit 3 / 9 | opening |
| Pompa cyrkulacyjna CWU | 208, bit 4 | running |
| Pompa obiegu CO1 / CO2 | 208, bit 5 / 8 | running |
| Grzałka CWU / Grzałka CO | 208, bit 11 / 12 | heat |
| Rozmrażanie | 332 | running |
| Alarm | rejestry alarmowe; atrybut `alarmy` | problem |
| Modem online *(diagnostyczny, każde urządzenie)* | ostatni odczyt nie starszy niż 15 min | connectivity |

### Sterowanie (tylko z włączoną opcją „Włącz sterowanie”)

Encje sterujące powstają tylko dla rejestrów, które Ekontrol pozwala zmieniać na stronie ustawień urządzenia.

**Przełączniki**

| Encja | Rejestr |
|---|---|
| Pompa ciepła – włączona | 1000 |
| Grzanie CWU | 1160 |
| Obieg CO1 / Obieg CO2 | 1172 / 1270 |
| Pompa cyrkulacyjna | 1074 |
| Tryb Goście CWU | 1372 |
| Grzałka CWU – zezwolenie | 1370 |
| Automatyczne wł./wył. ogrzewania | 1364 |

**Liczby**

| Encja | Rejestr | Zakres | Krok |
|---|---|---|---|
| CWU – temperatura komfort / eko | 1070 / 1072 | 10–65 °C | 1 |
| CO1 – temp. pokojowa komfort / eko | 1176 / 1178 | 10–30 °C | 0,5 |
| CO1 – temp. wody komfort / eko (ręczne) | 1186 / 1188 | 25–65 °C | 1 |
| CO1 – numer krzywej grzewczej | 1192 | 0–12 | 1 |
| CO1 – korekta temp. wody | 1222 | −5…+7 °C | 0,5 |
| CO2 – temp. pokojowa komfort / eko | 1274 / 1276 | 10–30 °C | 0,5 |
| CO2 – temp. wody komfort / eko (ręczne) | 1280 / 1282 | 25–65 °C | 1 |
| CO2 – numer krzywej grzewczej | 1286 | 0–12 | 1 |
| CO2 – korekta temp. wody | 1312 | −5…+5 °C | 0,5 |
| Temp. zewn. wł./wył. ogrzewania | 1366 | 5–25 °C | 0,5 |

Jeśli słownik Ekontrol podaje węższy zakres, integracja używa węższego.

**Listy wyboru**

| Encja | Rejestr |
|---|---|
| Tryb pracy CO (grzanie/chłodzenie) | 1030 |
| Sterowanie temp. wody CO | 1170 |

**Bezpieczeństwo zapisu.** Serwer Ekontrol nie pilnuje zakresów (przyjmie np. 99 °C), dlatego integracja przed każdym zapisem sama sprawdza:
- czy rejestr jest zapisywalny,
- czy wartość mieści się w zakresie `min`–`max` ze słownika,
- czy wartość wyliczeniowa jest na liście dozwolonych.

Po zapisie nowa wartość od razu pojawia się w Home Assistant, a sterownik potwierdza ją przy kolejnym odczycie.

## Usługa `hewalex_ekontrol.set_parameter`

Zapisuje dowolną nastawę po numerze rejestru. Wymaga włączonego sterowania.

| Pole | Wymagane | Opis |
|---|---|---|
| `serial` | tak | Numer seryjny urządzenia z Ekontrol (widać go w informacjach o urządzeniu w HA). |
| `register` | tak | Adres rejestru, np. `1070` = CWU komfort. |
| `value` | tak | Wartość w jednostkach panelu (np. `45` = 45 °C). |

```yaml
action: hewalex_ekontrol.set_parameter
data:
  serial: "3333595"
  register: 1070
  value: 50
```

Numery rejestrów i ich zakresy znajdziesz w tabelach powyżej albo w atrybutach i nazwach wyłączonych czujników „(nastawa)”.

## Usługa `hewalex_ekontrol.set_schedule`

Zapisuje harmonogram obiegu w sterowniku. Wymaga włączonego sterowania. Każda grupa dni to 24 znaki, po jednym na godzinę od 00: `0` = wyłączone, `1` = eko, `2` = komfort. Pominięte dni się nie zmieniają.

```yaml
action: hewalex_ekontrol.set_schedule
data:
  serial: "3333595"
  circuit: co1          # cwu, co1 albo co2
  pn_pt: "111111222111112222222211"
  sobota: "111111122222222222222211"
```

## Przykłady automatyzacji

**Tani prąd w południe – podgrzej CWU**

```yaml
alias: Tani prąd – podgrzej CWU
triggers:
  - trigger: time
    at: "13:00:00"
actions:
  - action: number.set_value
    target:
      entity_id: number.hewalex_pompa_ciepla_pcco_cwu_temperatura_komfort
    data:
      value: 55
```

**Powiadomienie o alarmie pompy**

```yaml
alias: Alarm pompy ciepła
triggers:
  - trigger: state
    entity_id: binary_sensor.hewalex_pompa_ciepla_pcco_alarm
    to: "on"
actions:
  - action: notify.notify
    data:
      title: Pompa ciepła – alarm
      message: "{{ state_attr('binary_sensor.hewalex_pompa_ciepla_pcco_alarm', 'alarmy') | join(', ') }}"
```

**Modem przestał wysyłać dane**

```yaml
alias: Modem EKO-LAN offline
triggers:
  - trigger: state
    entity_id: binary_sensor.hewalex_pompa_ciepla_pcco_modem_online
    to: "off"
    for: "00:30:00"
actions:
  - action: notify.notify
    data:
      message: Ekontrol nie dostaje danych z pompy od 30 minut.
```

Identyfikatory encji mogą się u Ciebie różnić. Sprawdź je w *Ustawienia → Urządzenia → Hewalex Pompa ciepła PCCO*.

## Jak to działa

Integracja loguje się na ekontrol.pl jak przeglądarka i korzysta z tych samych adresów co panel WWW:

| Zapytanie | Do czego służy |
|---|---|
| `POST /pl/login/` | logowanie (ciasteczko sesji) |
| `GET /api/device/values?serial=…` | bieżące wartości rejestrów |
| `GET /api/device/ext-params?serial=…` | liczniki czasu pracy |
| `GET /public/js/controllers_map/<typ>_pl.js` | słownik parametrów: nazwy, jednostki, zakresy, opisy bitów |
| `GET /pl/<serial>/settings/` | identyfikatory nastaw potrzebne do zapisu |
| `POST /pl/json/validate_params/`, `POST /pl/json/set_params/` | walidacja i zapis nastaw |

Dla każdego urządzenia działa osobny koordynator, który odpytuje serwis co ustawiony interwał. Gdy sesja wygaśnie, integracja loguje się ponownie. Gdy logowanie się nie uda, Home Assistant poprosi o nowe hasło.

Klient HTTP (`api.py`) nie zależy od Home Assistant, więc można go testować i używać osobno.

## Rozwiązywanie problemów

- **„Nieprawidłowy login lub hasło”** – sprawdź dane, logując się na ekontrol.pl w przeglądarce.
- **„Cloudflare zablokował zapytanie”** w logach – serwis stoi za Cloudflare, który czasem blokuje zapytania automatyczne. Zwykle mija samo. Jeśli nie, zgłoś problem.
- **Modem online = wyłączony** – Ekontrol nie dostał nowych danych od ponad 15 minut. Sprawdź modem EKO-LAN i jego połączenie z internetem. Gdy modem jest offline, Ekontrol trzyma zapisane nastawy przez 30 minut i wysyła je, kiedy modem znowu się połączy.
- **Brak przełączników i nastaw** – włącz *Włącz sterowanie* w opcjach integracji.
- **Pierwsza zmiana nastawy** – zrób ją na czymś niegroźnym, np. ustaw CWU eko o 1 °C wyżej i z powrotem. Potem sprawdź na ekontrol.pl, czy zmiana dotarła.

**Logi debug** – dodaj do `configuration.yaml`:

```yaml
logger:
  logs:
    custom_components.hewalex_ekontrol: debug
```

Błędy i propozycje zgłaszaj w [Issues](https://github.com/DodoMkw/hewalex/issues). Dołącz logi i model urządzenia (schemat, np. `pg426p04`), ale **usuń z nich login i hasło**.

## Rozwój i testy

Testy klienta `api.py` działają bez sieci i bez Home Assistant (fałszywa sesja HTTP, dane z prawdziwego konta):

```bash
pip install pytest
python3 -m pytest tests
```

Przy każdym pushu GitHub Actions uruchamia:
- **HACS** – walidację repozytorium dla HACS,
- **Hassfest** – walidację integracji narzędziem Home Assistant,
- **Testy** – `pytest`.

Struktura:

```
custom_components/hewalex_ekontrol/
├── api.py            # klient ekontrol.pl (bez zależności od HA)
├── coordinator.py    # odpytywanie i zapis dla jednego urządzenia
├── const.py          # mapa rejestrów pompy PCCO
├── config_flow.py    # konfiguracja, opcje, ponowne logowanie
├── sensor.py, binary_sensor.py, switch.py, number.py, select.py
├── frontend/
│   └── hewalex-ekontrol.js  # karta schematu i strategia dashboardu
└── services.yaml     # usługa set_parameter
```

## Licencja

[MIT](LICENSE)
