/*
 * Hewalex Ekontrol – karty Lovelace dla Home Assistant.
 *
 *  custom:hewalex-pcco-card     schemat pompy ciepła PCCO na żywo
 *  custom:hewalex-ekontrol      strategia, która buduje cały dashboard
 *
 * Plik jest ładowany automatycznie przez integrację (nie trzeba dodawać
 * zasobu w ustawieniach dashboardów). Encje są wyszukiwane po urządzeniu
 * i kluczu tłumaczenia, więc zmiana entity_id niczego nie psuje.
 */

const VERSION = "0.3.0";
const DOMAIN = "hewalex_ekontrol";

// ------------------------------------------------------------------ encje
function hewalexDevices(hass) {
  const ids = new Set();
  for (const ent of Object.values(hass.entities || {})) {
    if (ent.platform === DOMAIN && ent.device_id) ids.add(ent.device_id);
  }
  return [...ids]
    .map((id) => hass.devices?.[id])
    .filter(Boolean)
    .sort((a, b) => devName(a).localeCompare(devName(b)));
}

function devName(dev) {
  return dev?.name_by_user || dev?.name || "Hewalex";
}

function isPcco(hass, deviceId) {
  return !!entityMap(hass, deviceId)["sensor.t1_cwu"] || /PCCO/i.test(hass.devices?.[deviceId]?.model || "");
}

/** {"sensor.t1_cwu": "sensor.hewalex_..._t1_woda_uzytkowa_cwu", ...} dla jednego urządzenia */
function entityMap(hass, deviceId) {
  const out = {};
  for (const ent of Object.values(hass.entities || {})) {
    if (ent.platform !== DOMAIN || ent.device_id !== deviceId || !ent.translation_key) continue;
    if (!hass.states[ent.entity_id]) continue;
    const domain = ent.entity_id.split(".")[0];
    out[`${domain}.${ent.translation_key}`] = ent.entity_id;
  }
  return out;
}

function pickDevice(hass, deviceId) {
  if (deviceId) return deviceId;
  const devs = hewalexDevices(hass);
  return (devs.find((d) => isPcco(hass, d.id)) || devs[0])?.id;
}

// ------------------------------------------------------------- formatowanie
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function fmtNum(v, digits = 1) {
  return v.toLocaleString("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** kolor wody: 10 °C = zimny niebieski, 60 °C = gorący pomarańczowo-czerwony (mieszanie w OKLab, bez tęczy) */
function tempColor(t) {
  if (t == null) return "var(--hw-idle)";
  const f = Math.max(0, Math.min(1, (t - 10) / 50));
  return `color-mix(in oklab, var(--hw-cold) ${Math.round((1 - f) * 100)}%, var(--hw-hot))`;
}

// ------------------------------------------- okno obiegu: temperatury i harmonogram
const CIRCUITS = {
  cwu: {
    title: "CWU – ciepła woda",
    power: "switch.cwu_wlaczone",
    readings: [["sensor.t1_cwu", "Woda teraz"], ["sensor.cwu_zadana", "Zadana"]],
    temps: [["number.cwu_komfort", "Komfort"], ["number.cwu_eko", "Eko"]],
    water: [],
    schedule: "sensor.harmonogram_cwu",
  },
  co1: {
    title: "CO1 – ogrzewanie",
    power: "switch.co1_wlaczony",
    readings: [["sensor.t12_pokoj_co1", "W pokoju"], ["sensor.co1_zadana", "Woda zadana"], ["sensor.t11_za_mieszaczem", "Za mieszaczem"]],
    temps: [["number.co1_pokoj_komfort", "Komfort"], ["number.co1_pokoj_eko", "Eko"]],
    water: [
      ["number.co1_krzywa", "Numer krzywej grzewczej"],
      ["number.co1_korekta", "Korekta temperatury wody"],
      ["number.co1_woda_komfort", "Woda komfort (ręcznie)"],
      ["number.co1_woda_eko", "Woda eko (ręcznie)"],
    ],
    schedule: "sensor.harmonogram_co1",
  },
  co2: {
    title: "CO2 – ogrzewanie",
    power: "switch.co2_wlaczony",
    readings: [["sensor.t13_pokoj_co2", "W pokoju"], ["sensor.co2_zadana", "Woda zadana"]],
    temps: [["number.co2_pokoj_komfort", "Komfort"], ["number.co2_pokoj_eko", "Eko"]],
    water: [
      ["number.co2_krzywa", "Numer krzywej grzewczej"],
      ["number.co2_korekta", "Korekta temperatury wody"],
      ["number.co2_woda_komfort", "Woda komfort (ręcznie)"],
      ["number.co2_woda_eko", "Woda eko (ręcznie)"],
    ],
    schedule: "sensor.harmonogram_co2",
  },
};
const DAYS = [["pn_pt", "Poniedziałek–piątek"], ["sobota", "Sobota"], ["niedziela", "Niedziela"]];
const MODES = [["2", "Komfort"], ["1", "Eko"], ["0", "Wyłączone"]];
const modeName = (v) => MODES.find(([k]) => k === v)?.[1] ?? "";

/**
 * Zmiany zbierają się w oknie (this._draft) i idą do sterownika dopiero po
 * kliknięciu „Zapisz” – każdy zapis to osobne zapytanie do ekontrol.pl.
 */
class HewalexCircuitDialog extends HTMLElement {
  open(hass, circuit, idOf, onClose) {
    this._hass = hass;
    this._def = CIRCUITS[circuit];
    this._circuit = circuit;
    this._idOf = idOf;
    this._onClose = onClose;
    this._draft = {}; // {entity_id: wartość}
    this._days = {}; // {pn_pt: "0001…"}
    this._brush = "2";
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `<style>${DIALOG_CSS}</style><dialog aria-labelledby="t"></dialog>`;
    this._dlg = this.shadowRoot.querySelector("dialog");
    this._dlg.addEventListener("close", () => this.close());
    this._dlg.addEventListener("cancel", (ev) => this._saving && ev.preventDefault());
    this._dlg.addEventListener("click", (ev) => this._click(ev));
    this._dlg.addEventListener("change", (ev) => this._change(ev));
    this._dlg.addEventListener("pointerdown", (ev) => this._paintStart(ev));
    this._dlg.addEventListener("pointermove", (ev) => this._paintMove(ev));
    for (const t of ["pointerup", "pointercancel"]) this._dlg.addEventListener(t, () => this._paintEnd());
    this._dlg.addEventListener("keydown", (ev) => this._key(ev));
    document.body.appendChild(this);
    this._render();
    this._dlg.showModal();
  }

  close() {
    if (!this.isConnected) return;
    this.remove();
    this._onClose?.();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._painting && !this._saving && this._signature() !== this._sig) this._render();
  }

  _ids() {
    const d = this._def;
    return [d.power, "select.sterowanie_co", d.schedule, ...[...d.readings, ...d.temps, ...d.water].map(([k]) => k)]
      .map((k) => this._idOf(k))
      .filter(Boolean);
  }
  _signature() {
    const s = this._hass.states;
    const days = s[this._idOf(this._def.schedule)]?.attributes || {};
    return this._ids().map((id) => s[id]?.state).concat(DAYS.map(([d]) => days[d]), days.edytowalny).join("|");
  }

  _state(key) {
    const st = this._hass.states[this._idOf(key)];
    return st && !["unavailable", "unknown"].includes(st.state) ? st : undefined;
  }
  _value(st) {
    return this._draft[st.entity_id] ?? st.state;
  }
  _setDraft(st, value) {
    // powrót do wartości ze sterownika = brak zmiany
    const same = st.entity_id.startsWith("number.") ? Number(value) === Number(st.state) : value === st.state;
    if (same) delete this._draft[st.entity_id];
    else this._draft[st.entity_id] = value;
  }

  _schedule() {
    return this._state(this._def.schedule);
  }
  _hours(day) {
    return this._days[day] ?? this._schedule()?.attributes[day];
  }
  _setHours(day, hours) {
    if (hours === this._schedule()?.attributes[day]) delete this._days[day];
    else this._days[day] = hours;
  }
  _dirty() {
    return Object.keys(this._draft).length + Object.keys(this._days).length > 0;
  }

  // --- widok
  _render() {
    this._sig = this._signature();
    const active = this.shadowRoot.activeElement?.dataset?.k;
    const scroll = this._dlg.querySelector(".body")?.scrollTop ?? 0;
    const detailsOpen = this._dlg.querySelector("details")?.open;
    const d = this._def;
    const power = this._state(d.power);
    const on = power && this._value(power) === "on";
    const temps = d.temps.map(([k, n]) => this._stepper(k, n, true)).join("");
    const water = d.water.map(([k, n]) => this._stepper(k, n)).join("");
    const select = d.water.length ? this._select("select.sterowanie_co", "Sterowanie temp. wody (wspólne dla CO)") : "";
    const readings = d.readings
      .map(([k, n]) => [this._state(k), n, k])
      .filter(([st, , k]) => st && !(k.endsWith("_zadana") && Number(st.state) === 0))
      .map(
        ([st, n]) => `<button type="button" class="reading" data-info="${esc(st.entity_id)}">
          <span>${n}</span><b>${fmtNum(Number(st.state))}°</b></button>`
      )
      .join("");
    const canControl = power || temps || water || this._schedule()?.attributes.edytowalny;
    this._dlg.innerHTML = `
      <header>
        <h2 id="t">${d.title}</h2>
        ${
          power
            ? `<label class="switch"><span>${on ? "Włączone" : "Wyłączone"}</span>
                <input type="checkbox" role="switch" data-k="power" ${on ? "checked" : ""} ${this._saving ? "disabled" : ""}></label>`
            : ""
        }
        <button type="button" class="icon" data-act="close" data-k="close" aria-label="Zamknij"><ha-icon icon="mdi:close"></ha-icon></button>
      </header>
      <div class="body">
        ${readings ? `<div class="readings">${readings}</div>` : ""}
        ${
          canControl
            ? ""
            : `<p class="note">Zmiany są wyłączone. Włącz je w <b>Ustawienia → Urządzenia i usługi → Hewalex Ekontrol → Konfiguruj → Włącz sterowanie</b>.</p>`
        }
        ${temps ? `<h3>${this._circuit === "cwu" ? "Temperatura wody" : "Temperatura w pokoju"}</h3><div class="temps">${temps}</div>` : ""}
        ${this._scheduleHtml()}
        ${water || select ? `<details ${detailsOpen ? "open" : ""}><summary>Temperatura wody i krzywa grzewcza</summary>${select}${water}</details>` : ""}
      </div>
      ${
        canControl
          ? `<footer>
              <span class="msg ${this._error ? "err" : ""}" role="status">${esc(this._error || (this._saving ? "Zapisuję…" : this._saved && !this._dirty() ? "Zapisano w Ekontrol" : ""))}</span>
              <button type="button" class="text" data-act="reset" data-k="reset" ${this._dirty() && !this._saving ? "" : "disabled"}>Cofnij</button>
              <button type="button" class="primary" data-act="save" data-k="save" ${this._dirty() && !this._saving ? "" : "disabled"}>Zapisz</button>
            </footer>`
          : ""
      }`;
    this._dlg.querySelector(".body").scrollTop = scroll;
    if (active) this._dlg.querySelector(`[data-k="${active}"]`)?.focus();
  }

  _stepper(key, name, big = false) {
    const st = this._state(key);
    if (!st) return "";
    const a = st.attributes;
    const v = Number(this._value(st));
    const step = a.step || 1;
    const unit = a.unit_of_measurement ? "°" : "";
    const btn = (dir, icon, label, off) =>
      `<button type="button" class="icon" data-step="${dir}" data-key="${key}" data-k="${key}${dir}" aria-label="${esc(name)}: ${label}" ${off || this._saving ? "disabled" : ""}><ha-icon icon="${icon}"></ha-icon></button>`;
    return `<div class="stepper ${big ? "big" : ""} ${st.entity_id in this._draft ? "changed" : ""}">
      <span class="sname">${esc(name)}</span>
      ${btn(-1, "mdi:minus", "mniej", v <= a.min)}
      <output>${fmtNum(v, step < 1 ? 1 : 0)}${unit}</output>
      ${btn(1, "mdi:plus", "więcej", v >= a.max)}
    </div>`;
  }

  _select(key, name) {
    const st = this._state(key);
    if (!st) return "";
    const v = this._value(st);
    return `<label class="stepper"><span class="sname">${esc(name)}</span>
      <select data-k="${key}" data-key="${key}" ${this._saving ? "disabled" : ""}>${st.attributes.options
        .map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`)
        .join("")}</select></label>`;
  }

  _scheduleHtml() {
    const st = this._schedule();
    if (!st) return "";
    const edit = st.attributes.edytowalny && !this._saving;
    const now = new Date();
    const today = now.getDay() === 0 ? "niedziela" : now.getDay() === 6 ? "sobota" : "pn_pt";
    const rows = DAYS.filter(([day]) => this._hours(day)?.length === 24)
      .map(([day, label], i) => {
        const hours = this._hours(day);
        const cells = [...hours]
          .map(
            (m, h) => `<button type="button" class="cell m${m} ${day === today && h === now.getHours() ? "now" : ""}"
              data-day="${day}" data-h="${h}" data-k="${day}${h}" tabindex="${h === 0 ? 0 : -1}" ${edit ? "" : "disabled"}
              aria-label="${label}, ${h}–${h + 1}: ${modeName(m)}"><i></i><span>${h}</span></button>`
          )
          .join("");
        const copy =
          i === 0 && edit
            ? `<button type="button" class="text" data-act="copy" data-k="copy">Kopiuj na weekend</button>`
            : "";
        return `<div class="dayhead"><span>${label}</span>${copy}</div><div class="hours" role="group" aria-label="${label}">${cells}</div>`;
      })
      .join("");
    const brushes = MODES.map(
      ([v, n]) => `<button type="button" class="brush m${v}" data-brush="${v}" data-k="brush${v}" aria-pressed="${this._brush === v}" ${edit ? "" : "disabled"}><i></i>${n}</button>`
    ).join("");
    return `<h3>Harmonogram</h3>
      ${edit ? `<p class="hint">Wybierz tryb, a potem kliknij godziny albo przeciągnij po nich.</p>` : ""}
      <div class="brushes">${brushes}</div>${rows}`;
  }

  // --- obsługa
  _click(ev) {
    if (ev.target === this._dlg) {
      // kliknięcie w tło; z niezapisanymi zmianami okno zostaje
      const b = this._dlg.getBoundingClientRect();
      const outside = ev.clientX < b.left || ev.clientX > b.right || ev.clientY < b.top || ev.clientY > b.bottom;
      if (outside && !this._dirty() && !this._saving) this._dlg.close();
      return;
    }
    const el = ev.target.closest("button");
    if (!el || el.disabled) return;
    const { act, step, key, brush, info } = el.dataset;
    if (info) {
      if (this._dirty()) return;
      this._dlg.close();
      document
        .querySelector("home-assistant")
        ?.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: info }, bubbles: true, composed: true }));
    } else if (step) {
      const st = this._state(key);
      const a = st.attributes;
      const size = a.step || 1;
      const next = Math.round((Number(this._value(st)) + Number(step) * size) / size) * size;
      this._setDraft(st, Math.min(a.max, Math.max(a.min, next)));
      this._touched();
    } else if (brush) {
      this._brush = brush;
      this._render();
    } else if (act === "copy") {
      for (const [day] of DAYS.slice(1)) this._setHours(day, this._hours("pn_pt"));
      this._touched();
    } else if (act === "reset") {
      this._draft = {};
      this._days = {};
      this._touched();
    } else if (act === "save") this._save();
    else if (act === "close" && !this._saving) this._dlg.close();
  }

  _change(ev) {
    if (ev.target.dataset.k === "power") this._setDraft(this._state(this._def.power), ev.target.checked ? "on" : "off");
    else if (ev.target.tagName === "SELECT") this._setDraft(this._state(ev.target.dataset.key), ev.target.value);
    else return;
    this._touched();
  }

  _touched() {
    this._error = "";
    this._saved = false;
    this._render();
  }

  _paint(cell) {
    const { day, h } = cell.dataset;
    const hours = this._hours(day);
    const i = Number(h);
    if (hours[i] === this._brush) return;
    this._setHours(day, hours.slice(0, i) + this._brush + hours.slice(i + 1));
    cell.classList.remove("m0", "m1", "m2");
    cell.classList.add(`m${this._brush}`);
  }
  _paintStart(ev) {
    const cell = ev.target.closest?.(".cell");
    if (!cell || cell.disabled || ev.button) return;
    this._painting = cell.dataset.day;
    this._last = Number(cell.dataset.h);
    this._dlg.setPointerCapture?.(ev.pointerId);
    this._paint(cell);
  }
  _paintMove(ev) {
    if (!this._painting) return;
    const cell = this.shadowRoot.elementFromPoint(ev.clientX, ev.clientY)?.closest?.(".cell");
    if (!cell || cell.dataset.day !== this._painting) return;
    // szybki ruch potrafi przeskoczyć komórki – zamaluj też te pomiędzy
    const h = Number(cell.dataset.h);
    for (let i = Math.min(h, this._last); i <= Math.max(h, this._last); i++)
      this._paint(this._dlg.querySelector(`.cell[data-day="${this._painting}"][data-h="${i}"]`));
    this._last = h;
  }
  _paintEnd() {
    if (!this._painting) return;
    this._painting = null;
    this._touched();
  }
  _key(ev) {
    const cell = ev.target.closest?.(".cell");
    if (!cell) return;
    const move = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (move) {
      const next = this._dlg.querySelector(`.cell[data-day="${cell.dataset.day}"][data-h="${Number(cell.dataset.h) + move}"]`);
      next?.focus();
    } else if (ev.key === " " || ev.key === "Enter") {
      this._paint(cell);
      this._touched();
    } else return;
    ev.preventDefault();
  }

  async _save() {
    this._saving = true;
    this._error = "";
    this._render();
    try {
      for (const [id, value] of Object.entries(this._draft)) {
        const domain = id.split(".")[0];
        if (domain === "switch") await this._hass.callService("switch", value === "on" ? "turn_on" : "turn_off", { entity_id: id });
        else if (domain === "select") await this._hass.callService("select", "select_option", { entity_id: id, option: value });
        else await this._hass.callService("number", "set_value", { entity_id: id, value });
        delete this._draft[id];
      }
      if (Object.keys(this._days).length) {
        await this._hass.callService(DOMAIN, "set_schedule", {
          serial: this._schedule().attributes.numer_seryjny,
          circuit: this._circuit,
          ...this._days,
        });
        this._days = {};
      }
      this._saved = true;
    } catch (err) {
      this._error = `Nie zapisano: ${err?.message || err}`;
    }
    this._saving = false;
    this._render();
  }
}

const DIALOG_CSS = `
:host { --hot: var(--hewalex-hot-color, #e4572e); --eko: var(--success-color, #43a047); --off: var(--divider-color, rgba(127,127,127,.35)); }
dialog { box-sizing: border-box; width: min(680px, calc(100vw - 16px)); max-height: calc(100dvh - 16px); padding: 0; border: 0; overflow: hidden;
  border-radius: var(--ha-card-border-radius, 16px); color: var(--primary-text-color, #212121);
  background: var(--ha-card-background, var(--card-background-color, #fff)); font-family: var(--ha-font-family-body, Roboto, sans-serif); font-size: 15px; }
dialog[open] { display: flex; flex-direction: column; }
dialog::backdrop { background: rgba(0,0,0,.5); }
header, footer { display: flex; align-items: center; gap: 12px; padding: 12px 12px 12px 20px; }
footer { border-top: 1px solid var(--divider-color, #ddd); padding: 10px 16px 10px 20px; gap: 8px; }
h2 { flex: 1; margin: 0; font-size: 1.3em; font-weight: 500; }
h3 { margin: 20px 0 8px; font-size: 1em; font-weight: 500; }
.body { overflow-y: auto; padding: 0 20px 20px; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
button:disabled { cursor: default; }
:focus-visible { outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 2px; }
.icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; padding: 0; flex: none; }
.icon:disabled { opacity: .35; }
.switch { display: flex; align-items: center; gap: 8px; cursor: pointer; color: var(--secondary-text-color); }
.switch input { appearance: none; width: 44px; height: 24px; margin: 0; border-radius: 12px; background: var(--off); position: relative; cursor: pointer; transition: background .15s; }
.switch input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: translate .15s; }
.switch input:checked { background: var(--primary-color, #03a9f4); }
.switch input:checked::after { translate: 20px; }
.readings { display: flex; flex-wrap: wrap; gap: 4px 24px; }
.reading { padding: 4px 0; text-align: left; }
.reading span { display: block; font-size: .85em; color: var(--secondary-text-color); }
.reading b { font-size: 1.5em; font-weight: 500; font-variant-numeric: tabular-nums; }
.note { margin: 12px 0 0; color: var(--secondary-text-color); line-height: 1.5; }
.hint { margin: 0 0 8px; font-size: .9em; color: var(--secondary-text-color); }
.temps { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 8px; }
.stepper { display: flex; align-items: center; gap: 4px; min-height: 48px; }
.stepper.big { padding: 4px 4px 4px 14px; border: 1px solid var(--divider-color, #ddd); border-radius: 12px; }
.stepper.changed output { color: var(--primary-color, #03a9f4); }
.sname { flex: 1; }
output { min-width: 3.4em; text-align: center; font-variant-numeric: tabular-nums; font-weight: 500; }
.big output { font-size: 1.35em; }
select { font: inherit; color: inherit; background: var(--secondary-background-color, #eee); border: 0; border-radius: 8px; padding: 10px; max-width: 55%; }
details { margin-top: 20px; }
summary { cursor: pointer; padding: 10px 0; font-weight: 500; }
.brushes { display: flex; flex-wrap: wrap; gap: 8px; }
.brush { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px; border-radius: 20px; border: 1px solid var(--divider-color, #ddd); }
.brush i { width: 12px; height: 12px; border-radius: 3px; background: var(--c); }
.brush[aria-pressed="true"]:not(:disabled) { border-color: var(--c); box-shadow: inset 0 0 0 1px var(--c); }
.brush:disabled { border-color: transparent; padding-left: 0; }
.m0 { --c: var(--off); --f: 12%; } .m1 { --c: var(--eko); --f: 55%; } .m2 { --c: var(--hot); --f: 100%; }
.brush.m0 { --c: var(--secondary-text-color, #777); }
.dayhead { display: flex; justify-content: space-between; align-items: center; min-height: 36px; margin-top: 10px; }
.hours { display: grid; grid-template-columns: repeat(24, 1fr); touch-action: none; user-select: none; -webkit-user-select: none; }
.cell { display: block; padding: 0 1px; min-width: 0; }
.cell i { display: block; height: 44px; border-radius: 4px; pointer-events: none;
  background: linear-gradient(to top, var(--c) var(--f), color-mix(in srgb, var(--off) 35%, transparent) var(--f)); }
.cell span { display: block; font-size: 11px; line-height: 18px; text-align: center; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; pointer-events: none; }
.cell.now span { color: var(--primary-text-color); font-weight: 700; text-decoration: underline; }
.text, .primary { min-height: 40px; padding: 0 14px; border-radius: 20px; color: var(--primary-color, #03a9f4); font-weight: 500; }
.dayhead .text { padding: 0 4px; min-height: 36px; font-size: .9em; }
.primary { background: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff); padding: 0 22px; }
.text:disabled, .primary:disabled { opacity: .4; }
.msg { flex: 1; font-size: .9em; color: var(--secondary-text-color); }
.msg.err { color: var(--error-color, #db4437); }
@media (max-width: 599px) {
  .hours { grid-template-columns: repeat(12, 1fr); row-gap: 4px; }
  .cell i { height: 36px; }
  header { padding-left: 16px; gap: 4px; } .body { padding: 0 16px 16px; }
  h2 { font-size: 1.15em; }
}
@media (prefers-reduced-motion: reduce) { .switch input, .switch input::after { transition: none; } }
`;

// -------------------------------------------------------------- karta schematu
class HewalexPccoCard extends HTMLElement {
  static getStubConfig(hass) {
    return { type: "custom:hewalex-pcco-card", device_id: pickDevice(hass) };
  }

  setConfig(config) {
    this._config = { ...config };
    this._sig = null;
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
    if (this._dialog) this._dialog.hass = hass;
  }

  getCardSize() {
    return 7;
  }

  getGridOptions() {
    return { columns: "full", min_columns: 6 };
  }

  connectedCallback() {
    this.style.display = "block";
    if (!this._ro) {
      this._ro = new ResizeObserver(() => {
        const width = this.getBoundingClientRect().width;
        if (!width) return;
        const wide = width >= 560;
        if (wide !== this._wide) {
          this._wide = wide;
          this._sig = null;
          this._render();
        }
      });
    }
    this._ro.observe(this);
  }

  disconnectedCallback() {
    this._ro?.disconnect();
    this._dialog?.close();
  }

  // --- dostęp do encji
  _id(key) {
    return this._config.entities?.[key] || this._map[key];
  }
  _st(key) {
    const id = this._id(key);
    return id ? this._hass.states[id] : undefined;
  }
  _has(key) {
    return !!this._st(key);
  }
  /** temperatura zadana – sterownik podaje 0, gdy obieg nie ma zapotrzebowania */
  _hasSet(key) {
    return this._has(key) && this._num(key) !== 0;
  }
  _num(key) {
    const s = this._st(key);
    if (!s) return null;
    const v = parseFloat(s.state);
    return Number.isFinite(v) ? v : null;
  }
  _on(key) {
    const s = this._st(key);
    return s ? s.state === "on" : null;
  }
  _txt(key, digits = 1, unit) {
    const v = this._num(key);
    if (v == null) return "—";
    const u = unit ?? this._st(key)?.attributes.unit_of_measurement ?? "";
    return `${fmtNum(v, digits)}${u === "°C" ? "°" : u ? " " + u : ""}`;
  }

  _render() {
    if (!this._hass || !this._config) return;
    const hass = this._hass;
    const deviceId = pickDevice(hass, this._config.device_id);
    this._map = deviceId ? entityMap(hass, deviceId) : {};

    const ids = Object.values(this._map).concat(Object.values(this._config.entities || {}));
    const sig =
      `${this._wide}|${hass.themes?.darkMode}|` + ids.map((id) => `${hass.states[id]?.state}`).join("|");
    if (sig === this._sig) return;
    this._sig = sig;

    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.addEventListener("click", (ev) => {
        const el = ev.composedPath().find((n) => n.dataset?.e || n.dataset?.c);
        if (!el) return;
        if (el.dataset.c) return this._openCircuit(el.dataset.c);
        this.dispatchEvent(
          new CustomEvent("hass-more-info", { detail: { entityId: el.dataset.e }, bubbles: true, composed: true })
        );
      });
      this.shadowRoot.addEventListener("keydown", (ev) => {
        const c = ev.target.dataset?.c;
        if (!c || (ev.key !== "Enter" && ev.key !== " ")) return;
        ev.preventDefault();
        this._openCircuit(c);
      });
    }

    if (!deviceId || !Object.keys(this._map).length) {
      this.shadowRoot.innerHTML = `<style>${CSS}</style><ha-card><div class="empty">
        Nie znaleziono urządzenia integracji <b>Hewalex Ekontrol</b>.</div></ha-card>`;
      return;
    }

    const title = this._config.title ?? devName(hass.devices[deviceId]);
    const svg = this._wide === false ? this._svgTall() : this._svgWide();
    this.shadowRoot.innerHTML = `<style>${CSS}</style>
      <ha-card>
        <div class="head">
          <div class="title">
            <div class="name">${esc(title)}</div>
            <div class="mode">${this._modeText()}</div>
          </div>
          <div class="outdoor" ${this._data("sensor.t14_zewnetrzna")}>
            <ha-icon icon="mdi:thermometer"></ha-icon>
            <span class="big">${this._txt("sensor.t14_zewnetrzna")}</span>
            <span class="small">na zewnątrz</span>
          </div>
        </div>
        <div class="chips">${this._chips()}</div>
        <div class="svgwrap">${svg}</div>
        ${this._footer()}
      </ha-card>`;
  }

  /** okno z temperaturami i harmonogramem obiegu (cwu / co1 / co2) */
  _openCircuit(circuit) {
    if (this._dialog) return;
    this._dialog = document.createElement("hewalex-circuit-dialog");
    this._dialog.open(this._hass, circuit, (key) => this._id(key), () => (this._dialog = null));
  }

  _circuitAttrs(circuit) {
    return `class="circuit" data-c="${circuit}" role="button" tabindex="0" aria-label="${CIRCUITS[circuit].title}: temperatury i harmonogram"`;
  }

  _data(key) {
    const id = this._id(key);
    return id ? `data-e="${esc(id)}"` : "";
  }

  _modeText() {
    const parts = [];
    if (this._on("binary_sensor.alarm")) parts.push(`<span class="bad">Alarm</span>`);
    if (this._on("binary_sensor.rozmrazanie")) parts.push("Rozmrażanie");
    else if (this._on("binary_sensor.grzanie_cwu")) parts.push("Grzanie CWU");
    else if (this._on("binary_sensor.grzanie_co"))
      parts.push(this._st("sensor.tryb_co_stan")?.state?.match(/ch[łl]odz/i) ? "Chłodzenie" : "Grzanie CO");
    else if (this._on("binary_sensor.pc_wylaczona")) parts.push("Wyłączona");
    else if (this._on("binary_sensor.sprezarka")) parts.push("Praca");
    else parts.push("Postój");
    const stan = this._st("sensor.stan_sterownika")?.state;
    if (stan && !["unknown", "unavailable"].includes(stan)) parts.push(esc(stan));
    return parts.join(" · ");
  }

  _chip(key, icon, text, cls = "") {
    return `<div class="chip ${cls}" ${this._data(key)}><ha-icon icon="${icon}"></ha-icon><span>${text}</span></div>`;
  }

  _chips() {
    const out = [];
    if (this._has("binary_sensor.alarm")) {
      const alarm = this._on("binary_sensor.alarm");
      out.push(
        alarm
          ? this._chip("binary_sensor.alarm", "mdi:alert-circle", "Alarm", "bad")
          : this._chip("binary_sensor.alarm", "mdi:check-circle-outline", "Bez alarmów", "ok")
      );
    }
    if (this._has("binary_sensor.modem_online")) {
      const on = this._on("binary_sensor.modem_online");
      out.push(
        on
          ? this._chip("binary_sensor.modem_online", "mdi:lan-connect", "Modem online", "ok")
          : this._chip("binary_sensor.modem_online", "mdi:lan-disconnect", "Modem offline", "warn")
      );
    }
    if (this._has("binary_sensor.wysoka_taryfa")) {
      const hi = this._on("binary_sensor.wysoka_taryfa");
      out.push(
        this._chip("binary_sensor.wysoka_taryfa", hi ? "mdi:cash-plus" : "mdi:cash-minus", hi ? "Taryfa wysoka" : "Taryfa niska", hi ? "warn" : "")
      );
    }
    const tryb = this._st("sensor.tryb_co_stan")?.state;
    if (tryb && !["unknown", "unavailable"].includes(tryb)) {
      const cool = /ch[łl]odz/i.test(tryb);
      out.push(this._chip("sensor.tryb_co_stan", cool ? "mdi:snowflake" : "mdi:radiator", esc(tryb)));
    }
    return out.join("");
  }

  _footer() {
    const alarms = this._st("sensor.alarmy");
    const last = this._st("sensor.ostatni_odczyt")?.state;
    const bits = [];
    if (this._on("binary_sensor.alarm") && alarms?.state && alarms.state !== "brak")
      bits.push(`<span class="bad" ${this._data("sensor.alarmy")}><ha-icon icon="mdi:alert"></ha-icon>${esc(alarms.state)}</span>`);
    if (last && !["unknown", "unavailable"].includes(last))
      bits.push(`<span ${this._data("sensor.ostatni_odczyt")}>Odczyt ze sterownika: ${esc(last.slice(-8, -3) || last)}</span>`);
    return bits.length ? `<div class="foot">${bits.join("")}</div>` : "";
  }

  // --- stan przepływów
  _flow() {
    const p1 = this._on("binary_sensor.pompa_p1") ?? this._on("binary_sensor.sprezarka");
    const toCwu = !!this._on("binary_sensor.zawor_cwu");
    return {
      cwu: !!p1 && toCwu,
      co: !!p1 && !toCwu,
      ret: !!p1,
      cooling: !!this._on("binary_sensor.zawor_chlodzenie"),
    };
  }

  // --- elementy rysunku
  _pipe(d, active, color, extra = "") {
    return `<path d="${d}" class="pipe ${active ? "on" : ""}" style="--c:${active ? color : "var(--hw-idle)"}" ${extra}/>`;
  }

  _label(x, y, key, prefix, anchor = "middle", cls = "lbl") {
    if (!this._has(key)) return "";
    return `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls} link" ${this._data(key)}>${
      prefix ? `<tspan class="dim">${esc(prefix)} </tspan>` : ""
    }${this._txt(key)}</text>`;
  }

  _pump(x, y, key, r = 13) {
    if (!this._has(key)) return "";
    const on = this._on(key);
    return `<g class="pump ${on ? "on" : ""} link" ${this._data(key)} transform="translate(${x} ${y})">
      <circle r="${r}" class="body"/>
      <g class="rot"><path d="M${-r * 0.45} ${-r * 0.55} L${r * 0.65} 0 L${-r * 0.45} ${r * 0.55} Z" class="tri"/></g>
      <title>${esc(this._st(key).attributes.friendly_name)}: ${on ? "pracuje" : "stoi"}</title>
    </g>`;
  }

  _valve(x, y) {
    const key = this._has("binary_sensor.zawor_cwu") ? "binary_sensor.zawor_cwu" : null;
    const toCwu = this._on("binary_sensor.zawor_cwu");
    return `<g class="valve link" ${key ? this._data(key) : ""} transform="translate(${x} ${y})">
      <path d="M-11 -7 L0 0 L-11 7 Z M11 -7 L0 0 L11 7 Z" class="body"/>
      <path d="M-7 -11 L0 0 L7 -11 Z" class="body"/>
      <circle r="3" class="dot"/>
      <title>Zawór ZT2: ${toCwu ? "CWU" : "CO"}</title>
    </g>`;
  }

  _tank(x, y, w, h, name, tKey, setKey, heaterKey, id, circuit) {
    const t = this._num(tKey);
    const c = tempColor(t);
    const heat = this._on(heaterKey);
    const data = (key) => (circuit ? "" : this._data(key)); // w obiegu klika się cały zbiornik
    return `<g ${circuit ? this._circuitAttrs(circuit) : ""}>
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${c}" stop-opacity=".55"/>
        <stop offset="1" stop-color="${c}" stop-opacity=".12"/>
      </linearGradient></defs>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(26, w / 3)}" class="tank" fill="url(#${id})" style="--c:${c}"/>
      <text x="${x + w / 2}" y="${y + 24}" text-anchor="middle" class="tname">${esc(name)}</text>
      <text x="${x + w / 2}" y="${y + h / 2 + 8}" text-anchor="middle" class="tval link" ${data(tKey)}>${this._txt(tKey)}</text>
      ${
        this._hasSet(setKey)
          ? `<text x="${x + w / 2}" y="${y + h / 2 + 30}" text-anchor="middle" class="lbl link" ${data(setKey)}><tspan class="dim">zadana </tspan>${this._txt(setKey, 0)}</text>`
          : ""
      }
      ${
        this._has(heaterKey)
          ? `<g class="heater ${heat ? "on" : ""} link" ${this._data(heaterKey)}>
              <path d="M${x + w / 2 - 24} ${y + h - 18} l8 -8 l8 8 l8 -8 l8 8 l8 -8 l8 8" />
              <title>${esc(this._st(heaterKey).attributes.friendly_name)}: ${heat ? "włączona" : "wyłączona"}</title>
            </g>`
          : ""
      }
    </g>`;
  }

  _unit(x, y, w, h, tall) {
    const run = !!this._on("binary_sensor.sprezarka");
    const hz = this._num("sensor.sprezarka_hz") ?? 0;
    const defrost = this._on("binary_sensor.rozmrazanie");
    const spin = run ? Math.max(0.35, 2.4 - hz / 45).toFixed(2) : 0;
    const fx = x + (tall ? 70 : 64);
    const fy = y + (tall ? 78 : 92);
    const cx = x + (tall ? 180 : 148);
    const cy = fy;
    const stats = [
      this._has("sensor.sprezarka_hz") ? `<tspan class="link" ${this._data("sensor.sprezarka_hz")}>${this._txt("sensor.sprezarka_hz", 0)}</tspan>` : "",
      this._has("sensor.sprezarka_bieg") ? `<tspan class="link" ${this._data("sensor.sprezarka_bieg")}><tspan class="dim">bieg </tspan>${this._txt("sensor.sprezarka_bieg", 0)}</tspan>` : "",
      this._has("sensor.prad") ? `<tspan class="link" ${this._data("sensor.prad")}>${this._txt("sensor.prad", 1)}</tspan>` : "",
    ].filter(Boolean);
    const statsSvg = tall
      ? stats.map((s, i) => `<text x="${x + 250}" y="${y + 60 + i * 24}" class="lbl">${s}</text>`).join("")
      : `<text x="${x + w / 2}" y="${y + h - 22}" text-anchor="middle" class="lbl">${stats.join('<tspan class="dim"> · </tspan>')}</text>`;
    return `<g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" class="unit"/>
      <text x="${x + 16}" y="${y + 26}" class="tname" text-anchor="start">Pompa ciepła</text>
      ${defrost ? `<g class="defrost" ${this._data("binary_sensor.rozmrazanie")}><text x="${x + w - 14}" y="${y + 26}" text-anchor="end" class="lbl cold">❄ rozmrażanie</text></g>` : ""}
      <g class="fan ${run ? "on" : ""} link" ${this._data("binary_sensor.sprezarka")} style="--spin:${spin}s">
        <circle cx="${fx}" cy="${fy}" r="38" class="ring"/>
        <g class="rot" style="transform-origin:${fx}px ${fy}px">
          ${[0, 120, 240]
            .map((a) => `<path transform="rotate(${a} ${fx} ${fy})" d="M${fx} ${fy} C ${fx + 6} ${fy - 14}, ${fx + 22} ${fy - 30}, ${fx + 4} ${fy - 33} C ${fx - 10} ${fy - 30}, ${fx - 8} ${fy - 14}, ${fx} ${fy} Z" class="blade"/>`)
            .join("")}
        </g>
        <circle cx="${fx}" cy="${fy}" r="5" class="hub"/>
      </g>
      ${this._label(fx, fy + 60, "sensor.ta_powietrze", "Ta")}
      <g class="comp ${run ? "on" : ""} link" ${this._data("binary_sensor.sprezarka")}>
        <circle cx="${cx}" cy="${cy}" r="26" class="body"/>
        <path d="M${cx - 12} ${cy + 14} L${cx - 7} ${cy - 15} L${cx + 7} ${cy - 15} L${cx + 12} ${cy + 14}" class="mark"/>
        <title>Sprężarka: ${run ? "pracuje" : "stoi"}</title>
      </g>
      <text x="${cx}" y="${cy + 46}" text-anchor="middle" class="lbl dim">sprężarka</text>
      ${statsSvg}
    </g>`;
  }

  _room(x, y, w, name, roomKey, setKey, setPrefix, extraKey, extraPrefix, glyph = "house", circuit = null) {
    const g =
      glyph === "tap"
        ? `<path d="M${x + 14} ${y + 24} h22 a8 8 0 0 1 8 8 v6 M${x + 22} ${y + 24} v-6 h6 v6 M${x + 44} ${y + 44} v4" class="house"/>`
        : `<path d="M${x + 16} ${y + 32} l14 -12 l14 12 v16 h-28 z" class="house"/>`;
    const data = (key) => (circuit ? "" : this._data(key)); // w obiegu klika się całe pole
    return `<g ${circuit ? this._circuitAttrs(circuit) : ""}>
      <rect x="${x}" y="${y}" width="${w}" height="66" rx="14" class="room"/>
      ${g}
      <text x="${x + 54}" y="${y + 26}" class="tname" text-anchor="start">${esc(name)}</text>
      ${
        this._has(roomKey)
          ? `<text x="${x + 54}" y="${y + 52}" class="tval sm link" text-anchor="start" ${data(roomKey)}>${this._txt(roomKey)}</text>`
          : ""
      }
      ${this._hasSet(setKey) ? `<text x="${x + w - 12}" y="${y + 26}" text-anchor="end" class="lbl link" ${data(setKey)}><tspan class="dim">${setPrefix || "woda"} </tspan>${this._txt(setKey, 0)}</text>` : ""}
      ${extraKey && this._has(extraKey) ? `<text x="${x + w - 12}" y="${y + 52}" text-anchor="end" class="lbl link" ${data(extraKey)}><tspan class="dim">${extraPrefix} </tspan>${this._txt(extraKey)}</text>` : ""}
    </g>`;
  }

  _circ(x, y, anchor = "middle") {
    if (!this._has("binary_sensor.pompa_cyrkulacji") && !this._has("sensor.t9_cyrkulacja")) return "";
    const on = this._on("binary_sensor.pompa_cyrkulacji");
    return `<text x="${x}" y="${y}" text-anchor="${anchor}" class="lbl link ${on ? "" : "dim"}" ${this._data(
      this._has("binary_sensor.pompa_cyrkulacji") ? "binary_sensor.pompa_cyrkulacji" : "sensor.t9_cyrkulacja"
    )}>${on ? "↻ " : ""}cyrkulacja${this._has("sensor.t9_cyrkulacja") ? " " + this._txt("sensor.t9_cyrkulacja") : ""}</text>`;
  }

  _hasCo2() {
    return this._has("sensor.t13_pokoj_co2") || this._has("binary_sensor.pompa_co2") || this._has("sensor.co2_zadana");
  }

  // --- układ szeroki (≥ 560 px)
  _svgWide() {
    const f = this._flow();
    const hot = f.cooling ? "var(--hw-cold)" : tempColor(this._num("sensor.t6_wylot_skraplacza") ?? 45);
    const ret = tempColor(this._num("sensor.t3_wlot_skraplacza") ?? 30);
    const co2 = this._hasCo2();
    const H = co2 ? 380 : 330;
    const co1On = !!this._on("binary_sensor.pompa_co1");
    const co2On = !!this._on("binary_sensor.pompa_co2");
    const buf = tempColor(this._num("sensor.t2_bufor"));
    const co1Y = 236;
    const circ = this._has("binary_sensor.pompa_cyrkulacji") || this._has("sensor.t9_cyrkulacja");
    const cwuC = tempColor(this._num("sensor.t1_cwu"));
    const co2Y = 316;
    return `<svg class="wide" viewBox="0 0 800 ${H}" role="img" aria-label="Schemat pompy ciepła">
      ${this._pipe("M232 112 H330", f.cwu || f.co, hot)}
      ${this._pipe("M330 112 V62 H436", f.cwu, hot)}
      ${this._pipe("M330 112 V214 H436", f.co, hot)}
      ${this._pipe("M436 150 H392 V290", f.cwu, ret)}
      ${this._pipe(`M436 ${co2 ? 340 : 300} H392 V290`, f.co, ret)}
      ${this._pipe("M392 290 H232", f.ret, ret)}
      ${circ ? this._pipe("M536 62 H586", !!this._on("binary_sensor.pompa_cyrkulacji"), cwuC) : ""}
      ${this._pipe(`M536 ${co1Y} H586`, co1On, buf)}
      ${co2 ? this._pipe(`M536 ${co2Y} H586`, co2On, buf) : ""}
      ${this._unit(16, 30, 216, 290, false)}
      ${this._label(282, 102, "sensor.t6_wylot_skraplacza", "T6")}
      ${this._label(282, 280, "sensor.t3_wlot_skraplacza", "T3")}
      ${this._pump(330, 290, "binary_sensor.pompa_p1")}
      ${this._label(330, 318, "sensor.pompa_skraplacza_pwm", "P1", "middle", "lbl small")}
      ${this._valve(330, 112)}
      ${this._tank(436, 16, 100, 150, "CWU", "sensor.t1_cwu", "sensor.cwu_zadana", "binary_sensor.grzalka_cwu", "gCwu", "cwu")}
      ${circ ? this._pump(560, 62, "binary_sensor.pompa_cyrkulacji") : ""}
      ${circ ? this._room(586, 29, 206, "Cyrkulacja CWU", "sensor.t9_cyrkulacja", null, null, null, null, "tap") : ""}
      ${this._tank(436, 200, 100, co2 ? 160 : 120, "Bufor CO", "sensor.t2_bufor", null, "binary_sensor.grzalka_co", "gBuf")}
      ${this._pump(560, co1Y, "binary_sensor.pompa_co1")}
      ${this._room(586, co1Y - 33, 206, "CO1", "sensor.t12_pokoj_co1", "sensor.co1_zadana", null, "sensor.t11_za_mieszaczem", "T11", "house", "co1")}
      ${co2 ? this._pump(560, co2Y, "binary_sensor.pompa_co2") : ""}
      ${co2 ? this._room(586, co2Y - 33, 206, "CO2", "sensor.t13_pokoj_co2", "sensor.co2_zadana", null, null, null, "house", "co2") : ""}
    </svg>`;
  }

  // --- układ wąski (telefon)
  _svgTall() {
    const f = this._flow();
    const hot = f.cooling ? "var(--hw-cold)" : tempColor(this._num("sensor.t6_wylot_skraplacza") ?? 45);
    const ret = tempColor(this._num("sensor.t3_wlot_skraplacza") ?? 30);
    const co2 = this._hasCo2();
    const H = co2 ? 690 : 600;
    const co1On = !!this._on("binary_sensor.pompa_co1");
    const co2On = !!this._on("binary_sensor.pompa_co2");
    const buf = tempColor(this._num("sensor.t2_bufor"));
    return `<svg viewBox="0 0 400 ${H}" role="img" aria-label="Schemat pompy ciepła">
      ${this._pipe("M300 176 V220", f.cwu || f.co, hot)}
      ${this._pipe("M300 220 H118 V262", f.cwu, hot)}
      ${this._pipe("M300 220 V262", f.co, hot)}
      ${this._pipe("M56 360 H24", f.cwu, ret)}
      ${this._pipe("M300 422 V458 H24", f.co, ret)}
      ${this._pipe("M24 458 V120 H40", f.ret, ret)}
      ${this._pipe(`M356 360 H380 V${co2 ? 610 : 510}`, co1On || co2On, buf)}
      ${this._pipe("M380 510 H236", co1On, buf)}
      ${co2 ? this._pipe("M380 610 H236", co2On, buf) : ""}
      ${this._unit(40, 16, 344, 160, true)}
      ${this._label(306, 206, "sensor.t6_wylot_skraplacza", "T6", "start")}
      ${this._label(32, 210, "sensor.t3_wlot_skraplacza", "T3", "start")}
      ${this._pump(24, 300, "binary_sensor.pompa_p1")}
      ${this._valve(300, 220)}
      ${this._tank(56, 262, 124, 160, "CWU", "sensor.t1_cwu", "sensor.cwu_zadana", "binary_sensor.grzalka_cwu", "gCwu", "cwu")}
      ${this._circ(118, 442)}
      ${this._tank(244, 262, 112, 160, "Bufor CO", "sensor.t2_bufor", null, "binary_sensor.grzalka_co", "gBuf")}
      ${this._pump(330, 510, "binary_sensor.pompa_co1")}
      ${this._room(40, 477, 196, "CO1", "sensor.t12_pokoj_co1", "sensor.co1_zadana", null, "sensor.t11_za_mieszaczem", "T11", "house", "co1")}
      ${co2 ? this._pump(330, 610, "binary_sensor.pompa_co2") : ""}
      ${co2 ? this._room(40, 577, 196, "CO2", "sensor.t13_pokoj_co2", "sensor.co2_zadana", null, null, null, "house", "co2") : ""}
    </svg>`;
  }
}

const CSS = `
:host {
  --hw-hot: var(--hewalex-hot-color, #e4572e);
  --hw-cold: var(--hewalex-cold-color, #2f7fd6);
  --hw-idle: var(--divider-color, rgba(127,127,127,.35));
  --hw-ok: var(--success-color, #43a047);
  --hw-warn: var(--warning-color, #ffa600);
  --hw-bad: var(--error-color, #db4437);
}
ha-card { padding: 16px 16px 12px; overflow: hidden; }
.empty { padding: 8px 0; color: var(--secondary-text-color); }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.name { font-size: 1.25em; font-weight: 500; line-height: 1.3; color: var(--primary-text-color); }
.mode { color: var(--secondary-text-color); margin-top: 2px; }
.outdoor { display: grid; grid-template-columns: auto auto; align-items: center; column-gap: 4px; cursor: pointer; text-align: right; }
.outdoor ha-icon { color: var(--secondary-text-color); --mdc-icon-size: 20px; }
.outdoor .big { font-size: 1.6em; font-weight: 500; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
.outdoor .small { grid-column: 1 / span 2; font-size: .8em; color: var(--secondary-text-color); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 4px; }
.chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px 3px 6px; border-radius: 16px;
  font-size: .85em; color: var(--primary-text-color); cursor: pointer;
  background: color-mix(in srgb, var(--chip) 14%, transparent); --chip: var(--secondary-text-color); }
.chip ha-icon { --mdc-icon-size: 16px; color: var(--chip); }
.chip.ok { --chip: var(--hw-ok); } .chip.warn { --chip: var(--hw-warn); } .chip.bad { --chip: var(--hw-bad); }
.bad { color: var(--hw-bad); font-weight: 500; }
.svgwrap svg { display: block; width: 100%; height: auto; }
.foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; font-size: .8em; color: var(--secondary-text-color); margin-top: 4px; }
.foot span { cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.foot ha-icon { --mdc-icon-size: 14px; }

text { fill: var(--primary-text-color); font-family: var(--ha-font-family-body, inherit); }
.lbl { font-size: 14px; font-variant-numeric: tabular-nums; }
.lbl.small { font-size: 12px; }
.dim, .lbl.dim { fill: var(--secondary-text-color); }
.cold { fill: var(--hw-cold); }
.tname { font-size: 13px; fill: var(--secondary-text-color); font-weight: 500; letter-spacing: .02em; }
.tval { font-size: 24px; font-weight: 500; font-variant-numeric: tabular-nums; }
.tval.sm { font-size: 20px; }
svg.wide .lbl { font-size: 17px; }
svg.wide .lbl.small { font-size: 14px; }
svg.wide .tname { font-size: 15px; }
svg.wide .tval { font-size: 28px; }
svg.wide .tval.sm { font-size: 22px; }
.link { cursor: pointer; }
.link:hover { opacity: .75; }

.unit { fill: var(--secondary-background-color, rgba(127,127,127,.08)); stroke: var(--hw-idle); stroke-width: 1.5; }
.circuit { cursor: pointer; outline: none; }
.circuit:hover .room, .circuit:focus-visible .room { stroke: var(--primary-color, #03a9f4); }
.circuit:hover .tank, .circuit:focus-visible .tank { stroke-width: 3.5; }
.room { fill: transparent; stroke: var(--hw-idle); stroke-width: 1.5; }
.house { fill: none; stroke: var(--secondary-text-color); stroke-width: 2; stroke-linejoin: round; }
.tank { stroke: var(--c); stroke-width: 2; }

.pipe { fill: none; stroke: var(--c); stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; }
.pipe.on { stroke-dasharray: 10 8; animation: flow 1.1s linear infinite; }
@keyframes flow { to { stroke-dashoffset: -18; } }

.pump .body, .valve .body, .comp .body { fill: var(--ha-card-background, var(--card-background-color, #fff)); stroke: var(--secondary-text-color); stroke-width: 2; }
.pump .tri { fill: var(--secondary-text-color); }
.pump.on .body { stroke: var(--hw-ok); }
.pump.on .tri { fill: var(--hw-ok); }
.pump.on .rot { animation: spin 1.6s linear infinite; transform-box: view-box; transform-origin: 0 0; }
.valve .dot { fill: var(--secondary-text-color); }
.comp .mark { fill: none; stroke: var(--secondary-text-color); stroke-width: 2; stroke-linejoin: round; }
.comp.on .body { stroke: var(--hw-ok); }
.comp.on .mark { stroke: var(--hw-ok); }

.fan .ring { fill: var(--ha-card-background, var(--card-background-color, #fff)); stroke: var(--secondary-text-color); stroke-width: 2; }
.fan .blade { fill: var(--secondary-text-color); opacity: .55; }
.fan .hub { fill: var(--secondary-text-color); }
.fan.on .blade { fill: var(--hw-cold); opacity: .8; }
.fan.on .rot { animation: spin var(--spin) linear infinite; }

.heater path { fill: none; stroke: var(--hw-idle); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.heater.on path { stroke: var(--hw-hot); }

@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .pipe.on, .fan.on .rot, .pump.on .rot { animation: none; }
}
`;

// ---------------------------------------------------------- strategia dashboardu
const SENS = (k) => `sensor.${k}`;
const COUNTER_NAMES = {
  "sensor.sum_work_hp_heating": "Grzanie CO",
  "sensor.sum_work_hp_cwu": "Grzanie CWU",
  "sensor.sum_work_hp_cooling": "Chłodzenie",
  "sensor.sum_work_add_source_co_heating": "Dodatkowe źródło CO",
  "sensor.sum_work_heater_cwu": "Grzałka CWU",
  "sensor.sum_work_defrost_pc1": "Rozmrażanie",
};
const BIN = (k) => `binary_sensor.${k}`;

class HewalexDashboardStrategy extends HTMLElement {
  static async generate(config, hass) {
    // pompy PCCO pierwsze – pierwszy widok otwiera się domyślnie
    const devices = (config.device_id ? [hass.devices?.[config.device_id]].filter(Boolean) : hewalexDevices(hass)).sort(
      (a, b) => isPcco(hass, b.id) - isPcco(hass, a.id)
    );
    if (!devices.length) {
      return {
        title: "Hewalex",
        views: [
          {
            title: "Hewalex",
            cards: [
              {
                type: "markdown",
                content:
                  "## Brak urządzeń\nNie znaleziono urządzeń integracji **Hewalex Ekontrol**. Dodaj integrację w *Ustawienia → Urządzenia i usługi*.",
              },
            ],
          },
        ],
      };
    }
    const views = [];
    _hass = hass;
    for (const dev of devices) {
      _prefix = dev.name_by_user || dev.name || "";
      const m = entityMap(hass, dev.id);
      const suffix = devices.length > 1 ? ` – ${devName(dev)}` : "";
      const slug = devices.length > 1 ? `-${dev.id.slice(0, 6)}` : "";
      if (isPcco(hass, dev.id)) {
        views.push(pccoOverview(dev, m, `Pompa ciepła${suffix}`, `pompa${slug}`));
        views.push(pccoDiagnostics(dev, m, `Diagnostyka${suffix}`, `diagnostyka${slug}`));
      } else {
        views.push(genericView(hass, dev, m, devName(dev), `urzadzenie${slug}`));
      }
    }
    return { title: config.title || "Hewalex", views };
  }
}

// pomocnicze do budowania kart
let _hass;
let _prefix = "";
/** nazwa encji bez nazwy urządzenia: "T1 – woda użytkowa (CWU)" */
function short(id) {
  const fn = _hass?.states[id]?.attributes.friendly_name || id;
  return _prefix && fn.startsWith(_prefix + " ") ? fn.slice(_prefix.length + 1) : fn;
}
function pick(m, keys) {
  return keys.map((k) => m[k]).filter(Boolean);
}
function named(m, keys) {
  return pick(m, keys).map((entity) => ({ entity, name: short(entity) }));
}
function tiles(m, keys, extra = {}) {
  return named(m, keys).map((e) => ({ type: "tile", ...e, ...extra }));
}
/** pomija czujniki odłączone od sterownika (stale "unknown") */
function connected(m, keys) {
  return keys.filter((k) => m[k] && !["unknown", "unavailable"].includes(_hass?.states[m[k]]?.state));
}
function section(title, cards, extra = {}) {
  cards = cards.filter(Boolean);
  if (!cards.length) return null;
  return { type: "grid", ...extra, cards: [{ type: "heading", heading: title, heading_style: "title" }, ...cards] };
}
function history(title, m, keys, hours = 24) {
  const entities = named(m, keys);
  return entities.length ? { type: "history-graph", title, hours_to_show: hours, entities } : null;
}

function pccoOverview(dev, m, title, path) {
  const counters = [
    "sum_work_hp_heating",
    "sum_work_hp_cwu",
    "sum_work_hp_cooling",
    "sum_work_add_source_co_heating",
    "sum_work_heater_cwu",
    "sum_work_defrost_pc1",
  ].map(SENS);
  const counterIds = pick(m, counters);
  const counterTable = counterIds.length
    ? {
        type: "markdown",
        content:
          "| godziny | dziś | miesiąc | rok | łącznie |\n|:--|--:|--:|--:|--:|\n" +
          counters
            .filter((k) => m[k])
            .map((k) => [COUNTER_NAMES[k], m[k]])
            .map(
              ([name, id]) =>
                `| ${name} ` +
                `| {{ state_attr('${id}', 'dzisiaj') or 0 }} | {{ state_attr('${id}', 'ten_miesiac') or 0 }} ` +
                `| {{ state_attr('${id}', 'ten_rok') or 0 }} | {{ states('${id}') | float(0) | round(0) | int }} |`
            )
            .join("\n"),
      }
    : null;

  const controls = [
    ["Ogólne", ["switch.pompa_wlaczona", "switch.auto_co", "number.auto_co_temp", "select.tryb_co"]],
    ["CWU", ["switch.cwu_wlaczone", "number.cwu_komfort", "number.cwu_eko", "switch.grzalka_cwu_zezwolenie", "switch.tryb_goscie", "switch.cyrkulacja"]],
    [
      "CO1",
      [
        "switch.co1_wlaczony",
        "select.sterowanie_co",
        "number.co1_pokoj_komfort",
        "number.co1_pokoj_eko",
        "number.co1_woda_komfort",
        "number.co1_woda_eko",
        "number.co1_krzywa",
        "number.co1_korekta",
      ],
    ],
    [
      "CO2",
      [
        "switch.co2_wlaczony",
        "number.co2_pokoj_komfort",
        "number.co2_pokoj_eko",
        "number.co2_woda_komfort",
        "number.co2_woda_eko",
        "number.co2_krzywa",
        "number.co2_korekta",
      ],
    ],
  ]
    .map(([name, keys]) => {
      // "CWU – temperatura komfort" w karcie "CWU" -> "Temperatura komfort"
      const entities = named(m, keys).map((e) => {
        const n = e.name.replace(new RegExp(`^${name}\\s*[–-]\\s*`), "");
        return { ...e, name: n.charAt(0).toUpperCase() + n.slice(1) };
      });
      return entities.length ? { type: "entities", title: name, state_color: true, entities } : null;
    })
    .filter(Boolean);

  const badges = [
    [SENS("t14_zewnetrzna"), "Na zewnątrz"],
    [BIN("sprezarka"), "Sprężarka"],
    [BIN("alarm"), "Alarm"],
    [BIN("modem_online"), "Modem"],
  ]
    .filter(([k]) => m[k])
    .map(([k, name]) => ({ type: "entity", entity: m[k], name, show_name: true, show_state: true, show_icon: true }));

  return {
    type: "sections",
    title,
    path,
    icon: "mdi:heat-pump",
    max_columns: 4,
    badges,
    sections: [
      section("Schemat", [{ type: "custom:hewalex-pcco-card", device_id: dev.id, title: devName(dev) }], { column_span: 2 }),
      section("Temperatury", [
        ...tiles(m, ["t1_cwu", "t2_bufor", "t12_pokoj_co1", "t13_pokoj_co2", "t14_zewnetrzna", "ta_powietrze"].map(SENS), {
          grid_options: { columns: 6 },
        }),
        history("Ostatnie 24 h", m, ["t1_cwu", "t2_bufor", "t14_zewnetrzna"].map(SENS)),
      ]),
      section("Obieg grzewczy", [
        ...tiles(m, ["t6_wylot_skraplacza", "t3_wlot_skraplacza", "t11_za_mieszaczem", "co1_zadana", "cwu_zadana", "co2_zadana"].map(SENS), {
          grid_options: { columns: 6 },
        }),
        history("Zasilanie i powrót", m, ["t6_wylot_skraplacza", "t3_wlot_skraplacza", "t11_za_mieszaczem"].map(SENS)),
      ]),
      section("Sprężarka", [
        ...tiles(m, ["sprezarka_hz", "prad", "napiecie", "sprezarka_bieg"].map(SENS), { grid_options: { columns: 6 } }),
        history("Częstotliwość", m, [SENS("sprezarka_hz")]),
        history(
          "Praca – 24 h",
          m,
          ["sprezarka", "grzanie_cwu", "grzanie_co", "rozmrazanie", "grzalka_cwu", "grzalka_co", "wysoka_taryfa"].map(BIN)
        ),
      ]),
      section("Czas pracy", [
        counterIds.length
          ? {
              type: "statistics-graph",
              title: "Godziny pracy dziennie",
              entities: counterIds.map((entity) => ({ entity, name: COUNTER_NAMES[Object.keys(m).find((k) => m[k] === entity)] })),
              stat_types: ["change"],
              chart_type: "bar",
              period: "day",
              days_to_show: 14,
            }
          : null,
        counterTable,
      ]),
      section(
        "Sterowanie",
        controls.length
          ? controls
          : [
              {
                type: "markdown",
                content:
                  "Sterowanie jest wyłączone. Włączysz je w *Ustawienia → Urządzenia i usługi → Hewalex Ekontrol → Konfiguruj → Włącz sterowanie*.",
              },
            ]
      ),
      section("Stan", [
        {
          type: "entities",
          state_color: true,
          entities: named(
            m,
            [
              SENS("stan_sterownika"),
              SENS("tryb_co_stan"),
              SENS("program_cwu"),
              SENS("program_co1"),
              SENS("harmonogram_cwu"),
              SENS("harmonogram_co1"),
              SENS("harmonogram_co2"),
              SENS("stan_algorytmu"),
              SENS("aktywne_wyjscia"),
              SENS("alarmy"),
              BIN("alarm"),
              BIN("modem_online"),
              SENS("ostatni_odczyt"),
            ]
          ),
        },
      ]),
    ].filter(Boolean),
  };
}

function pccoDiagnostics(dev, m, title, path) {
  return {
    type: "sections",
    title,
    path,
    icon: "mdi:stethoscope",
    max_columns: 4,
    sections: [
      section("Obieg chłodniczy", [
        ...tiles(m, ["td_tloczenie", "ts_ssanie", "tp_parownik", "t4_czynnik", "cisnienie_hp", "cisnienie_lp"].map(SENS), {
          grid_options: { columns: 6 },
        }),
        history("Temperatury czynnika", m, ["td_tloczenie", "ts_ssanie", "tp_parownik", "ta_powietrze"].map(SENS)),
        history("Ciśnienia", m, ["cisnienie_hp", "cisnienie_lp"].map(SENS)),
      ]),
      section("Sprężarka i wentylator", [
        ...tiles(m, ["zawor_rozprezny", "wentylator_1", "pompa_skraplacza_pwm", "pompa_skraplacza_bieg"].map(SENS), {
          grid_options: { columns: 6 },
        }),
        history("Prąd i częstotliwość – 48 h", m, ["prad", "sprezarka_hz"].map(SENS), 48),
        history("Zawór i wentylator", m, ["zawor_rozprezny", "wentylator_1"].map(SENS)),
      ]),
      section("Pozostałe czujniki", [
        ...tiles(m, connected(m, ["t7", "t8", "t9_cyrkulacja", "srednia_auto_co"].map(SENS)), { grid_options: { columns: 6 } }),
        history(
          "Wyjścia – 24 h",
          m,
          ["pompa_p1", "zawor_cwu", "zawor_chlodzenie", "pompa_co1", "pompa_co2", "pompa_cyrkulacji", "pc_wylaczona"].map(BIN)
        ),
      ]),
    ].filter(Boolean),
  };
}

function genericView(hass, dev, m, title, path) {
  const ids = Object.values(m).sort();
  const numeric = ids.filter((id) => id.startsWith("sensor.") && hass.states[id]?.attributes.unit_of_measurement);
  const other = ids.filter((id) => !numeric.includes(id));
  return {
    type: "sections",
    title,
    path,
    icon: "mdi:chip",
    max_columns: 4,
    sections: [
      section("Odczyty", numeric.map((entity) => ({ type: "tile", entity, name: short(entity), grid_options: { columns: 6 } }))),
      section("Stan", other.length ? [{ type: "entities", state_color: true, entities: other.map((entity) => ({ entity, name: short(entity) })) }] : []),
      section("Historia", [
        numeric.length
          ? { type: "history-graph", hours_to_show: 24, entities: numeric.slice(0, 8).map((entity) => ({ entity, name: short(entity) })) }
          : null,
      ]),
    ].filter(Boolean),
  };
}

// ---------------------------------------------------------------- rejestracja
if (!customElements.get("hewalex-pcco-card")) {
  customElements.define("hewalex-pcco-card", HewalexPccoCard);
  customElements.define("hewalex-circuit-dialog", HewalexCircuitDialog);
  customElements.define("ll-strategy-dashboard-hewalex-ekontrol", HewalexDashboardStrategy);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "hewalex-pcco-card",
    name: "Hewalex – schemat pompy ciepła",
    description: "Schemat pompy PCCO na żywo: przepływy, temperatury, sprężarka, pompy i alarmy.",
    preview: true,
    documentationURL: "https://github.com/DodoMkw/hewalex",
  });
  console.info(`%c HEWALEX-EKONTROL %c ${VERSION} `, "background:#e4572e;color:#fff;font-weight:600", "");
}
