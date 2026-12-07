# Hewalex Ekontrol – integracja Home Assistant

Nieoficjalna integracja, która pobiera dane z pomp ciepła Hewalex (i innych urządzeń podłączonych do modemu EKO-LAN) z serwisu **ekontrol.pl**. Wystarczy login i hasło do Ekontrol. Nie potrzeba żadnego dodatkowego sprzętu.

Przygotowana i sprawdzona na danych z **pompy PCCO** (sterownik G-426-P04). Inne urządzenia z konta, np. licznik energii, też się pojawią, ale z ogólnym zestawem czujników.

## Co dostajesz

**Czujniki (zawsze)**
- temperatury T1–T14: CWU, bufor, skraplacz, obiegi CO, pokoje, temperatura zewnętrzna, Ta/Tp/Td/Ts,
- temperatury zadane CWU i CO,
- sprężarka: częstotliwość (Hz), bieg, prąd, napięcie, ciśnienia LP/HP,
- stan sterownika, stan algorytmu, aktywne wyjścia, program czasowy,
- liczniki czasu pracy (grzanie CO, CWU, chłodzenie, grzałka, rozmrażanie), z podziałem na rok, miesiąc i dzień w atrybutach,
- czujniki binarne: sprężarka pracuje, grzanie CO, grzanie CWU, pompy P1/CO1/CO2/cyrkulacja, zawór ZT2, grzałki, rozmrażanie, **Alarm** (z listą kodów, np. `[S15] Brak przepływu`), **Modem online**,
- **wszystkie** pozostałe parametry (ok. 370) jako czujniki domyślnie wyłączone. Możesz je włączyć w *Ustawienia → Urządzenia → Hewalex PCCO → Encje*.

**Sterowanie (tylko po zaznaczeniu „Włącz sterowanie”)**
- przełączniki: pompa ciepła wł./wył., grzanie CWU, obiegi CO1 i CO2, pompa cyrkulacyjna, tryb Goście, grzałka CWU, automatyczne wł./wył. ogrzewania,
- liczby: temperatura CWU komfort/eko, temperatura pokojowa komfort/eko (CO1, CO2), temperatura wody (tryb ręczny), krzywa grzewcza i jej korekta,
- wybór: tryb CO (grzanie/chłodzenie), sposób sterowania temperaturą wody,
- usługa `hewalex_ekontrol.set_parameter` do zapisu dowolnej nastawy po numerze rejestru (np. 1070 = CWU komfort).

Przed każdym zapisem integracja sprawdza zakres wartości. Serwer Ekontrol sam tego nie robi.

## Instalacja

### Ręcznie
1. Skopiuj folder `custom_components/hewalex_ekontrol` do `config/custom_components/` w Home Assistant. Możesz to zrobić przez dodatek *File editor*, *Samba* albo *Studio Code Server*.
2. Zrestartuj Home Assistant.
3. Przejdź do *Ustawienia → Urządzenia i usługi → Dodaj integrację* i wyszukaj **Hewalex Ekontrol**.
4. Podaj login (e-mail) i hasło z ekontrol.pl. Za pierwszym razem zostaw **sterowanie wyłączone**.
5. Wybierz urządzenia.

### Przez HACS
Wrzuć to repozytorium na swojego GitHuba. Potem w HACS wybierz *Niestandardowe repozytoria*, podaj adres repo i kategorię *Integracja*.

## Opcje
*Ustawienia → Urządzenia i usługi → Hewalex Ekontrol → Konfiguruj*
- **Odświeżanie** – domyślnie co 120 s, minimum 60 s. Ekontrol i tak dostaje dane z modemu mniej więcej co 1–2 minuty, więc częstsze odpytywanie nic nie da.
- **Włącz sterowanie** – dodaje przełączniki i nastawy.

## Ważne
- To **nieoficjalne** rozwiązanie. Korzysta z tych samych zapytań co strona ekontrol.pl, więc jeśli Hewalex przebuduje stronę, integracja może wymagać poprawek.
- Serwis stoi za Cloudflare. Jeśli kiedyś zacznie blokować zapytania z Home Assistant, w logach pojawi się komunikat „Cloudflare zablokował zapytanie”.
- Gdy modem jest offline, Ekontrol trzyma zapisane nastawy przez 30 minut i wysyła je, kiedy modem znowu się połączy.
- Pierwszą zmianę nastawy zrób na czymś niegroźnym, np. ustaw CWU eko o 1°C wyżej i z powrotem. Potem sprawdź na ekontrol.pl, czy zmiana dotarła.

## Przykład automatyzacji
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

## Testy
```bash
python3 -m pytest tests
```
