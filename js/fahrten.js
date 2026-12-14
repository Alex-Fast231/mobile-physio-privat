// Mobile Physio Privat – Fahrten (seit 1.2.0).
// Jede Runde startet und endet zu Hause. Kilometer von Hand, gemerkt als Strecken
// (A->B = B->A). Kilometer in Zehnteln (84 = 8,4 km), Beträge in Cent.

import { euro } from "./preise.js";
import { esc, datumDe } from "./dokumente.js";

export const ZUHAUSE = "zuhause";
export const STANDARD_ANLASS = "Hausbesuche Physiotherapie";

export function kmText(km10) {
  return (km10 / 10).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

// "8,4" / "8.4" / "8" -> 84; ungültig -> null
export function km10AusText(text) {
  const t = String(text ?? "").trim().replace(/\s|km/gi, "").replace(",", ".");
  if (!/^\d+(\.\d)?$/.test(t)) return null;
  return Math.round(parseFloat(t) * 10);
}

export function betragFuer(km10, satzCent) {
  return Math.round((km10 * satzCent) / 10);
}

function normal(t) {
  return String(t || "").toLowerCase().replace(/str\./g, "straße").replace(/\s+/g, " ").replace(/\s*,\s*/g, ",").trim();
}

export function ortSchluessel(strasse, plzOrt) {
  if (!String(strasse || "").trim() && !String(plzOrt || "").trim()) return null;
  return normal(strasse) + "|" + normal(plzOrt);
}

// Schlüssel für den Ort eines Patienten: Straße + PLZ Ort; ohne Straße die Einrichtung
export function patientOrtSchluessel(p) {
  return ortSchluessel(p.strasse || p.einrichtung, p.plzOrt);
}

// Legt für jede Patientenadresse einen Ort an (gleiche Adresse = ein Ort). Gibt true zurück, wenn etwas neu ist.
export function orteAbgleichen(d, uid) {
  let neu = false;
  for (const p of d.patienten) {
    const k = patientOrtSchluessel(p);
    if (!k || d.orte.some((o) => o.schluessel === k)) continue;
    // Kurzname: Einrichtung (z. B. „Heim Müller“), sonst Straße
    d.orte.push({ id: uid(), typ: "patient", schluessel: k, name: (p.einrichtung || p.strasse || p.plzOrt || "").trim(), strasse: (p.strasse || "").trim(), plzOrt: (p.plzOrt || "").trim(), ausgeblendet: false, erstellt: Date.now() });
    neu = true;
  }
  return neu;
}

export function zuhauseOrt(e) {
  const strasse = e.fahrtZuhauseStrasse || e.strasse || "";
  const plzOrt = e.fahrtZuhausePlzOrt || e.plzOrt || "";
  return { id: ZUHAUSE, typ: "zuhause", name: "Zuhause", strasse, plzOrt };
}

export function ortVon(d, id) {
  if (id === ZUHAUSE) return zuhauseOrt(d.einstellungen);
  return d.orte.find((o) => o.id === id) || null;
}

export function ortFuerPatient(d, p) {
  const k = patientOrtSchluessel(p);
  return k ? d.orte.find((o) => o.schluessel === k) || null : null;
}

// Für das PDF: Kurzname oder, wenn der Name nur die Straße ist, Straße + Ort
export function zielText(o) {
  if (!o) return "?";
  if (o.typ === "zuhause") return "Zuhause";
  const adresse = [o.strasse, o.plzOrt].filter(Boolean).join(", ");
  if (!o.name || o.name === o.strasse) return adresse || o.name;
  return o.name;
}

export function streckeSchluessel(a, b) {
  return [a, b].sort().join("|");
}

export function gemerkt(d, a, b) {
  const v = d.strecken[streckeSchluessel(a, b)];
  return typeof v === "number" ? v : null;
}

export function haeufigkeit(d) {
  const n = {};
  for (const f of d.fahrten) for (const s of f.stationen || []) n[s.ortId] = (n[s.ortId] || 0) + 1;
  return n;
}

function kuerzel(p) {
  return [p.vorname, p.nachname].filter(Boolean).map((x) => x.trim()[0].toUpperCase() + ".").join(" ");
}

// Behandlungen eines Tages in Dokumentationsreihenfolge
function behandlungenAm(d, datum) {
  return d.behandlungen.filter((b) => b.datum === datum).sort((a, b) => (a.erstellt || 0) - (b.erstellt || 0));
}

function patientVonBehandlung(d, b) {
  const r = d.rezepte.find((x) => x.id === b.rezeptId);
  return r ? d.patienten.find((p) => p.id === r.patientId) : null;
}

// Vorschlag: Orte der behandelten Patienten in Doku-Reihenfolge (gleicher Ort hintereinander nur einmal)
export function vorschlagFuer(d, datum) {
  const ids = [];
  for (const b of behandlungenAm(d, datum)) {
    const p = patientVonBehandlung(d, b);
    const o = p && ortFuerPatient(d, p);
    if (o && ids[ids.length - 1] !== o.id && !ids.includes(o.id)) ids.push(o.id);
  }
  return ids;
}

// Kürzel der an diesem Tag an diesem Ort behandelten Patienten
export function kuerzelAm(d, datum, ortId) {
  const k = [];
  for (const b of behandlungenAm(d, datum)) {
    const p = patientVonBehandlung(d, b);
    const o = p && ortFuerPatient(d, p);
    if (o && o.id === ortId) { const x = kuerzel(p); if (x && !k.includes(x)) k.push(x); }
  }
  return k.join(", ");
}

// Tage mit Behandlungen, aber ohne Fahrt (bis heute, neueste zuerst)
export function fehlendeTage(d, heute) {
  const mitFahrt = new Set(d.fahrten.map((f) => f.datum));
  const ignoriert = new Set(d.einstellungen.fahrtIgnoriert || []);
  const tage = [...new Set(d.behandlungen.map((b) => b.datum))].filter((t) => t && t <= heute && !mitFahrt.has(t) && !ignoriert.has(t));
  return tage.filter((t) => vorschlagFuer(d, t).length > 0).sort().reverse();
}

// Strecke als Text, z. B. "Zuhause – Seniorenheim St. Anna – Hauptstraße 5 – Zuhause"
export function routeKurz(f) {
  return ["Zuhause", ...f.stationen.map((s) => s.name), "Zuhause"].join(" – ");
}

export function zieleText(f, mitKuerzel) {
  return f.stationen.map((s) => s.ziel + (mitKuerzel && s.kuerzel ? ` (${s.kuerzel})` : "")).join(" – ");
}

export function jahresFahrten(d, jahr) {
  const liste = d.fahrten.filter((f) => (f.datum || "").startsWith(String(jahr)))
    .sort((a, b) => a.datum.localeCompare(b.datum) || (a.erstellt || 0) - (b.erstellt || 0));
  const km10 = liste.reduce((s, f) => s + f.km10, 0);
  const betrag = liste.reduce((s, f) => s + f.betrag, 0);
  const saetze = [...new Set(liste.map((f) => f.kmSatz))];
  return { liste, km10, betrag, saetze };
}

// ---------- CSV ----------
function csvFeld(v) {
  const s = String(v ?? "");
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csvEuro = (c) => (c / 100).toFixed(2).replace(".", ",");
const csvKm = (k) => (k / 10).toFixed(1).replace(".", ",");

export function fahrtenCsv(jf, e) {
  const z = [["Datum", "Start", "Ziele (Reihenfolge)", "Ende", "Anlass", "km", "Satz EUR/km", "Betrag EUR", "Notiz"]];
  for (const f of jf.liste) z.push([datumDe(f.datum), f.start, zieleText(f, e.kuerzelZeigen), f.ende, f.anlass, csvKm(f.km10), csvEuro(f.kmSatz), csvEuro(f.betrag), f.notiz || ""]);
  z.push([]);
  z.push(["Summe", "", "", "", `${jf.liste.length} Fahrten`, csvKm(jf.km10), "", csvEuro(jf.betrag), ""]);
  z.push(["Fahrten mit dem Privat-Pkw, Start und Ende jeweils Wohnung."]);
  return "﻿" + z.map((r) => r.map(csvFeld).join(";")).join("\r\n") + "\r\n";
}

// ---------- Druck (mehrseitig) ----------
export function fahrtenHtml(jf, e, jahr) {
  const satz = jf.saetze.length === 1 ? euro(jf.saetze[0]) : jf.saetze.length ? jf.saetze.map(euro).join(" / ") : euro(e.kmSatz);
  return `
  <div class="blatt-lang fahrtenliste">
    <div class="bk">
      <div class="bk-praxis">${esc(e.praxis)}</div>
      <div class="bk-name">${esc(e.name)}${e.zusatz ? ` · ${esc(e.zusatz)}` : ""}</div>
    </div>
    <h1>Fahrtenliste ${esc(jahr)} – Fahrten mit dem Privat-Pkw</h1>
    <table class="verordnung">
      <tr><td>Name</td><td>${esc(e.name)}${e.steuernummer ? ` · Steuernummer ${esc(e.steuernummer)}` : ""}</td></tr>
      <tr><td>Zeitraum</td><td>01.01.${esc(jahr)} bis 31.12.${esc(jahr)}</td></tr>
      <tr><td>Fahrzeug</td><td>${e.kennzeichen ? `Privat-Pkw, Kennzeichen ${esc(e.kennzeichen)}` : "Privat-Pkw"}</td></tr>
      <tr><td>Wohnung</td><td>${esc([zuhauseOrt(e).strasse, zuhauseOrt(e).plzOrt].filter(Boolean).join(", "))}</td></tr>
      <tr><td>Kilometersatz</td><td>${satz} je gefahrenem Kilometer</td></tr>
    </table>
    <table class="liste fahrten">
      <thead><tr><th>Datum</th><th>Start</th><th>Ziele (Reihenfolge)</th><th>Ende</th><th>Anlass</th><th class="r">km</th><th class="r">Betrag</th></tr></thead>
      <tbody>${jf.liste.length ? jf.liste.map((f) => `<tr><td>${esc(datumDe(f.datum))}</td><td>${esc(f.start)}</td><td>${esc(zieleText(f, e.kuerzelZeigen))}</td><td>${esc(f.ende)}</td><td>${esc(f.anlass)}</td><td class="r">${kmText(f.km10)}</td><td class="r">${euro(f.betrag)}</td></tr>`).join("")
        : `<tr><td colspan="7">Keine Fahrten erfasst.</td></tr>`}</tbody>
      <tfoot><tr><td colspan="5">Summe ${jf.liste.length} Fahrten</td><td class="r">${kmText(jf.km10)}</td><td class="r">${euro(jf.betrag)}</td></tr></tfoot>
    </table>
    <p class="klein">Fahrten mit dem Privat-Pkw, Start und Ende jeweils Wohnung. Ansatz ${satz} je gefahrenem Kilometer.
    Summe ${kmText(jf.km10)} km = ${euro(jf.betrag)}.</p>
    <p class="hinweis-klein">Erstellt mit Mobile Physio Privat am ${esc(datumDe(new Date().toISOString().slice(0, 10)))}. Kilometer von Hand erfasst.</p>
  </div>`;
}
