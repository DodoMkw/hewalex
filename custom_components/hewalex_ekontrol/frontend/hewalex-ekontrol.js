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

const VERSION = "0.2.0";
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
        const el = ev.composedPath().find((n) => n.dataset?.e);
        if (!el) return;
        this.dispatchEvent(
          new CustomEvent("hass-more-info", { detail: { entityId: el.dataset.e }, bubbles: true, composed: true })
        );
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

  _tank(x, y, w, h, name, tKey, setKey, heaterKey, id) {
    const t = this._num(tKey);
    const c = tempColor(t);
    const heat = this._on(heaterKey);
    return `<g>
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${c}" stop-opacity=".55"/>
        <stop offset="1" stop-color="${c}" stop-opacity=".12"/>
      </linearGradient></defs>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(26, w / 3)}" class="tank" fill="url(#${id})" style="--c:${c}"/>
      <text x="${x + w / 2}" y="${y + 24}" text-anchor="middle" class="tname">${esc(name)}</text>
      <text x="${x + w / 2}" y="${y + h / 2 + 8}" text-anchor="middle" class="tval link" ${this._data(tKey)}>${this._txt(tKey)}</text>
      ${
        this._hasSet(setKey)
          ? `<text x="${x + w / 2}" y="${y + h / 2 + 30}" text-anchor="middle" class="lbl link" ${this._data(setKey)}><tspan class="dim">zadana </tspan>${this._txt(setKey, 0)}</text>`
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

  _room(x, y, w, name, roomKey, setKey, setPrefix, extraKey, extraPrefix, glyph = "house") {
    const g =
      glyph === "tap"
        ? `<path d="M${x + 14} ${y + 24} h22 a8 8 0 0 1 8 8 v6 M${x + 22} ${y + 24} v-6 h6 v6 M${x + 44} ${y + 44} v4" class="house"/>`
        : `<path d="M${x + 16} ${y + 32} l14 -12 l14 12 v16 h-28 z" class="house"/>`;
    return `<g>
      <rect x="${x}" y="${y}" width="${w}" height="66" rx="14" class="room"/>
      ${g}
      <text x="${x + 54}" y="${y + 26}" class="tname" text-anchor="start">${esc(name)}</text>
      ${
        this._has(roomKey)
          ? `<text x="${x + 54}" y="${y + 52}" class="tval sm link" text-anchor="start" ${this._data(roomKey)}>${this._txt(roomKey)}</text>`
          : ""
      }
      ${this._hasSet(setKey) ? `<text x="${x + w - 12}" y="${y + 26}" text-anchor="end" class="lbl link" ${this._data(setKey)}><tspan class="dim">${setPrefix || "woda"} </tspan>${this._txt(setKey, 0)}</text>` : ""}
      ${extraKey && this._has(extraKey) ? `<text x="${x + w - 12}" y="${y + 52}" text-anchor="end" class="lbl link" ${this._data(extraKey)}><tspan class="dim">${extraPrefix} </tspan>${this._txt(extraKey)}</text>` : ""}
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
      ${this._tank(436, 16, 100, 150, "CWU", "sensor.t1_cwu", "sensor.cwu_zadana", "binary_sensor.grzalka_cwu", "gCwu")}
      ${circ ? this._pump(560, 62, "binary_sensor.pompa_cyrkulacji") : ""}
      ${circ ? this._room(586, 29, 206, "Cyrkulacja CWU", "sensor.t9_cyrkulacja", null, null, null, null, "tap") : ""}
      ${this._tank(436, 200, 100, co2 ? 160 : 120, "Bufor CO", "sensor.t2_bufor", null, "binary_sensor.grzalka_co", "gBuf")}
      ${this._pump(560, co1Y, "binary_sensor.pompa_co1")}
      ${this._room(586, co1Y - 33, 206, "CO1", "sensor.t12_pokoj_co1", "sensor.co1_zadana", null, "sensor.t11_za_mieszaczem", "T11")}
      ${co2 ? this._pump(560, co2Y, "binary_sensor.pompa_co2") : ""}
      ${co2 ? this._room(586, co2Y - 33, 206, "CO2", "sensor.t13_pokoj_co2", "sensor.co2_zadana") : ""}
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
      ${this._tank(56, 262, 124, 160, "CWU", "sensor.t1_cwu", "sensor.cwu_zadana", "binary_sensor.grzalka_cwu", "gCwu")}
      ${this._circ(118, 442)}
      ${this._tank(244, 262, 112, 160, "Bufor CO", "sensor.t2_bufor", null, "binary_sensor.grzalka_co", "gBuf")}
      ${this._pump(330, 510, "binary_sensor.pompa_co1")}
      ${this._room(40, 477, 196, "CO1", "sensor.t12_pokoj_co1", "sensor.co1_zadana", null, "sensor.t11_za_mieszaczem", "T11")}
      ${co2 ? this._pump(330, 610, "binary_sensor.pompa_co2") : ""}
      ${co2 ? this._room(40, 577, 196, "CO2", "sensor.t13_pokoj_co2", "sensor.co2_zadana") : ""}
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
.room { fill: none; stroke: var(--hw-idle); stroke-width: 1.5; }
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
    ["CO2", ["switch.co2_wlaczony", "number.co2_pokoj_komfort", "number.co2_pokoj_eko"]],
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
