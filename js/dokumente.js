// Mobile Physio Privat – Kostenvoranschlag und Rechnung als A4-Blatt (HTML).
// Gedruckt wird über window.print() mit css/druck.css („Als PDF speichern“).

import { euro, faktorText, hbFaktorHinweis } from "./preise.js";

export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function datumDe(iso) {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso);
}

export function heuteIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function plusTage(iso, tage) {
  const [j, m, t] = iso.split("-").map(Number);
  const d = new Date(j, m - 1, t + Number(tage || 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function patientName(p) {
  return [p.vorname, p.nachname].filter(Boolean).join(" ");
}

function patientBriefanrede(p) {
  if (p.anrede === "Frau") return `Sehr geehrte Frau ${p.nachname}`;
  if (p.anrede === "Herr") return `Sehr geehrter Herr ${p.nachname}`;
  return `Guten Tag ${patientName(p)}`;
}

// Empfänger des Briefs. p.re.art (seit 1.3.0):
//   "post"       = Rechnung auf den Patienten, Zustellung an Betreuer/Angehörige (c/o)
//   "empfaenger" = anderer Rechnungsempfänger (Standard für ältere Daten)
// p.re.versand (seit 1.4.0): "post" (Standard) oder "email" – dann keine Postanschrift nötig.
export function empfaengerVon(p) {
  const name = [p.anrede, p.vorname, p.nachname].filter(Boolean).join(" ");
  const patientZeilen = [name, p.einrichtung, p.strasse, p.plzOrt].filter(Boolean);
  if (p.re && p.re.aktiv && p.re.name) {
    const perMail = p.re.versand === "email";
    const mailHinweis = perMail ? `Zustellung per E-Mail an ${p.re.name}${p.re.zusatz ? " (" + p.re.zusatz + ")" : ""}${p.re.email ? ", " + p.re.email : ""}` : "";
    if (p.re.art === "post") {
      return {
        // per E-Mail: Anschrift des Patienten, Hinweis auf den Versand
        zeilen: perMail ? patientZeilen : [name, `c/o ${p.re.name}`, p.re.zusatz, p.re.strasse, p.re.plzOrt].filter(Boolean),
        briefanrede: (p.re.briefanrede || "").trim() || patientBriefanrede(p),
        name: p.re.name, // unterschreibt in der Regel den Kostenvoranschlag
        hinweis: mailHinweis, email: perMail ? p.re.email || "" : "",
      };
    }
    return {
      zeilen: perMail ? [p.re.name, p.re.zusatz, p.re.email ? `per E-Mail: ${p.re.email}` : ""].filter(Boolean) : [p.re.name, p.re.zusatz, p.re.strasse, p.re.plzOrt].filter(Boolean),
      briefanrede: (p.re.briefanrede || "").trim() || "Guten Tag",
      name: p.re.name,
      hinweis: "", email: perMail ? p.re.email || "" : "",
    };
  }
  return {
    zeilen: patientZeilen,
    briefanrede: patientBriefanrede(p),
    name: patientName(p),
  };
}

export function patientMitAnrede(p) {
  return [p.anrede, p.vorname, p.nachname].filter(Boolean).join(" ");
}

// "10 × Allgemeine Krankengymnastik (je Termin 3 Einheiten)"
export function verordnetText(kalk) {
  const teile = kalk.zeilen.map((z) => `${z.anzahl} × ${z.name}${z.einheiten !== 1 ? ` (je Termin ${z.einheiten} Einheiten)` : ""}`);
  if (kalk.hb) teile.push(kalk.hb.preisId === "hbse" ? "Hausbesuch in sozialer Einrichtung" : "Hausbesuch");
  return teile.join("; ");
}

export function absenderZeile(e) {
  return [e.name, e.strasse, e.plzOrt].filter(Boolean).join(" · ");
}

function briefkopf(e) {
  return `
    <div class="bk">
      <div class="bk-praxis">${esc(e.praxis)}</div>
      <div class="bk-name">${esc(e.name)}${e.zusatz ? ` · ${esc(e.zusatz)}` : ""}</div>
      <div class="bk-kontakt">${[e.strasse, e.plzOrt].filter(Boolean).map(esc).join(" · ")}<br>
      ${[e.telefon ? "Tel. " + e.telefon : "", e.email].filter(Boolean).map(esc).join(" · ")}</div>
    </div>`;
}

function anschrift(e, empf, infoZeilen) {
  return `
    <div class="anschrift-reihe">
      <div class="anschrift">
        <div class="absender">${esc(absenderZeile(e))}</div>
        ${empf.zeilen.map((z) => `<div>${esc(z)}</div>`).join("")}
        ${empf.hinweis ? `<div class="versand-hinweis">${esc(empf.hinweis)}</div>` : ""}
      </div>
      <table class="info">
        ${infoZeilen.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}
      </table>
    </div>`;
}

function fusszeile(e) {
  return `
    <div class="fuss">
      <div>${esc(e.praxis)}<br>${esc(e.name)}<br>${esc(e.strasse)}<br>${esc(e.plzOrt)}</div>
      <div>${e.telefon ? "Tel. " + esc(e.telefon) + "<br>" : ""}${esc(e.email)}</div>
      <div>${esc(e.bank)}<br>IBAN ${esc(e.iban)}<br>BIC ${esc(e.bic)}</div>
      <div>Steuernummer<br>${esc(e.steuernummer)}</div>
    </div>`;
}

function verordnungBlock(v) {
  return `
    <table class="verordnung">
      <tr><td>Verordnung</td><td>${esc(v.arzt)}${v.arztOrt ? ", " + esc(v.arztOrt) : ""}, ausgestellt am ${esc(datumDe(v.ausstellung))}</td></tr>
      <tr><td>Verordnet</td><td>${esc(v.verordnet)}${v.termine ? ` · ${esc(v.termine)} Termine` : ""}${v.frequenz ? ` · ${esc(v.frequenz)}` : ""}</td></tr>
      ${v.diagnose ? `<tr><td>Diagnose</td><td>${esc(v.diagnose)}</td></tr>` : ""}
    </table>`;
}

function postenTabelle(zeilen, summe, summeText) {
  return `
    <table class="posten">
      <thead><tr><th>Leistung</th><th class="r">Menge</th><th class="r">Einzelpreis</th><th class="r">Betrag</th></tr></thead>
      <tbody>
        ${zeilen.map((z) => `<tr><td>${esc(z.name)}</td><td class="r">${z.menge}</td><td class="r">${euro(z.einzelpreis)}</td><td class="r">${euro(z.betrag)}</td></tr>`).join("")}
      </tbody>
      <tfoot><tr><td colspan="3">${esc(summeText)}</td><td class="r">${euro(summe)}</td></tr></tfoot>
    </table>`;
}

// daten: { e (Einstellungen-Briefkopf), patient, rezept, kalk, kv (Unterschrift oder null), datum }
// Momentaufnahme für den unterschriebenen Kostenvoranschlag: alles, was auf dem
// Blatt steht, damit spätere Änderungen (Briefkopf, Adresse) ihn nicht verändern.
export function kvMomentaufnahme({ e, patient, rezept, kalk, datum, textStand }) {
  const kopie = (o) => JSON.parse(JSON.stringify(o));
  return {
    e: { praxis: e.praxis, name: e.name, zusatz: e.zusatz, strasse: e.strasse, plzOrt: e.plzOrt, telefon: e.telefon, email: e.email,
      steuernummer: e.steuernummer, iban: e.iban, bic: e.bic, bank: e.bank, kontoinhaber: e.kontoinhaber },
    patient: { anrede: patient.anrede, vorname: patient.vorname, nachname: patient.nachname, geburtsdatum: patient.geburtsdatum,
      einrichtung: patient.einrichtung || "", strasse: patient.strasse, plzOrt: patient.plzOrt, re: kopie(patient.re || {}) },
    rezept: { arzt: rezept.arzt, arztOrt: rezept.arztOrt, ausstellung: rezept.ausstellung, diagnose: rezept.diagnose,
      termine: rezept.termine, frequenz: rezept.frequenz },
    kalk: kopie(kalk),
    datum,
    ...(textStand ? { textStand } : {}),
  };
}

// ersetzt: null oder { am: ISO-Datum|null }
// Seit 1.5.0 (textStand 2): Preise „auf Grundlage“ der GKV-Sätze, GKV-Vorgaben zur Behandlung gelten nicht.
// Ältere unterschriebene Kostenvoranschläge (ohne textStand) behalten ihren damaligen Wortlaut.
export function grundlageText(faktor, hbHinweis) {
  return `Die Preise berechnen sich auf Grundlage der GKV-Vergütungssätze mit dem Faktor ${faktorText(faktor)}${hbHinweis}.`;
}
export const HINWEIS_PRIVAT = "Es handelt sich um eine Privatleistung. Die GKV-Sätze dienen nur als Berechnungsgrundlage. Die Vorgaben der gesetzlichen Krankenversicherung zu Behandlungsdauer und Ablauf gelten nicht.";
export const HINWEIS_15 = "KG und Manuelle Lymphdrainage werden je 15 Minuten Behandlungszeit berechnet.";
const mit15 = (zeilen) => (zeilen || []).some((z) => z.preisId === "kg" || /^mld_/.test(z.preisId || ""));

export function kostenvoranschlagHtml({ e, patient, rezept, kalk, kv, datum, ersetzt = null, textStand = 2 }) {
  const empf = empfaengerVon(patient);
  const zeilen = kalk.zeilen.map((z) => ({ name: z.name, menge: z.menge, einzelpreis: z.einzelpreis, betrag: z.betrag }));
  if (kalk.hb) zeilen.push({ name: kalk.hb.name, menge: kalk.hb.menge, einzelpreis: kalk.hb.einzelpreis, betrag: kalk.hb.betrag });
  const v = {
    arzt: rezept.arzt, arztOrt: rezept.arztOrt, ausstellung: rezept.ausstellung, diagnose: rezept.diagnose,
    verordnet: verordnetText(kalk), termine: rezept.termine, frequenz: rezept.frequenz,
  };
  const hbHinweis = kalk.hb ? ` (${hbFaktorHinweis(kalk)})` : "";
  const unterschrift = kv && kv.bild
    ? `<img class="sig" src="${kv.bild}" alt="Unterschrift">`
    : `<div class="sig-leer"></div>`;
  return `
  <div class="blatt">
    ${briefkopf(e)}
    ${anschrift(e, empf, [["Datum", datumDe(datum)], ["Patient/in", patientName(patient)], ["geb. am", datumDe(patient.geburtsdatum)]])}
    ${ersetzt ? `<div class="storno">ERSETZT${ersetzt.am ? " am " + esc(datumDe(ersetzt.am)) : ""} – nicht mehr gültig</div>` : ""}
    <h1>Kostenvoranschlag für Physiotherapie (Privatbehandlung)</h1>
    <p>${esc(empf.briefanrede)},</p>
    <p>für die ärztlich verordnete Behandlung von ${esc(patientMitAnrede(patient))} erhalten Sie folgenden Kostenvoranschlag.
    ${textStand >= 2 ? grundlageText(kalk.faktor, hbHinweis) : `Vereinbart werden die GKV-Sätze mit dem Faktor ${faktorText(kalk.faktor)}${hbHinweis}.`}</p>
    ${verordnungBlock(v)}
    ${postenTabelle(zeilen, kalk.gesamt, "Gesamtsumme (voraussichtlich)")}
    <ul class="hinweise">
      ${textStand >= 2 ? `<li>${HINWEIS_PRIVAT}</li>${mit15(kalk.zeilen) ? `<li>${HINWEIS_15}</li>` : ""}` : ""}
      <li>Abgerechnet wird nur, was tatsächlich erbracht wurde.</li>
      <li>Die Rechnung ist unabhängig von der Erstattung durch Versicherung oder Beihilfe zu bezahlen.</li>
      <li>Umsatzsteuerfrei nach § 4 Nr. 14 Buchst. a UStG.</li>
    </ul>
    <div class="einverstaendnis">
      <strong>Einverständniserklärung</strong>
      <p>Ich habe den Kostenvoranschlag erhalten und bin mit der Behandlung als Privatleistung zu den genannten Preisen einverstanden.
      Mir ist bekannt, dass die Erstattung durch Versicherung oder Beihilfe geringer ausfallen kann und die Rechnung trotzdem in voller Höhe zu bezahlen ist.</p>
      <div class="sig-reihe">
        <div class="sig-feld"><div class="sig-wert">${kv ? esc([kv.ort, datumDe(kv.datum)].filter(Boolean).join(", ")) : ""}</div><div class="sig-linie">Ort, Datum</div></div>
        <div class="sig-feld">${unterschrift}<div class="sig-linie">Unterschrift${kv && kv.name ? " (" + esc(kv.name) + ")" : " Patient/in bzw. Rechnungsempfänger/in"}</div></div>
      </div>
    </div>
    <div class="spacer"></div>
    ${fusszeile(e)}
  </div>`;
}

// Rechnung aus dem gespeicherten Schnappschuss r.doc (unveränderlich nachdruckbar).
export function rechnungHtml(r) {
  const d = r.doc;
  const e = d.absender;
  const tage = d.tage.map(datumDe).join(", ");
  const hbHinweis = d.hatHausbesuch ? `, ${hbFaktorHinweis(d)}` : "";
  return `
  <div class="blatt">
    ${briefkopf(e)}
    ${anschrift(e, d.empfaenger, [["Rechnungsnr.", r.nummer], ["Rechnungsdatum", datumDe(r.datum)], ["Patient/in", d.patient.name], ["geb. am", datumDe(d.patient.geburtsdatum)]])}
    ${r.status === "storniert" ? `<div class="storno">STORNIERT am ${esc(datumDe(r.storniertAm))}</div>` : ""}
    <h1>Rechnung über physiotherapeutische Leistungen</h1>
    <p>${esc(d.empfaenger.briefanrede)},</p>
    <p>für die Behandlung von ${esc(d.patient.mitAnrede)} berechne ich ${(d.textStand || 1) < 3 && d.kvDatum ? `entsprechend dem am ${esc(datumDe(d.kvDatum))} unterschriebenen Kostenvoranschlag ` : ""}folgende Leistungen:</p>
    ${verordnungBlock(d.verordnung)}
    <table class="verordnung">
      <tr><td>Behandlungstage</td><td>${esc(tage)} (${d.tage.length})</td></tr>
      <tr><td>Vergütung</td><td>${d.textStand >= 2 ? `Privatleistung, berechnet auf Grundlage der GKV-Vergütungssätze mit Faktor ${faktorText(d.faktor)}${hbHinweis}${d.mit15 ? ". KG und Lymphdrainage je 15 Minuten Behandlungszeit" : ""}` : `Vereinbart: GKV-Sätze mit Faktor ${faktorText(d.faktor)}${hbHinweis}`}</td></tr>
    </table>
    ${postenTabelle(d.zeilen, d.summe, "Rechnungsbetrag")}
    <p class="klein">Die Leistungen sind nach § 4 Nr. 14 Buchst. a UStG von der Umsatzsteuer befreit.</p>
    <p>Bitte überweisen Sie den Betrag von <strong>${euro(d.summe)}</strong> innerhalb von ${esc(d.zahlungsziel)} Tagen, spätestens bis zum
    <strong>${esc(datumDe(r.faellig))}</strong>, unter Angabe der Rechnungsnummer <strong>${esc(r.nummer)}</strong> auf folgendes Konto:<br>
    ${esc(e.kontoinhaber || e.name)} · IBAN ${esc(e.iban)} · BIC ${esc(e.bic)} · ${esc(e.bank)}</p>
    <p>Vielen Dank für Ihr Vertrauen.</p>
    <p>Mit freundlichen Grüßen<br><br>${esc(e.name)}</p>
    <div class="spacer"></div>
    ${fusszeile(e)}
  </div>`;
}
