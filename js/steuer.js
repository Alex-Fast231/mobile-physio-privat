// Mobile Physio Privat – Steuervorbereitung (Einnahmen-Überschuss-Rechnung).
// Alle Beträge sind Endbeträge in Cent (umsatzsteuerfrei, keine Vorsteuer).
// Einnahmen = bezahlte Rechnungen nach Datum "bezahlt am" (Zuflussprinzip).

import { euro } from "./preise.js";
import { esc, datumDe } from "./dokumente.js";
import { jahresFahrten, kmText } from "./fahrten.js";

export const KATEGORIEN = [
  "Verbrauchsmaterial",
  "Therapiematerial/Geräte",
  "Fahrtkosten sonstige (Parken, Bus/Bahn)",
  "Versicherungen und Beiträge",
  "Fortbildung",
  "Software und Telefon",
  "Bürobedarf und Porto",
  "Sonstiges",
];

export const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

// Nächste Belegnummer A-JJJJ-NNN. zaehler = einstellungen.belegZaehler (wird erhöht).
export function naechsteBelegNr(ausgaben, zaehler, jahr) {
  const vorhanden = ausgaben
    .filter((a) => a.nr && a.nr.startsWith(`A-${jahr}-`))
    .map((a) => parseInt(a.nr.slice(7), 10) || 0);
  const n = Math.max(zaehler[jahr] || 0, ...vorhanden, 0) + 1;
  zaehler[jahr] = n;
  return `A-${jahr}-${String(n).padStart(3, "0")}`;
}

export function jahresdaten(daten, jahr) {
  const j = String(jahr);
  const einnahmen = daten.rechnungen
    .filter((r) => r.status === "bezahlt" && (r.bezahltAm || "").startsWith(j))
    .sort((a, b) => a.bezahltAm.localeCompare(b.bezahltAm) || a.nummer.localeCompare(b.nummer))
    .map((r) => ({ nummer: r.nummer, patient: r.doc.patient.name, datum: r.datum, bezahltAm: r.bezahltAm, betrag: r.betrag }));
  const offen = daten.rechnungen
    .filter((r) => r.status === "offen" && (r.datum || "").startsWith(j))
    .sort((a, b) => a.datum.localeCompare(b.datum))
    .map((r) => ({ nummer: r.nummer, patient: r.doc.patient.name, datum: r.datum, faellig: r.faellig, betrag: r.betrag }));
  const ausgaben = daten.ausgaben
    .filter((a) => (a.datum || "").startsWith(j))
    .sort((a, b) => a.datum.localeCompare(b.datum) || (a.nr || "").localeCompare(b.nr || ""));
  const jeKategorie = KATEGORIEN.map((k) => ({ kategorie: k, summe: ausgaben.filter((a) => a.kategorie === k).reduce((s, a) => s + a.betrag, 0) }))
    .filter((k) => k.summe !== 0);
  // unbekannte Kategorien (z. B. aus späteren Versionen) nicht verlieren
  for (const a of ausgaben) if (!KATEGORIEN.includes(a.kategorie) && !jeKategorie.find((k) => k.kategorie === a.kategorie)) {
    jeKategorie.push({ kategorie: a.kategorie, summe: ausgaben.filter((x) => x.kategorie === a.kategorie).reduce((s, x) => s + x.betrag, 0) });
  }
  // Fahrten aus der Fahrtenliste (seit 1.2.0) als eigene Ausgabenzeile
  const fahrten = jahresFahrten(daten, j);
  const satzText = fahrten.saetze.length === 1 ? ` × ${euro(fahrten.saetze[0])}` : "";
  const fahrtLabel = `Fahrtkosten laut Fahrtenliste (${kmText(fahrten.km10)} km${satzText})`;
  if (fahrten.liste.length) jeKategorie.push({ kategorie: fahrtLabel, summe: fahrten.betrag, fahrten: true });
  const doppeltPruefen = fahrten.liste.length > 0 && ausgaben.some((a) => a.kategorie === "Fahrtkosten" && a.km);
  const summeEin = einnahmen.reduce((s, e) => s + e.betrag, 0);
  const summeAus = ausgaben.reduce((s, a) => s + a.betrag, 0) + fahrten.betrag;
  const monate = MONATE.map((name, i) => {
    const mm = `${j}-${String(i + 1).padStart(2, "0")}`;
    return {
      name,
      ein: einnahmen.filter((e) => e.bezahltAm.startsWith(mm)).reduce((s, e) => s + e.betrag, 0),
      aus: ausgaben.filter((a) => a.datum.startsWith(mm)).reduce((s, a) => s + a.betrag, 0)
        + fahrten.liste.filter((f) => f.datum.startsWith(mm)).reduce((s, f) => s + f.betrag, 0),
    };
  });
  return {
    jahr: j, einnahmen, offen, ausgaben, jeKategorie, monate, fahrten, fahrtLabel, doppeltPruefen,
    summeEin, summeAus, summeOffen: offen.reduce((s, o) => s + o.betrag, 0), ergebnis: summeEin - summeAus,
  };
}

// ---------- CSV (Semikolon, deutsche Zahlen, UTF-8 mit BOM) ----------
function csvFeld(v) {
  const s = String(v ?? "");
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csvZahl(cent) {
  return (cent / 100).toFixed(2).replace(".", ",");
}

export function jahresCsv(jd) {
  const zeilen = [["Typ", "Nr.", "Datum Zahlung/Ausgabe", "Rechnungsdatum", "Patient / Bezeichnung", "Kategorie", "Beleg vorhanden", "Notiz", "Betrag EUR"]];
  for (const e of jd.einnahmen) zeilen.push(["Einnahme", e.nummer, datumDe(e.bezahltAm), datumDe(e.datum), e.patient, "Physiotherapie (umsatzsteuerfrei)", "", "", csvZahl(e.betrag)]);
  for (const a of jd.ausgaben) zeilen.push(["Ausgabe", a.nr, datumDe(a.datum), "", a.bezeichnung, a.kategorie, a.beleg ? "ja" : "nein",
    [a.km ? `${a.km} km` : "", a.notiz].filter(Boolean).join(" · "), csvZahl(a.betrag)]);
  if (jd.fahrten.liste.length) zeilen.push(["Ausgabe", "Fahrtenliste", `31.12.${jd.jahr}`, "", jd.fahrtLabel, "Fahrtkosten laut Fahrtenliste", "Fahrtenliste",
    `${jd.fahrten.liste.length} Fahrten, Einzelaufstellung siehe Fahrtenliste`, csvZahl(jd.fahrten.betrag)]);
  zeilen.push([]);
  zeilen.push(["Summe Einnahmen", "", "", "", "", "", "", "", csvZahl(jd.summeEin)]);
  zeilen.push(["Summe Ausgaben", "", "", "", "", "", "", "", csvZahl(jd.summeAus)]);
  zeilen.push([jd.ergebnis >= 0 ? "Gewinn" : "Verlust", "", "", "", "", "", "", "", csvZahl(jd.ergebnis)]);
  return "﻿" + zeilen.map((z) => z.map(csvFeld).join(";")).join("\r\n") + "\r\n";
}

// ---------- Druck (mehrseitig) ----------
export function jahresHtml(jd, e) {
  const ergebnisText = jd.ergebnis >= 0 ? "Gewinn" : "Verlust";
  return `
  <div class="blatt-lang">
    <div class="bk">
      <div class="bk-praxis">${esc(e.praxis)}</div>
      <div class="bk-name">${esc(e.name)}${e.zusatz ? ` · ${esc(e.zusatz)}` : ""}</div>
      <div class="bk-kontakt">${[e.strasse, e.plzOrt].filter(Boolean).map(esc).join(" · ")}${e.steuernummer ? ` · Steuernummer ${esc(e.steuernummer)}` : ""}</div>
    </div>
    <h1>Steuervorbereitung ${esc(jd.jahr)} – Einnahmen-Überschuss-Rechnung (vorläufig)</h1>
    <table class="ergebnis">
      <tr><td>Betriebseinnahmen (bezahlte Rechnungen)</td><td class="r">${euro(jd.summeEin)}</td></tr>
      <tr><td>Betriebsausgaben</td><td class="r">− ${euro(jd.summeAus)}</td></tr>
      <tr class="summe"><td>${ergebnisText}</td><td class="r">${euro(jd.ergebnis)}</td></tr>
    </table>
    <p class="klein">Zeitraum 01.01.${esc(jd.jahr)} bis 31.12.${esc(jd.jahr)}. Einnahmen nach Zahlungseingang (Datum „bezahlt am“).
    Alle Leistungen sind nach § 4 Nr. 14 Buchst. a UStG umsatzsteuerfrei; die Beträge sind Endbeträge.
    Stand: ${esc(datumDe(new Date().toISOString().slice(0, 10)))}.</p>

    <h2>Einnahmen (${jd.einnahmen.length})</h2>
    <table class="liste">
      <thead><tr><th>Rechnungsnr.</th><th>Patient/in</th><th>Rechnungsdatum</th><th>bezahlt am</th><th class="r">Betrag</th></tr></thead>
      <tbody>${jd.einnahmen.length ? jd.einnahmen.map((x) => `<tr><td>${esc(x.nummer)}</td><td>${esc(x.patient)}</td><td>${esc(datumDe(x.datum))}</td><td>${esc(datumDe(x.bezahltAm))}</td><td class="r">${euro(x.betrag)}</td></tr>`).join("")
        : `<tr><td colspan="5">Keine bezahlten Rechnungen in diesem Jahr.</td></tr>`}</tbody>
      <tfoot><tr><td colspan="4">Summe Einnahmen</td><td class="r">${euro(jd.summeEin)}</td></tr></tfoot>
    </table>
    ${jd.offen.length ? `<p class="klein">Noch offen (Rechnungsdatum ${esc(jd.jahr)}, zählen erst bei Zahlung): ${jd.offen.map((o) => `${esc(o.nummer)} ${esc(o.patient)} ${euro(o.betrag)}`).join("; ")} – zusammen ${euro(jd.summeOffen)}.</p>` : ""}

    <h2>Ausgaben (${jd.ausgaben.length}${jd.fahrten.liste.length ? " + Fahrtenliste" : ""})</h2>
    <table class="liste">
      <thead><tr><th>Belegnr.</th><th>Datum</th><th>Bezeichnung</th><th>Kategorie</th><th class="r">Betrag</th></tr></thead>
      <tbody>${jd.ausgaben.length ? jd.ausgaben.map((a) => `<tr><td>${esc(a.nr)}</td><td>${esc(datumDe(a.datum))}</td><td>${esc(a.bezeichnung)}${a.km ? ` (${esc(a.km)} km)` : ""}${a.beleg ? "" : " <em>(ohne Beleg)</em>"}</td><td>${esc(a.kategorie)}</td><td class="r">${euro(a.betrag)}</td></tr>`).join("")
        : jd.fahrten.liste.length ? "" : `<tr><td colspan="5">Keine Ausgaben erfasst.</td></tr>`}
        ${jd.fahrten.liste.length ? `<tr><td>Fahrtenliste</td><td>${esc(jd.jahr)}</td><td>${esc(jd.fahrtLabel)}, ${jd.fahrten.liste.length} Fahrten (Einzelaufstellung siehe Fahrtenliste)</td><td>Fahrtkosten</td><td class="r">${euro(jd.fahrten.betrag)}</td></tr>` : ""}</tbody>
      <tfoot><tr><td colspan="4">Summe Ausgaben</td><td class="r">${euro(jd.summeAus)}</td></tr></tfoot>
    </table>

    <h2>Ausgaben nach Kategorie</h2>
    <table class="liste schmal">
      <thead><tr><th>Kategorie</th><th class="r">Summe</th></tr></thead>
      <tbody>${jd.jeKategorie.length ? jd.jeKategorie.map((k) => `<tr><td>${esc(k.kategorie)}</td><td class="r">${euro(k.summe)}</td></tr>`).join("") : `<tr><td colspan="2">–</td></tr>`}</tbody>
      <tfoot><tr><td>Summe</td><td class="r">${euro(jd.summeAus)}</td></tr></tfoot>
    </table>

    <h2>Monatsübersicht</h2>
    <table class="liste schmal">
      <thead><tr><th>Monat</th><th class="r">Einnahmen</th><th class="r">Ausgaben</th><th class="r">Saldo</th></tr></thead>
      <tbody>${jd.monate.map((m) => `<tr><td>${m.name}</td><td class="r">${euro(m.ein)}</td><td class="r">${euro(m.aus)}</td><td class="r">${euro(m.ein - m.aus)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td>Jahr ${esc(jd.jahr)}</td><td class="r">${euro(jd.summeEin)}</td><td class="r">${euro(jd.summeAus)}</td><td class="r">${euro(jd.ergebnis)}</td></tr></tfoot>
    </table>

    <p class="hinweis-klein">Vorbereitung für die Steuererklärung, ersetzt keine Steuerberatung.</p>
  </div>`;
}
