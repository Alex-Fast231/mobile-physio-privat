// Mobile Physio Privat – App (Ansichten, Ablauf, Sperre, Backup).
import * as K from "./krypto.js";
import * as S from "./speicher.js";
import { STANDARD_PREISE, ENTFERNTE_POSITIONEN, MLD_NEU, FAKTOREN, euro, faktorText, centAusText, centAlsText, preisPosition, gkvBasis, malFaktor,
  rezeptKalkulation, preisFingerabdruck, rechnungsPositionen } from "./preise.js";
import { esc, datumDe, heuteIso, plusTage, patientName, empfaengerVon, patientMitAnrede, verordnetText,
  kostenvoranschlagHtml, kvMomentaufnahme, rechnungHtml } from "./dokumente.js";
import { unterschriftFeld } from "./unterschrift.js";
import { KATEGORIEN, MONATE, naechsteBelegNr, jahresdaten, jahresCsv, jahresHtml } from "./steuer.js";
import { ZUHAUSE, STANDARD_ANLASS, kmText, km10AusText, betragFuer, orteAbgleichen, zuhauseOrt, ortVon, zielText, streckeSchluessel, gemerkt,
  haeufigkeit, vorschlagFuer, kuerzelAm, fehlendeTage, routeKurz, jahresFahrten, fahrtenCsv, fahrtenHtml } from "./fahrten.js";

const VERSION = "1.8.0";
const SPERRE_MS = 10 * 60 * 1000;
const BACKUP_TAGE = 14;
const ZWECK_TRESOR = "mpp-tresor";
const ZWECK_BACKUP = "mpp-backup";

const $app = document.getElementById("app");
let sitzung = null; // { key, salt, iter }
let daten = null;   // entschlüsselter Datenstand
let verstecktSeit = null;
let sperrTimer = null;
let titelVorher = document.title;

// ---------- Hilfen ----------
function uid() {
  return Array.from(K.zufall(9), (b) => b.toString(16).padStart(2, "0")).join("");
}

function standardDaten() {
  return {
    v: 1,
    einstellungen: {
      praxis: "Mobile Physio Privat", name: "Alexej Fallmann", zusatz: "Physiotherapeut",
      strasse: "", plzOrt: "", telefon: "", email: "", steuernummer: "", iban: "", bic: "", bank: "", kontoinhaber: "",
      zahlungsziel: 14, rnPraefix: `${new Date().getFullYear()}-`, rnNaechste: 1, rnStellen: 3,
      faktorHausbesuch: true,   // seit 1.4.0: nur noch Vorgabe für neue Rezepte
      unterschriftOrt: "Stammham", // fester Ort zur Auswahl bei der Unterschrift
      preise: STANDARD_PREISE.map((p) => ({ ...p })),
      letztesBackup: null,
      kmSatz: 30,          // Cent pro km (Fahrtkosten-Hilfe)
      belegZaehler: {},    // je Jahr letzte vergebene Belegnummer
      // Fahrten (seit 1.2.0): leere Zuhause-Adresse = Briefkopf-Adresse
      fahrtZuhauseStrasse: "", fahrtZuhausePlzOrt: "", kennzeichen: "", kuerzelZeigen: false, fahrtIgnoriert: [],
      // Netto-Rechner (seit 1.8.0): Steuersatz in Prozent, Umsatz pro Jahr für die Kostenverteilung (null = automatisch)
      nettoSteuer: 46, nettoUmsatz: null, nettoMitFix: true, nettoMitLaufend: true,
    },
    patienten: [], rezepte: [], behandlungen: [], rechnungen: [], ausgaben: [],
    orte: [], strecken: {}, fahrten: [],
    fixkosten: [], // seit 1.8.0: { id, bezeichnung, betrag (Cent), rhythmus: monat|quartal|halbjahr|jahr, aktiv, notiz }
  };
}

function datenErgaenzen(d) {
  const s = standardDaten();
  d.einstellungen = { ...s.einstellungen, ...(d.einstellungen || {}) };
  // neue Standard-Positionen ergänzen, vorhandene Preise behalten
  for (const p of STANDARD_PREISE) if (!d.einstellungen.preise.find((x) => x.id === p.id)) d.einstellungen.preise.push({ ...p });
  // Reihenfolge wie in der Standardliste (neue Positionen nicht ans Ende), entfernte zuletzt
  const rang = (x) => { const i = STANDARD_PREISE.findIndex((p) => p.id === x.id); return i < 0 ? 999 : i; };
  d.einstellungen.preise.sort((a, b) => rang(a) - rang(b));
  for (const k of ["patienten", "rezepte", "behandlungen", "rechnungen", "ausgaben", "orte", "fahrten", "fixkosten"]) if (!Array.isArray(d[k])) d[k] = [];
  if (!d.strecken || typeof d.strecken !== "object" || Array.isArray(d.strecken)) d.strecken = {};
  if (!Array.isArray(d.einstellungen.fahrtIgnoriert)) d.einstellungen.fahrtIgnoriert = [];
  // Seit 1.3.0: Art des abweichenden Empfängers (ältere Daten = anderer Rechnungsempfänger)
  for (const p of d.patienten) if (p.re && !p.re.art) p.re.art = "empfaenger";
  // Seit 1.4.0: Einrichtung als eigenes Feld, Versand per Post oder E-Mail
  for (const p of d.patienten) {
    if (p.einrichtung === undefined) p.einrichtung = "";
    if (p.re && !p.re.versand) p.re.versand = "post";
  }
  if (typeof d.einstellungen.unterschriftOrt !== "string") d.einstellungen.unterschriftOrt = "Stammham";
  // Seit 1.4.0: Kinder-ZNS, KMT und Heißluft nicht mehr auswählbar (alte Rezepte behalten sie)
  for (const pr of d.einstellungen.preise) if (ENTFERNTE_POSITIONEN.includes(pr.id)) pr.entfernt = true;
  // Seit 1.5.0: MLD in 15-Minuten-Schritten. Rezepte ohne gültige Unterschrift auf die neuen Positionen umstellen;
  // gültig unterschriebene behalten ihre alten Positionen und Preise.
  if (!d.einstellungen.mld15) {
    for (const r of d.rezepte) {
      const gueltig = r.kv && r.kv.bild && !r.kv.ungueltig && r.kv.fingerabdruck === preisFingerabdruck(r);
      if (gueltig || r.abgeschlossen) continue;
      for (const z of r.zeilen || []) if (MLD_NEU[z.preisId]) z.preisId = MLD_NEU[z.preisId];
    }
    d.einstellungen.mld15 = true;
    d._migriert = true;
  }
  // Seit 1.4.0: Faktor Hausbesuch je Rezept. Bisheriges Verhalten übernehmen, gültige Unterschriften bleiben gültig.
  for (const r of d.rezepte) {
    if (r.hbFaktor) continue;
    const fpAlt = preisFingerabdruck(r);
    r.hbFaktor = d.einstellungen.faktorHausbesuch ? r.faktor || 10 : 10;
    if (r.kv && r.kv.fingerabdruck === fpAlt) r.kv.fingerabdruck = preisFingerabdruck(r);
    d._migriert = true;
  }
  if (orteAbgleichen(d, uid)) d._migriert = true;
  if (!d.einstellungen.belegZaehler || typeof d.einstellungen.belegZaehler !== "object") d.einstellungen.belegZaehler = {};
  if (!(d.einstellungen.kmSatz >= 0)) d.einstellungen.kmSatz = 30;
  if (!(d.einstellungen.nettoSteuer >= 0 && d.einstellungen.nettoSteuer <= 100)) d.einstellungen.nettoSteuer = 46;
  // Seit 1.1.0: Momentaufnahme jedes unterschriebenen Kostenvoranschlags (kv.doc).
  // Ältere Unterschriften bekommen sie einmalig aus den aktuellen Daten.
  for (const r of d.rezepte) {
    const p = d.patienten.find((x) => x.id === r.patientId) || {};
    for (const kv of [r.kv, ...(r.kvAlt || [])]) {
      if (!kv || !kv.bild) continue;
      if (!kv.id) { kv.id = uid(); d._migriert = true; }
      if (!kv.doc) {
        kv.doc = kvMomentaufnahme({ e: d.einstellungen, patient: p, rezept: r, kalk: kv.eingefroren || rezeptKalkulation(r, d.einstellungen), datum: kv.datum });
        d._migriert = true;
      }
    }
  }
  return d;
}

async function speichern() {
  const umschlag = await K.verschluesseln(sitzung.key, sitzung.salt, sitzung.iter, daten, ZWECK_TRESOR);
  await S.schreiben("tresor", umschlag);
}

function h(html) { $app.innerHTML = html; }
function q(sel, el = document) { return el.querySelector(sel); }
function qa(sel, el = document) { return Array.from(el.querySelectorAll(sel)); }
function geh(hash) { if (location.hash === hash) render(); else location.hash = hash; }
function meldung(text, art = "ok") {
  document.querySelectorAll(".toast").forEach((x) => x.remove());
  const t = document.createElement("div");
  t.className = "toast " + art;
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

// Hinweis mit Knopf (z. B. „Fahrt für heute anlegen“), verschwindet nach 8 s
function meldungMitKnopf(text, knopf, hash) {
  document.querySelectorAll(".toast").forEach((x) => x.remove());
  const t = document.createElement("div");
  t.className = "toast mit-knopf";
  const sp = document.createElement("span");
  sp.textContent = text;
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = knopf;
  b.onclick = () => { t.remove(); location.hash = hash; };
  t.append(sp, b);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 8000);
}

const E = () => daten.einstellungen;
const patient = (id) => daten.patienten.find((p) => p.id === id);
const rezept = (id) => daten.rezepte.find((r) => r.id === id);
const behandlungenVon = (rid) => daten.behandlungen.filter((b) => b.rezeptId === rid).sort((a, b) => a.datum.localeCompare(b.datum) || a.erstellt - b.erstellt);
const rechnungNr = (n) => E().rnPraefix + String(n).padStart(E().rnStellen || 3, "0");

function kvGueltig(r) {
  return !!(r.kv && r.kv.bild && r.kv.fingerabdruck === preisFingerabdruck(r) && !r.kv.ungueltig);
}

function kalkFuer(r) {
  // Nach gültiger Unterschrift immer die eingefrorenen Preise.
  if (kvGueltig(r)) return r.kv.eingefroren;
  return rezeptKalkulation(r, E());
}

function rechnungStatus(r) {
  if (r.status === "storniert") return ["storniert", "pill-gray"];
  if (r.status === "bezahlt") return ["bezahlt", "pill-green"];
  if (r.faellig < heuteIso()) return ["überfällig", "pill-red"];
  return ["offen", "pill-orange"];
}

function layout(titel, inhalt, { zurueck = null, nav = true } = {}) {
  const route = location.hash || "#/";
  const aktiv = (p) => {
    const gruppen = { "#/": /^#\/(\?|$|patient|rezept|behandlung)/, "#/rechnungen": /^#\/(rechnung|kv)/, "#/steuer": /^#\/(steuer|ausgabe|fixkosten|netto)/, "#/fahrten": /^#\/fahrt/, "#/einstellungen": /^#\/einstellungen/ };
    return route === p || gruppen[p].test(route) || (p === "#/" && route === "#") ? "aktiv" : "";
  };
  h(`
    <header>
      ${zurueck ? `<a class="zurueck" href="${zurueck}" aria-label="Zurück">‹</a>` : `<span class="brand">Mobile Physio Privat</span>`}
      <span class="titel">${zurueck ? esc(titel) : ""}</span>
      <button class="sperren klein-btn" id="sperrenBtn" type="button" title="Sperren">🔒</button>
    </header>
    <main>${inhalt}</main>
    ${nav ? `<nav class="unten">
      <a href="#/" class="${aktiv("#/")}">👤<span>Patienten</span></a>
      <a href="#/fahrten" class="${aktiv("#/fahrten")}">🚗<span>Fahrten</span></a>
      <a href="#/rechnungen" class="${aktiv("#/rechnungen")}">€<span>Belege</span></a>
      <a href="#/steuer" class="${aktiv("#/steuer")}">∑<span>Steuer</span></a>
      <a href="#/einstellungen" class="${aktiv("#/einstellungen")}">⚙<span>Optionen</span></a>
    </nav>` : ""}
  `);
  q("#sperrenBtn").onclick = () => sperren();
  updateHinweisZeigen();
  window.scrollTo(0, 0);
}

// ---------- Start, PIN, Sperre ----------
async function start() {
  await S.dauerhaftAnfordern();
  const tresor = await S.lesen("tresor");
  if (!tresor) return zeigeEinrichtung();
  zeigeSperre();
}

function pinGueltig(pin) { return /^\d{6,12}$/.test(pin); }

function zeigeEinrichtung() {
  document.body.className = "gesperrt";
  h(`
    <div class="sperr-box">
      <div class="logo">MP</div>
      <h1>Mobile Physio Privat</h1>
      <p class="muted">Willkommen. Lege eine PIN fest (6 bis 12 Ziffern). Alle Daten bleiben verschlüsselt auf diesem Gerät.
      Ohne PIN kommt niemand an die Daten – auch du nicht. Bitte merken und regelmäßig ein Backup speichern.</p>
      <label for="pin1">Neue PIN</label>
      <input id="pin1" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12">
      <label for="pin2">PIN wiederholen</label>
      <input id="pin2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12">
      <button id="einrichtenBtn" type="button">PIN festlegen und starten</button>
      <div id="msg"></div>
      <details class="mt">
        <summary>Backup von einem anderen Gerät einspielen</summary>
        <p class="muted">Die PIN des Backups wird danach die PIN dieser App.</p>
        <input id="bkDatei" type="file" accept=".mpp,application/json,.json">
        <label for="bkPin">PIN des Backups</label>
        <input id="bkPin" type="password" inputmode="numeric" maxlength="12">
        <button id="bkBtn" type="button" class="secondary">Backup einspielen</button>
        <div id="bkMsg"></div>
      </details>
    </div>`);
  q("#einrichtenBtn").onclick = async () => {
    const p1 = q("#pin1").value, p2 = q("#pin2").value;
    if (!pinGueltig(p1)) return fehler("#msg", "Die PIN muss aus 6 bis 12 Ziffern bestehen.");
    if (p1 !== p2) return fehler("#msg", "Die beiden PINs stimmen nicht überein.");
    q("#einrichtenBtn").disabled = true;
    q("#msg").innerHTML = `<p class="muted">Schlüssel wird erzeugt …</p>`;
    const salt = K.zufall(16);
    sitzung = { key: await K.schluesselAusPin(p1, salt), salt, iter: K.ITERATIONEN };
    daten = standardDaten();
    await speichern();
    await S.schreiben("meta", { fehl: 0, sperreBis: 0 });
    entsperrt();
    location.hash = "#/einstellungen";
    meldung("PIN festgelegt. Bitte zuerst den Briefkopf ausfüllen.");
  };
  q("#bkBtn").onclick = async () => {
    try {
      const datei = q("#bkDatei").files[0];
      if (!datei) return fehler("#bkMsg", "Bitte eine Backup-Datei wählen.");
      const umschlag = backupLesen(await datei.text());
      q("#bkMsg").innerHTML = `<p class="muted">Wird geöffnet …</p>`;
      const erg = await K.oeffnenMitPin(umschlag, q("#bkPin").value);
      sitzung = { key: erg.key, salt: erg.salt, iter: erg.iter };
      daten = datenErgaenzen(erg.daten);
      await speichern();
      await S.schreiben("meta", { fehl: 0, sperreBis: 0 });
      entsperrt();
      location.hash = "#/";
      meldung("Backup eingespielt.");
    } catch (e) {
      fehler("#bkMsg", e.message === "format" ? "Das ist keine Backup-Datei dieser App." : "Backup konnte nicht geöffnet werden (PIN falsch?).");
    }
  };
}

function fehler(sel, text) {
  const el = q(sel);
  if (el) el.innerHTML = `<p class="error">${esc(text)}</p>`;
}

async function zeigeSperre() {
  document.body.className = "gesperrt";
  h(`
    <div class="sperr-box">
      <div class="logo">MP</div>
      <h1>Mobile Physio Privat</h1>
      <p class="muted">Gesperrt. Bitte PIN eingeben.</p>
      <form id="pinForm" autocomplete="off">
        <input id="pin" type="password" inputmode="numeric" maxlength="12" autocomplete="current-password" aria-label="PIN" autofocus>
        <button id="entsperrenBtn" type="submit">Entsperren</button>
      </form>
      <div id="msg"></div>
    </div>`);
  const form = q("#pinForm");
  q("#pin").focus();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const meta = (await S.lesen("meta")) || { fehl: 0, sperreBis: 0 };
    if (meta.sperreBis > Date.now()) {
      return fehler("#msg", `Zu viele Fehlversuche. Bitte ${Math.ceil((meta.sperreBis - Date.now()) / 1000)} Sekunden warten.`);
    }
    const pin = q("#pin").value;
    q("#entsperrenBtn").disabled = true;
    q("#msg").innerHTML = `<p class="muted">Wird geprüft …</p>`;
    try {
      const tresor = await S.lesen("tresor");
      const erg = await K.oeffnenMitPin(tresor, pin);
      sitzung = { key: erg.key, salt: erg.salt, iter: erg.iter };
      daten = datenErgaenzen(erg.daten);
      await S.schreiben("meta", { fehl: 0, sperreBis: 0 });
      entsperrt();
      render();
    } catch (e) {
      meta.fehl = (meta.fehl || 0) + 1;
      if (meta.fehl >= 5) meta.sperreBis = Date.now() + Math.min(300, 30 * (meta.fehl - 4)) * 1000;
      await S.schreiben("meta", meta);
      q("#entsperrenBtn").disabled = false;
      q("#pin").value = "";
      q("#pin").focus();
      fehler("#msg", meta.fehl >= 5 ? `Falsche PIN (${meta.fehl}. Fehlversuch). Nächster Versuch in ${Math.min(300, 30 * (meta.fehl - 4))} Sekunden.` : "Falsche PIN.");
    }
  };
}

function entsperrt() {
  document.body.className = "";
  if (daten && daten._migriert) {
    delete daten._migriert;
    speichern().catch(() => meldung("Speichern nach dem Update fehlgeschlagen.", "warn"));
  }
}

function sperren() {
  sitzung = null;
  daten = null;
  clearTimeout(sperrTimer);
  document.title = titelVorher;
  zeigeSperre();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    verstecktSeit = Date.now();
    clearTimeout(sperrTimer);
    if (sitzung) sperrTimer = setTimeout(() => sitzung && sperren(), SPERRE_MS);
  } else {
    clearTimeout(sperrTimer);
    if (sitzung && verstecktSeit && Date.now() - verstecktSeit >= SPERRE_MS) sperren();
    verstecktSeit = null;
  }
});

window.addEventListener("hashchange", () => { if (sitzung) render(); });
window.addEventListener("afterprint", () => { document.title = titelVorher; });

// ---------- Router ----------
function render() {
  const dw = document.getElementById("druckWurzel");
  if (dw) dw.remove();
  if (!sitzung) return zeigeSperre();
  const teile = (location.hash || "#/").slice(2).split("?")[0].split("/");
  const params = new URLSearchParams((location.hash.split("?")[1]) || "");
  const [a, b, c] = teile;
  try {
    if (!a) return viewPatienten();
    if (a === "patient" && b === "neu") return viewPatientForm(null);
    if (a === "patient" && c === "bearbeiten") return viewPatientForm(b);
    if (a === "patient") return viewPatient(b);
    if (a === "rezept" && b === "neu") return viewRezeptForm(null, params.get("p"));
    if (a === "rezept" && c === "bearbeiten") return viewRezeptForm(b);
    if (a === "rezept" && c === "unterschrift") return viewUnterschrift(b);
    if (a === "rezept" && c === "rechnung") return viewRechnungErstellen(b);
    if (a === "rezept" && c === "kv") return viewDruck("kv", b);
    if (a === "kvs") return viewKvs();
    if (a === "kv") return viewDruck("kvid", b);
    if (a === "steuer" && b === "druck") return viewDruck("steuer", params.get("jahr"));
    if (a === "steuer") return viewSteuer();
    if (a === "fixkosten" && b === "neu") return viewFixkostenForm(null);
    if (a === "fixkosten" && b) return viewFixkostenForm(b);
    if (a === "fixkosten") return viewFixkosten();
    if (a === "netto") return viewNetto(params.get("r"));
    if (a === "ausgabe" && b === "neu") return viewAusgabeForm(null);
    if (a === "ausgabe") return viewAusgabeForm(b);
    if (a === "rezept") return viewRezept(b);
    if (a === "behandlung" && b === "neu") return viewBehandlungForm(null, params.get("r"));
    if (a === "behandlung") return viewBehandlungForm(b);
    if (a === "rechnungen") return viewRechnungen();
    if (a === "rechnung" && c === "druck") return viewDruck("rechnung", b);
    if (a === "rechnung") return viewRechnung(b);
    if (a === "einstellungen") return viewEinstellungen();
    if (a === "fahrten" && b === "druck") return viewDruck("fahrten", params.get("jahr"));
    if (a === "fahrten" && b === "einstellungen") return viewFahrtenEinstellungen();
    if (a === "fahrten") return viewFahrten();
    if (a === "fahrt" && b === "neu") return viewFahrtForm(null);
    if (a === "fahrt") return viewFahrtForm(b);
  } catch (e) {
    console.error(e);
  }
  layout("", `<div class="card"><p>Seite nicht gefunden.</p><a class="btn" href="#/">Zur Startseite</a></div>`);
}

// ---------- Patienten ----------
function backupHinweis() {
  const l = E().letztesBackup;
  const tage = l ? Math.floor((Date.now() - l) / 86400000) : null;
  if (l && tage < BACKUP_TAGE) return "";
  return `<div class="hinweis warn">⚠ ${l ? `Letztes Backup vor ${tage} Tagen.` : "Noch kein Backup gespeichert."}
    <a href="#/einstellungen?backup=1">Jetzt Backup speichern</a></div>`;
}

function viewPatienten() {
  const params = new URLSearchParams((location.hash.split("?")[1]) || "");
  const archiv = params.get("archiv") === "1";
  const liste = daten.patienten.filter((p) => !!p.archiviert === archiv)
    .sort((x, y) => (x.nachname + x.vorname).localeCompare(y.nachname + y.vorname, "de"));
  const offen = daten.rechnungen.filter((r) => r.status === "offen");
  layout("Patienten", `
    ${backupHinweis()}
    ${offen.some((r) => r.faellig < heuteIso()) ? `<div class="hinweis rot">Es gibt überfällige Rechnungen. <a href="#/rechnungen">Ansehen</a></div>` : ""}
    <div class="zeile-oben">
      <h1>${archiv ? "Archiv" : "Patienten"}</h1>
      <a class="btn klein" href="#/patient/neu">+ Neu</a>
    </div>
    <input id="suche" type="search" placeholder="Suchen (Name, Ort, Versicherung)" aria-label="Suchen">
    <div id="liste"></div>
    <p class="mt"><a href="${archiv ? "#/" : "#/?archiv=1"}">${archiv ? "← Aktive Patienten" : "Archivierte Patienten anzeigen"}</a></p>
  `);
  const zeichne = () => {
    const s = q("#suche").value.trim().toLowerCase();
    const treffer = liste.filter((p) => !s || [p.vorname, p.nachname, p.einrichtung, p.plzOrt, p.strasse, p.versicherung, p.telefon, p.re && p.re.aktiv ? p.re.name : ""].join(" ").toLowerCase().includes(s));
    q("#liste").innerHTML = treffer.length ? treffer.map((p) => {
      const rz = daten.rezepte.filter((r) => r.patientId === p.id && !r.abgeschlossen);
      return `<a class="listeneintrag" href="#/patient/${p.id}">
        <strong>${esc(p.nachname)}, ${esc(p.vorname)}</strong>
        <span class="muted">${esc([p.plzOrt, p.versicherung].filter(Boolean).join(" · "))}</span>
        ${rz.length ? `<span class="pill-blue">${rz.length} Rezept${rz.length > 1 ? "e" : ""} aktiv</span>` : ""}
      </a>`;
    }).join("") : `<p class="muted">${liste.length ? "Keine Treffer." : archiv ? "Keine archivierten Patienten." : "Noch keine Patienten. Mit „+ Neu“ anlegen."}</p>`;
  };
  q("#suche").oninput = zeichne;
  zeichne();
}

function feld(id, label, wert, typ = "text", extra = "") {
  return `<label for="${id}">${label}</label><input id="${id}" type="${typ}" value="${esc(wert ?? "")}" ${extra}>`;
}

// Einrichtungen mit Adresse aus allen Patienten (neueste Angabe gewinnt)
function bekannteEinrichtungen() {
  const m = new Map();
  for (const x of daten.patienten.slice().sort((a, b) => (a.erstellt || 0) - (b.erstellt || 0))) {
    if (x.einrichtung && (x.strasse || x.plzOrt)) m.set(x.einrichtung.toLowerCase(), { einrichtung: x.einrichtung, strasse: x.strasse || "", plzOrt: x.plzOrt || "" });
  }
  return [...m.values()].sort((a, b) => a.einrichtung.localeCompare(b.einrichtung, "de"));
}

// Postanschriften anderer Patienten (z. B. Berufsbetreuer mit mehreren Betreuten)
function postVorlagen(ohneId) {
  const gesehen = new Set();
  return daten.patienten.filter((x) => x.id !== ohneId && x.re && x.re.aktiv && x.re.name).filter((x) => {
    const k = [x.re.name, x.re.strasse, x.re.plzOrt].join("|").toLowerCase();
    if (gesehen.has(k)) return false;
    gesehen.add(k); return true;
  }).map((x) => `<option value="${x.id}">${esc(x.re.name)}, ${esc(x.re.strasse)}, ${esc(x.re.plzOrt)}</option>`).join("");
}

function viewPatientForm(id) {
  const p = id ? patient(id) : { anrede: "", re: {} };
  if (!p) return geh("#/");
  const re = p.re || {};
  layout(id ? "Patient bearbeiten" : "Neuer Patient", `
    <form id="pf" class="card">
      <label for="anrede">Anrede</label>
      <select id="anrede"><option value="">–</option><option ${p.anrede === "Frau" ? "selected" : ""}>Frau</option><option ${p.anrede === "Herr" ? "selected" : ""}>Herr</option></select>
      <div class="row">
        <div>${feld("vorname", "Vorname", p.vorname)}</div>
        <div>${feld("nachname", "Nachname *", p.nachname, "text", "required")}</div>
      </div>
      ${feld("geburtsdatum", "Geburtsdatum", p.geburtsdatum, "date")}
      ${feld("einrichtung", "Einrichtung (optional)", p.einrichtung, "text", 'list="einrichtungListe" placeholder="z. B. Heim Müller – leer bei Hausbesuch zu Hause" autocomplete="off"')}
      <datalist id="einrichtungListe">${bekannteEinrichtungen().map((x) => `<option value="${esc(x.einrichtung)}"></option>`).join("")}</datalist>
      ${feld("strasse", "Straße", p.strasse, "text", 'list="strasseListe" autocomplete="off"')}
      <datalist id="strasseListe">${[...new Set(daten.patienten.map((x) => x.strasse).filter(Boolean))].map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      ${feld("plzOrt", "PLZ Ort", p.plzOrt, "text", 'list="plzOrtListe" autocomplete="off"')}
      <datalist id="plzOrtListe">${[...new Set(daten.patienten.map((x) => x.plzOrt).filter(Boolean))].map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <div id="einrHinweis" class="muted klein"></div>
      ${feld("telefon", "Telefon", p.telefon, "tel")}
      ${feld("versicherung", "Versicherung", p.versicherung, "text", 'placeholder="z. B. PKV / Beihilfe"')}
      <label for="notiz">Notiz</label><textarea id="notiz" rows="3">${esc(p.notiz || "")}</textarea>
    </form>
    <form id="pf2" class="card">
      <h2>Rechnung und Post</h2>
      <label for="reArt">Kostenvoranschlag und Rechnung gehen</label>
      <select id="reArt">
        <option value="patient" ${!re.aktiv ? "selected" : ""}>an den Patienten selbst</option>
        <option value="post" ${re.aktiv && re.art === "post" ? "selected" : ""}>auf Patient, Post an Betreuer (c/o)</option>
        <option value="empfaenger" ${re.aktiv && re.art !== "post" ? "selected" : ""}>an anderen Empfänger (zahlt selbst)</option>
      </select>
      <p id="reInfo" class="muted"></p>
      <div id="reBox" class="unterbox ${re.aktiv ? "" : "versteckt"}">
        ${postVorlagen(p.id) ? `<label for="reVorlage">Bereits hinterlegte Postanschrift übernehmen</label><select id="reVorlage"><option value="">–</option>${postVorlagen(p.id)}</select>` : ""}
        ${feld("reName", "Name", re.name, "text", 'placeholder="z. B. Frau Maria Schulz"')}
        ${feld("reZusatz", "Zusatz (optional)", re.zusatz, "text", 'placeholder="z. B. Betreuerin, Betreuungsbüro …"')}
        <label for="reVersand">Zustellung</label>
        <select id="reVersand">
          <option value="post" ${re.versand !== "email" ? "selected" : ""}>per Post</option>
          <option value="email" ${re.versand === "email" ? "selected" : ""}>per E-Mail (keine Postanschrift nötig)</option>
        </select>
        <div id="reMailBox" class="${re.versand === "email" ? "" : "versteckt"}">${feld("reEmail", "E-Mail", re.email, "email", 'placeholder="name@beispiel.de"')}</div>
        <div id="rePostBox" class="${re.versand === "email" ? "versteckt" : ""}">
        ${feld("reStrasse", "Straße", re.strasse)}
        ${feld("rePlzOrt", "PLZ Ort", re.plzOrt)}
        </div>
        ${feld("reBriefanrede", "Anrede im Brief", re.briefanrede, "text", "")}
      </div>
      <div id="reVorschau" class="adress-vorschau"></div>
      <button type="submit" form="pf">Speichern</button>
      <div id="msg"></div>
    </form>
    ${id ? `<div class="card"><button type="button" id="archivBtn" class="secondary">${p.archiviert ? "Aus dem Archiv holen" : "Patient archivieren"}</button></div>` : ""}
  `, { zurueck: id ? `#/patient/${id}` : "#/" });
  const reLesen = () => {
    const art = q("#reArt").value;
    return { aktiv: art !== "patient", art: art === "post" ? "post" : "empfaenger", name: q("#reName").value.trim(), zusatz: q("#reZusatz").value.trim(),
      strasse: q("#reStrasse").value.trim(), plzOrt: q("#rePlzOrt").value.trim(), briefanrede: q("#reBriefanrede").value.trim(),
      versand: q("#reVersand").value === "email" ? "email" : "post", email: q("#reEmail").value.trim() };
  };
  const reZeigen = () => {
    const art = q("#reArt").value;
    q("#reBox").classList.toggle("versteckt", art === "patient");
    const mail = q("#reVersand").value === "email";
    q("#reMailBox").classList.toggle("versteckt", !mail);
    q("#rePostBox").classList.toggle("versteckt", mail);
    q("#reInfo").textContent = art === "post"
      ? "Rechnung und Kostenvoranschlag lauten auf den Patienten. Zugestellt wird an die Adresse unten (z. B. Betreuer oder Angehörige)."
      : art === "empfaenger" ? "Rechnung und Kostenvoranschlag lauten auf eine andere Person, die selbst bezahlt." : "Rechnung und Post an die Adresse des Patienten.";
    const anr = q("#anrede").value, nn = q("#nachname").value.trim(), vn = q("#vorname").value.trim();
    q("#reBriefanrede").placeholder = art === "post"
      ? (anr === "Frau" ? `leer = Sehr geehrte Frau ${nn}` : anr === "Herr" ? `leer = Sehr geehrter Herr ${nn}` : `leer = Guten Tag ${vn} ${nn}`)
      : "z. B. Sehr geehrte Frau Schulz";
    const probe = { anrede: anr, vorname: vn, nachname: nn, einrichtung: q("#einrichtung").value.trim(), strasse: q("#strasse").value.trim(), plzOrt: q("#plzOrt").value.trim(), re: reLesen() };
    const empf = empfaengerVon(probe);
    q("#reVorschau").innerHTML = `<div class="muted klein">So steht die Anschrift im Brief:</div><div>${empf.zeilen.map(esc).join("<br>")}</div>
      ${empf.hinweis ? `<div class="muted klein">${esc(empf.hinweis)}</div>` : ""}
      <div class="muted klein mt-klein">${esc(empf.briefanrede)},</div>`;
  };
  qa("#pf input, #pf select, #pf2 input, #pf2 select").forEach((el) => el.addEventListener("input", reZeigen));
  q("#reArt").onchange = reZeigen;
  const vl = q("#reVorlage");
  if (vl) vl.onchange = () => {
    const quelle = daten.patienten.find((x) => x.id === vl.value);
    if (!quelle) return;
    for (const k of ["name", "zusatz", "strasse", "plzOrt", "briefanrede", "email"]) q("#re" + k[0].toUpperCase() + k.slice(1)).value = quelle.re[k] || "";
    q("#reVersand").value = quelle.re.versand === "email" ? "email" : "post";
    if (quelle.re.art === "post") q("#reBriefanrede").value = "";
    reZeigen();
  };
  q("#reVersand").onchange = reZeigen;
  // Bekannte Einrichtung: Adresse automatisch einsetzen
  q("#einrichtung").addEventListener("change", () => {
    const name = q("#einrichtung").value.trim().toLowerCase();
    const t = bekannteEinrichtungen().find((x) => x.einrichtung.toLowerCase() === name);
    if (!t) { q("#einrHinweis").textContent = ""; return; }
    q("#strasse").value = t.strasse; q("#plzOrt").value = t.plzOrt;
    q("#einrHinweis").textContent = `Adresse von „${t.einrichtung}“ übernommen.`;
    reZeigen();
  });
  reZeigen();
  q("#pf").onsubmit = async (ev) => {
    ev.preventDefault();
    const v = (k) => q("#" + k).value.trim();
    if (!v("nachname")) return fehler("#msg", "Bitte mindestens den Nachnamen eintragen.");
    const neu = {
      ...p, id: p.id || uid(), anrede: v("anrede"), vorname: v("vorname"), nachname: v("nachname"), geburtsdatum: v("geburtsdatum"),
      einrichtung: v("einrichtung"), strasse: v("strasse"), plzOrt: v("plzOrt"), telefon: v("telefon"), versicherung: v("versicherung"), notiz: q("#notiz").value.trim(),
      re: reLesen(),
    };
    if (neu.re.aktiv && neu.re.versand === "email" && (!neu.re.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(neu.re.email))) return fehler("#msg", "Bitte Name und eine gültige E-Mail-Adresse eintragen.");
    if (neu.re.aktiv && neu.re.versand !== "email" && (!neu.re.name || !neu.re.strasse || !neu.re.plzOrt)) return fehler("#msg", "Bitte Name, Straße und PLZ Ort der Postanschrift eintragen – oder „per E-Mail“ bzw. „an den Patienten selbst“ wählen.");
    if (id) Object.assign(p, neu); else daten.patienten.push({ ...neu, erstellt: Date.now() });
    orteAbgleichen(daten, uid);
    await speichern();
    geh(`#/patient/${neu.id}`);
  };
  if (id) q("#archivBtn").onclick = async () => {
    p.archiviert = !p.archiviert;
    await speichern();
    meldung(p.archiviert ? "Archiviert." : "Wieder aktiv.");
    geh(`#/patient/${p.id}`);
  };
}

function viewPatient(id) {
  const p = patient(id);
  if (!p) return geh("#/");
  const rz = daten.rezepte.filter((r) => r.patientId === id).sort((a, b) => (b.ausstellung || "").localeCompare(a.ausstellung || ""));
  const empf = empfaengerVon(p);
  layout(patientName(p), `
    <div class="card">
      <h1>${esc(patientMitAnrede(p))} ${p.archiviert ? `<span class="pill-gray">archiviert</span>` : ""}</h1>
      <p>${p.geburtsdatum ? "geb. " + esc(datumDe(p.geburtsdatum)) + "<br>" : ""}
      ${p.einrichtung ? `<strong>${esc(p.einrichtung)}</strong><br>` : ""}${esc(p.strasse || "")}${p.strasse ? "<br>" : ""}${esc(p.plzOrt || "")}
      ${p.telefon ? `<br><a href="tel:${esc(p.telefon)}">${esc(p.telefon)}</a>` : ""}
      ${p.versicherung ? `<br><span class="muted">${esc(p.versicherung)}</span>` : ""}</p>
      ${p.re && p.re.aktiv ? `<p class="muted">${p.re.art === "post" && empf.hinweis ? `Rechnung auf den Patienten, ${esc(empf.hinweis)}` : `${p.re.art === "post" ? "Rechnung auf den Patienten, Post an" : "Rechnung an"}: ${esc(empf.zeilen.slice(p.re.art === "post" ? 1 : 0).join(", "))}`}</p>` : ""}
      ${p.notiz ? `<p class="notiz">${esc(p.notiz)}</p>` : ""}
      <a class="btn secondary" href="#/patient/${id}/bearbeiten">Bearbeiten</a>
    </div>
    <div class="zeile-oben"><h2>Rezepte</h2><a class="btn klein" href="#/rezept/neu?p=${id}">+ Rezept</a></div>
    ${rz.length ? rz.map((r) => rezeptKarte(r)).join("") : `<p class="muted">Noch kein Rezept.</p>`}
  `, { zurueck: "#/" });
}

function rezeptKarte(r) {
  const anz = behandlungenVon(r.id).length;
  const kv = kvGueltig(r) ? `<span class="pill-green">KV unterschrieben</span>` : r.kv && r.kv.bild ? `<span class="pill-red">KV neu unterschreiben</span>` : `<span class="pill-gray">ohne KV</span>`;
  const kalk = kalkFuer(r);
  return `<a class="listeneintrag" href="#/rezept/${r.id}">
    <strong>Rezept vom ${esc(datumDe(r.ausstellung))}${r.abgeschlossen ? " (abgeschlossen)" : ""}</strong>
    <span class="muted">${esc(verordnetText(kalk) || "—")}</span>
    <span>${anz} von ${esc(r.termine || 0)} Behandlungen · Faktor ${faktorText(r.faktor || 10)} ${kv}</span>
  </a>`;
}

// ---------- Rezept ----------
function heilmittelOptionen(gewaehlt) {
  return E().preise.filter((p) => !p.hausbesuch && (!p.entfernt || p.id === gewaehlt)).map((p) => `<option value="${p.id}" ${p.id === gewaehlt ? "selected" : ""}>${esc(p.name)}</option>`).join("");
}

function viewRezeptForm(id, patientId) {
  const r = id ? rezept(id) : { patientId, faktor: 10, hbFaktor: 10, hausbesuch: "kein", termine: 10, ausstellung: "", zeilen: [{ lineId: uid(), preisId: "kg", einheiten: 1, anzahl: 10 }] };
  if (!r) return geh("#/");
  const p = patient(r.patientId);
  if (!p) return geh("#/");
  const arbeit = JSON.parse(JSON.stringify(r)); // Arbeitskopie
  const warSigniert = !!(r.kv && r.kv.bild && !r.kv.ungueltig);
  const altFp = warSigniert ? r.kv.fingerabdruck : null;
  layout(id ? "Rezept bearbeiten" : "Neues Rezept", `
    <p class="muted">${esc(patientMitAnrede(p))}</p>
    <form id="rf">
      <div class="card">
        <h2>Verordnung</h2>
        <div class="row">
          <div>${feld("arzt", "Verordnender Arzt *", r.arzt, "text", 'placeholder="Dr. med. …"')}</div>
          <div>${feld("arztOrt", "Ort (optional)", r.arztOrt)}</div>
        </div>
        <div class="row">
          <div>${feld("ausstellung", "Ausstellungsdatum *", r.ausstellung, "date")}</div>
          <div>${feld("termine", "Anzahl Termine *", r.termine, "number", 'min="1" max="99" inputmode="numeric"')}</div>
        </div>
        ${feld("diagnose", "Diagnose (optional)", r.diagnose)}
        ${feld("frequenz", "Frequenz (optional)", r.frequenz, "text", 'placeholder="z. B. 1–2x wöchentlich"')}
      </div>
      <div class="card">
        <h2>Heilmittel und Preis</h2>
        <div class="row">
          <div><label for="faktor">Faktor</label><select id="faktor">${FAKTOREN.map((f) => `<option value="${f}" ${f === (r.faktor || 10) ? "selected" : ""}>${faktorText(f)}</option>`).join("")}</select></div>
          <div><label for="hausbesuch">Hausbesuch</label><select id="hausbesuch">
            <option value="kein" ${r.hausbesuch === "kein" ? "selected" : ""}>kein Hausbesuch</option>
            <option value="hb" ${r.hausbesuch === "hb" ? "selected" : ""}>Hausbesuch (Einsatzpauschale)</option>
            <option value="hbse" ${r.hausbesuch === "hbse" ? "selected" : ""}>Hausbesuch in sozialer Einrichtung</option>
          </select></div>
        </div>
        <div id="hbFaktorBox" class="row ${r.hausbesuch === "kein" ? "versteckt" : ""}">
          <div><label for="hbFaktor">Faktor Hausbesuch</label><select id="hbFaktor">${FAKTOREN.map((f) => `<option value="${f}" ${f === (r.hbFaktor || 10) ? "selected" : ""}>${faktorText(f)}</option>`).join("")}</select></div>
          <div class="muted klein hb-tipp">Unabhängig vom Faktor der Heilmittel, z. B. KG 1,5 und Hausbesuch 1,0.</div>
        </div>
        <div id="zeilen"></div>
        <button type="button" id="zeileNeu" class="secondary">+ Heilmittel</button>
        <div id="kalk" class="kalk"></div>
      </div>
      <div id="kvWarn"></div>
      <button type="submit">Rezept speichern</button>
      <div id="msg"></div>
    </form>
    ${id ? `<div class="card"><button type="button" id="abschlBtn" class="secondary">${r.abgeschlossen ? "Rezept wieder öffnen" : "Rezept abschließen"}</button>
      ${behandlungenVon(id).length === 0 && !daten.rechnungen.some((x) => x.rezeptId === id) ? `<button type="button" id="rzLoeschen" class="danger">Rezept löschen</button>` : ""}</div>` : ""}
  `, { zurueck: id ? `#/rezept/${id}` : `#/patient/${p.id}` });

  const lesen = () => {
    arbeit.faktor = Number(q("#faktor").value);
    arbeit.hausbesuch = q("#hausbesuch").value;
    arbeit.hbFaktor = Number(q("#hbFaktor").value);
    arbeit.termine = Number(q("#termine").value) || 0;
    qa(".hm-zeile").forEach((el, i) => {
      arbeit.zeilen[i].preisId = q(".hm-sel", el).value;
      arbeit.zeilen[i].einheiten = Number(q(".hm-einh", el).value) || 0;
      arbeit.zeilen[i].anzahl = Number(q(".hm-anz", el).value) || 0;
    });
  };
  const zeichneZeilen = () => {
    q("#zeilen").innerHTML = arbeit.zeilen.map((z, i) => `
      <div class="hm-zeile">
        <div class="hm-kopf">
          <select class="hm-sel" aria-label="Heilmittel">${heilmittelOptionen(z.preisId)}</select>
          <button type="button" class="hm-weg klein-btn" data-i="${i}" aria-label="Zeile entfernen">✕</button>
        </div>
        <div class="row">
          <div><label>Einheiten pro Termin</label><input class="hm-einh" type="number" min="1" max="9" inputmode="numeric" value="${esc(z.einheiten)}"></div>
          <div><label>Anzahl (Termine)</label><input class="hm-anz" type="number" min="0" max="99" inputmode="numeric" value="${esc(z.anzahl)}"></div>
        </div>
        <div class="hm-preis muted"></div>
      </div>`).join("");
    qa(".hm-weg").forEach((b) => b.onclick = () => { lesen(); arbeit.zeilen.splice(Number(b.dataset.i), 1); zeichneZeilen(); aktualisiere(); });
    qa("#zeilen input, #zeilen select").forEach((el) => el.addEventListener("input", aktualisiere));
  };
  const aktualisiere = () => {
    lesen();
    const kalk = rezeptKalkulation(arbeit, E());
    qa(".hm-zeile").forEach((el, i) => {
      const z = arbeit.zeilen[i];
      const pp = preisPosition(E().preise, z.preisId);
      const basis = gkvBasis(E().preise, z.preisId);
      const ep = malFaktor(basis, arbeit.faktor);
      q(".hm-preis", el).innerHTML = `${pp.wieKg ? `KG-Satz${(pp.kgMal || 1) > 1 ? ` × ${pp.kgMal}` : ""} = ${euro(basis)}` : `GKV ${euro(basis)}`} × ${faktorText(arbeit.faktor)} = <strong>${euro(ep)}</strong> je Einheit · Menge ${z.einheiten * z.anzahl} = ${euro(ep * z.einheiten * z.anzahl)}`;
    });
    q("#kalk").innerHTML = `
      ${kalk.hb ? `<div>Hausbesuch: GKV ${euro(preisPosition(E().preise, kalk.hb.preisId).gkv)}${" × " + faktorText(arbeit.hbFaktor)} = ${euro(kalk.hb.einzelpreis)} × ${kalk.hb.menge}</div>` : ""}
      <div class="kalk-zahl"><span>Preis pro Termin</span><strong>${euro(kalk.proTermin)}</strong></div>
      <div class="kalk-zahl gross"><span>Gesamtsumme</span><strong>${euro(kalk.gesamt)}</strong></div>`;
    const geaendert = warSigniert && preisFingerabdruck(arbeit) !== altFp;
    q("#kvWarn").innerHTML = geaendert ? `<div class="hinweis rot">⚠ Preisrelevante Angaben geändert. Der unterschriebene Kostenvoranschlag wird beim Speichern ungültig und muss neu unterschrieben werden.</div>` : "";
  };
  let alteTermine = arbeit.termine;
  q("#termine").addEventListener("input", () => {
    const neu = Number(q("#termine").value) || 0;
    // Anzahl der Zeilen folgt der Terminzahl, wenn sie vorher gleich war.
    qa(".hm-anz").forEach((el) => { if (Number(el.value) === alteTermine) el.value = neu; });
    alteTermine = neu;
    aktualisiere();
  });
  // Faktor Hausbesuch folgt dem Faktor, solange er gleich war, die Vorgabe „Faktor auch auf Hausbesuch“ an ist
  // und er nicht von Hand gewählt wurde.
  let hbVonHand = false, alterFaktor = Number(q("#faktor").value);
  q("#hbFaktor").onchange = () => { hbVonHand = true; aktualisiere(); };
  q("#faktor").onchange = () => {
    const neuF = Number(q("#faktor").value);
    if (!hbVonHand && E().faktorHausbesuch && Number(q("#hbFaktor").value) === alterFaktor) q("#hbFaktor").value = String(neuF);
    alterFaktor = neuF;
    aktualisiere();
  };
  q("#hausbesuch").onchange = () => { q("#hbFaktorBox").classList.toggle("versteckt", q("#hausbesuch").value === "kein"); aktualisiere(); };
  q("#zeileNeu").onclick = () => { lesen(); arbeit.zeilen.push({ lineId: uid(), preisId: "kg", einheiten: 1, anzahl: arbeit.termine }); zeichneZeilen(); aktualisiere(); };
  zeichneZeilen();
  aktualisiere();

  q("#rf").onsubmit = async (ev) => {
    ev.preventDefault();
    lesen();
    const v = (k) => q("#" + k).value.trim();
    if (!v("arzt") || !v("ausstellung") || !arbeit.termine) return fehler("#msg", "Bitte Arzt, Ausstellungsdatum und Anzahl Termine eintragen.");
    if (!arbeit.zeilen.length) return fehler("#msg", "Bitte mindestens ein Heilmittel eintragen.");
    if (arbeit.zeilen.some((z) => z.einheiten < 1 || z.anzahl < 1)) return fehler("#msg", "Einheiten und Anzahl müssen mindestens 1 sein.");
    const geaendert = warSigniert && preisFingerabdruck(arbeit) !== altFp;
    if (geaendert && !confirm("Der Kostenvoranschlag wurde bereits unterschrieben. Nach dieser Änderung muss er neu unterschrieben werden. Trotzdem speichern?")) return;
    Object.assign(arbeit, { arzt: v("arzt"), arztOrt: v("arztOrt"), ausstellung: v("ausstellung"), diagnose: v("diagnose"), frequenz: v("frequenz") });
    if (geaendert) {
      arbeit.kvAlt = [...(r.kvAlt || []), { ...r.kv, ersetztAm: heuteIso() }];
      arbeit.kv = { ...r.kv, ungueltig: true };
    }
    if (id) Object.assign(r, arbeit);
    else { arbeit.id = uid(); arbeit.erstellt = Date.now(); daten.rezepte.push(arbeit); }
    await speichern();
    if (geaendert) meldung("Gespeichert. Kostenvoranschlag bitte neu unterschreiben lassen.", "warn");
    geh(`#/rezept/${arbeit.id || id}`);
  };
  if (id) {
    q("#abschlBtn").onclick = async () => { r.abgeschlossen = !r.abgeschlossen; await speichern(); geh(`#/rezept/${id}`); };
    const lb = q("#rzLoeschen");
    if (lb) lb.onclick = async () => {
      if (!confirm("Rezept wirklich löschen?")) return;
      daten.rezepte = daten.rezepte.filter((x) => x.id !== id);
      await speichern();
      geh(`#/patient/${p.id}`);
    };
  }
}

function viewRezept(id) {
  const r = rezept(id);
  if (!r) return geh("#/");
  const p = patient(r.patientId);
  const kalk = kalkFuer(r);
  const bh = behandlungenVon(id);
  const offen = bh.filter((b) => !b.rechnungId);
  const rn = daten.rechnungen.filter((x) => x.rezeptId === id).sort((a, b) => b.nummer.localeCompare(a.nummer));
  const gueltig = kvGueltig(r);
  let kvStatus;
  if (gueltig) kvStatus = `<p><span class="pill-green">unterschrieben</span> am ${esc(datumDe(r.kv.datum))} von ${esc(r.kv.name)}. Preise sind eingefroren.</p>`;
  else if (r.kv && r.kv.bild) kvStatus = `<div class="hinweis rot">⚠ Das Rezept wurde nach der Unterschrift geändert. Der Kostenvoranschlag muss neu unterschrieben werden.</div>`;
  else kvStatus = `<p><span class="pill-gray">kein Kostenvoranschlag</span></p><p class="muted klein">Freiwillig. Abrechnen geht auch ohne, dann mit den aktuellen Preisen des Rezepts.</p>`;
  const mehr = bh.length > (r.termine || 0);
  layout("Rezept", `
    <p class="muted"><a href="#/patient/${p.id}">${esc(patientMitAnrede(p))}</a>${p.geburtsdatum ? ", geb. " + esc(datumDe(p.geburtsdatum)) : ""}</p>
    <div class="card">
      <h1>Rezept vom ${esc(datumDe(r.ausstellung))} ${r.abgeschlossen ? `<span class="pill-gray">abgeschlossen</span>` : ""}</h1>
      <p>${esc(r.arzt)}${r.arztOrt ? ", " + esc(r.arztOrt) : ""}<br>
      ${r.diagnose ? `Diagnose: ${esc(r.diagnose)}<br>` : ""}
      ${esc(r.termine)} Termine${r.frequenz ? ", " + esc(r.frequenz) : ""} · Faktor ${faktorText(kalk.faktor)}${kalk.hb && kalk.hbFaktor && kalk.hbFaktor !== kalk.faktor ? ` · Hausbesuch Faktor ${faktorText(kalk.hbFaktor)}` : ""}</p>
      <table class="mini">
        ${kalk.zeilen.map((z) => `<tr><td>${esc(z.name)}${z.einheiten > 1 ? ` <span class="muted">(${z.einheiten} Einh.)</span>` : ""}</td><td class="r">${z.menge} × ${euro(z.einzelpreis)}</td></tr>`).join("")}
        ${kalk.hb ? `<tr><td>${esc(kalk.hb.name)}</td><td class="r">${kalk.hb.menge} × ${euro(kalk.hb.einzelpreis)}</td></tr>` : ""}
        <tr class="summe"><td>Pro Termin ${euro(kalk.proTermin)}</td><td class="r">Gesamt ${euro(kalk.gesamt)}</td></tr>
      </table>
      <div class="row">
        <a class="btn secondary" href="#/rezept/${id}/bearbeiten">Rezept bearbeiten</a>
        <a class="btn secondary" href="#/netto?r=${id}">Netto</a>
      </div>
    </div>
    <div class="card">
      <h2>Kostenvoranschlag</h2>
      ${kvStatus}
      <div class="row">
        <a class="btn secondary" href="#/rezept/${id}/kv">Ansehen / PDF</a>
        <a class="btn" href="#/rezept/${id}/unterschrift">${r.kv && r.kv.bild ? "Neu unterschreiben" : "Unterschreiben lassen"}</a>
      </div>
    </div>
    <div class="card">
      <div class="zeile-oben"><h2>Behandlungen</h2><span class="${mehr ? "pill-red" : "pill-blue"}">${bh.length} von ${esc(r.termine)}</span></div>
      ${mehr ? `<div class="hinweis rot">Es sind mehr Behandlungen dokumentiert als verordnet.</div>` : ""}
      ${bh.length ? bh.slice().reverse().map((b) => behandlungEintrag(b, r)).join("") : `<p class="muted">Noch keine Behandlung dokumentiert.</p>`}
      <a class="btn" href="#/behandlung/neu?r=${id}">+ Behandlung dokumentieren</a>
    </div>
    <div class="card">
      <h2>Rechnungen</h2>
      ${rn.length ? rn.map((x) => rechnungEintrag(x)).join("") : `<p class="muted">Noch keine Rechnung.</p>`}
      <a class="btn" href="#/rezept/${id}/rechnung">Rechnung erstellen</a>
      <p class="muted">${offen.length} Behandlung${offen.length === 1 ? "" : "en"} noch nicht abgerechnet.</p>
    </div>
  `, { zurueck: `#/patient/${p.id}` });
}

function erbrachtText(b, r, kalk) {
  const namen = (b.erbracht || []).map((lid) => {
    const z = (r.zeilen || []).find((x) => x.lineId === lid);
    if (!z) return null;
    const pp = preisPosition(E().preise, z.preisId);
    const kurz = pp ? pp.name.replace(/\s*\(.*\)$/, "") : "?";
    return z.einheiten > 1 ? `${z.einheiten}× ${kurz}` : kurz;
  }).filter(Boolean);
  if (b.hausbesuch && r.hausbesuch !== "kein") namen.push("Hausbesuch");
  return namen.join(", ");
}

function behandlungEintrag(b, r) {
  return `<a class="listeneintrag" href="#/behandlung/${b.id}">
    <strong>${esc(datumDe(b.datum))} ${b.rechnungId ? `<span class="pill-green">abgerechnet</span>` : ""}</strong>
    <span class="muted">${esc(erbrachtText(b, r))}</span>
    ${b.text ? `<span class="doku-kurz">${esc(b.text.length > 140 ? b.text.slice(0, 140) + " …" : b.text)}</span>` : `<span class="muted">ohne Doku</span>`}
  </a>`;
}

// ---------- Behandlung ----------
function viewBehandlungForm(id, rezeptId) {
  const vorhanden = id ? daten.behandlungen.find((b) => b.id === id) : null;
  if (id && !vorhanden) return geh("#/");
  const r = rezept(vorhanden ? vorhanden.rezeptId : rezeptId);
  if (!r) return geh("#/");
  const p = patient(r.patientId);
  const alle = behandlungenVon(r.id);
  const letzte = alle.filter((b) => b.id !== id).slice(-1)[0] || null;
  // Letzter Doku-Text des Patienten (über alle Rezepte), wie in der FaSt-App
  const letzterText = daten.behandlungen
    .filter((b) => b.id !== id && b.text && daten.rezepte.find((x) => x.id === b.rezeptId && x.patientId === p.id))
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.erstellt - b.erstellt).slice(-1)[0] || null;
  const b = vorhanden || {
    datum: heuteIso(),
    erbracht: letzte ? letzte.erbracht.filter((l) => r.zeilen.some((z) => z.lineId === l)) : r.zeilen.map((z) => z.lineId),
    hausbesuch: letzte ? letzte.hausbesuch : r.hausbesuch !== "kein",
    text: "",
  };
  const gesperrt = !!(vorhanden && vorhanden.rechnungId);
  const nr = vorhanden ? alle.findIndex((x) => x.id === id) + 1 : alle.length + 1;
  layout(id ? "Behandlung" : "Neue Behandlung", `
    <p class="muted">${esc(patientMitAnrede(p))} · Rezept vom ${esc(datumDe(r.ausstellung))}</p>
    <form id="bf" class="card">
      <h2>Behandlung ${nr} von ${esc(r.termine)}</h2>
      ${nr > r.termine ? `<div class="hinweis rot">Mehr Behandlungen als verordnet (${esc(r.termine)}).</div>` : ""}
      ${gesperrt ? `<div class="hinweis">Bereits abgerechnet. Datum und Leistungen sind gesperrt, der Text lässt sich ändern.</div>` : ""}
      ${feld("datum", "Datum", b.datum, "date", gesperrt ? "disabled" : "")}
      <label>Erbrachte Leistungen</label>
      <div class="chips">
        ${r.zeilen.map((z) => {
          const pp = preisPosition(E().preise, z.preisId);
          return `<label class="chip"><input type="checkbox" class="erbr" value="${z.lineId}" ${b.erbracht.includes(z.lineId) ? "checked" : ""} ${gesperrt ? "disabled" : ""}>
            ${esc(pp ? pp.name : "?")}${z.einheiten > 1 ? ` (${z.einheiten} Einh.)` : ""}</label>`;
        }).join("")}
        ${r.hausbesuch !== "kein" ? `<label class="chip"><input type="checkbox" id="hbCheck" ${b.hausbesuch ? "checked" : ""} ${gesperrt ? "disabled" : ""}> Hausbesuch</label>` : ""}
      </div>
      ${letzterText ? `<div class="letztes-mal">
        <div><strong>📋 Vom letzten Mal (${esc(datumDe(letzterText.datum))})</strong></div>
        <div class="muted vorschau-text">${esc(letzterText.text)}</div>
        <button type="button" id="letztesBtn" class="secondary">Vom letzten Mal übernehmen</button>
      </div>` : ""}
      <label for="text">Dokumentation</label>
      <textarea id="text" rows="6" placeholder="Befund, Behandlung, Reaktion, Hausaufgaben …">${esc(b.text || "")}</textarea>
      <button type="submit">Speichern</button>
      <div id="msg"></div>
    </form>
    ${vorhanden && !gesperrt ? `<div class="card"><button type="button" id="bLoeschen" class="danger">Behandlung löschen</button></div>` : ""}
  `, { zurueck: `#/rezept/${r.id}` });
  if (letzterText) q("#letztesBtn").onclick = () => {
    const t = q("#text");
    t.value = letzterText.text;
    t.focus();
  };
  q("#bf").onsubmit = async (ev) => {
    ev.preventDefault();
    const datum = q("#datum").value;
    if (!datum) return fehler("#msg", "Bitte ein Datum eintragen.");
    const neu = {
      datum: gesperrt ? b.datum : datum,
      erbracht: gesperrt ? b.erbracht : qa(".erbr").filter((c) => c.checked).map((c) => c.value),
      hausbesuch: gesperrt ? b.hausbesuch : !!(q("#hbCheck") && q("#hbCheck").checked),
      text: q("#text").value.trim(),
    };
    if (!neu.erbracht.length && !neu.hausbesuch) return fehler("#msg", "Bitte mindestens eine Leistung anhaken.");
    if (vorhanden) Object.assign(vorhanden, neu);
    else daten.behandlungen.push({ ...neu, id: uid(), rezeptId: r.id, rechnungId: null, erstellt: Date.now() });
    await speichern();
    if (!daten.fahrten.some((f) => f.datum === neu.datum) && !(E().fahrtIgnoriert || []).includes(neu.datum)) {
      meldungMitKnopf("Behandlung gespeichert.", neu.datum === heuteIso() ? "Fahrt für heute anlegen" : `Fahrt für ${datumDe(neu.datum)} anlegen`,
        `#/fahrt/neu?datum=${neu.datum}&vorschlag=1`);
    } else meldung("Behandlung gespeichert.");
    geh(`#/rezept/${r.id}`);
  };
  const lb = q("#bLoeschen");
  if (lb) lb.onclick = async () => {
    if (!confirm("Behandlung wirklich löschen?")) return;
    daten.behandlungen = daten.behandlungen.filter((x) => x.id !== id);
    await speichern();
    geh(`#/rezept/${r.id}`);
  };
}

// ---------- Unterschrift ----------
function viewUnterschrift(id) {
  const r = rezept(id);
  if (!r) return geh("#/");
  const p = patient(r.patientId);
  const empf = empfaengerVon(p);
  const kalk = rezeptKalkulation(r, E());
  const patientOrt = (p.plzOrt || "").replace(/^\d{4,5}\s*/, "").trim();
  const festOrt = (E().unterschriftOrt || "").trim();
  const ortOptionen = [...new Set([patientOrt, festOrt].filter(Boolean))];
  layout("Unterschrift", `
    <div class="card">
      <h1>Kostenvoranschlag unterschreiben</h1>
      <p>${esc(patientMitAnrede(p))}, Rezept vom ${esc(datumDe(r.ausstellung))}</p>
      <table class="mini">
        ${kalk.zeilen.map((z) => `<tr><td>${esc(z.name)}</td><td class="r">${z.menge} × ${euro(z.einzelpreis)}</td></tr>`).join("")}
        ${kalk.hb ? `<tr><td>${esc(kalk.hb.name)}</td><td class="r">${kalk.hb.menge} × ${euro(kalk.hb.einzelpreis)}</td></tr>` : ""}
        <tr class="summe"><td>Gesamtsumme</td><td class="r">${euro(kalk.gesamt)}</td></tr>
      </table>
      <p class="muted">Abgerechnet wird nur, was tatsächlich erbracht wurde. Die Rechnung ist unabhängig von der Erstattung durch Versicherung oder Beihilfe zu bezahlen.</p>
      <p><strong>Ich bin mit der Behandlung als Privatleistung zu den genannten Preisen einverstanden.</strong></p>
      ${feld("sigName", "Name", r.kv && !r.kv.ungueltig ? r.kv.name : empf.name)}
      <div class="row">
        <div><label for="sigOrtWahl">Ort</label><select id="sigOrtWahl">
          ${ortOptionen.map((o, i) => `<option value="${esc(o)}" ${i === 0 ? "selected" : ""}>${esc(o)}${o === patientOrt ? " (Patient)" : ""}</option>`).join("")}
          <option value="">anderer Ort …</option></select>
          <input id="sigOrt" class="${ortOptionen.length ? "versteckt" : ""} mt-klein" placeholder="Ort eintragen" aria-label="anderer Ort"></div>
        <div>${feld("sigDatum", "Datum", heuteIso(), "date")}</div>
      </div>
      <label>Unterschrift (mit dem Finger)</label>
      <div id="sigFeld"></div>
      <div class="row">
        <button type="button" id="sigLeeren" class="secondary">Löschen</button>
        <button type="button" id="sigOk">Unterschrift speichern</button>
      </div>
      <div id="msg"></div>
    </div>
  `, { zurueck: `#/rezept/${id}`, nav: false });
  q("#sigOrtWahl").onchange = () => { const anders = q("#sigOrtWahl").value === ""; q("#sigOrt").classList.toggle("versteckt", !anders); if (anders) q("#sigOrt").focus(); };
  const sig = unterschriftFeld(q("#sigFeld"));
  q("#sigLeeren").onclick = () => sig.leeren();
  q("#sigOk").onclick = async () => {
    if (!sig.hatInhalt()) return fehler("#msg", "Bitte unterschreiben.");
    const name = q("#sigName").value.trim();
    if (!name) return fehler("#msg", "Bitte den Namen eintragen.");
    const ort = q("#sigOrtWahl").value || q("#sigOrt").value.trim();
    if (!ort) return fehler("#msg", "Bitte den Ort wählen oder eintragen.");
    if (r.kv && r.kv.bild && !r.kv.ungueltig) r.kvAlt = [...(r.kvAlt || []), { ...r.kv, ersetztAm: heuteIso() }];
    const datum = q("#sigDatum").value || heuteIso();
    const eingefroren = rezeptKalkulation(r, E());
    r.kv = {
      id: uid(), name, ort, datum,
      bild: sig.bild(), unterschriebenAm: Date.now(),
      fingerabdruck: preisFingerabdruck(r),
      eingefroren,
      // alles, was auf dem Blatt steht, eingefroren (wie rn.doc bei der Rechnung)
      doc: kvMomentaufnahme({ e: E(), patient: p, rezept: r, kalk: eingefroren, datum, textStand: 2 }),
    };
    await speichern();
    meldung("Unterschrift gespeichert. Preise eingefroren.");
    geh(`#/rezept/${id}`);
  };
}

// ---------- Rechnung erstellen ----------
function viewRechnungErstellen(id) {
  const r = rezept(id);
  if (!r) return geh("#/");
  const p = patient(r.patientId);
  // Seit 1.6.0: Abrechnung auch ohne Kostenvoranschlag. Dann gelten die aktuellen Preise des Rezepts.
  const mitKv = kvGueltig(r);
  const kalk = mitKv ? r.kv.eingefroren : rezeptKalkulation(r, E());
  const preisHerkunft = mitKv ? `Preise laut Kostenvoranschlag vom ${esc(datumDe(r.kv.datum))}`
    : r.kv && r.kv.bild ? "Kostenvoranschlag nach Rezeptänderung ungültig, berechnet werden die aktuellen Preise des Rezepts"
    : "ohne Kostenvoranschlag, berechnet werden die aktuellen Preise des Rezepts";
  const zeilen = behandlungenVon(id).filter((b) => !b.rechnungId).map((b) => ({ ...b, haken: true, neu: false }));
  const standardErbracht = () => {
    const letzte = behandlungenVon(id).slice(-1)[0];
    return letzte ? letzte.erbracht.slice() : r.zeilen.map((z) => z.lineId);
  };
  layout("Rechnung erstellen", `
    <p class="muted">${esc(patientMitAnrede(p))} · Rezept vom ${esc(datumDe(r.ausstellung))}</p>
    <div class="card">
      <h1>Rechnung erstellen</h1>
      <p class="muted">Bitte mit dem Papierrezept abgleichen: Termine anhaken, Datum prüfen, fehlende Termine ergänzen.</p>
      <div id="tage"></div>
      <button type="button" id="tagNeu" class="secondary">+ Termin ohne Doku ergänzen</button>
    </div>
    <div class="card">
      ${feld("rDatum", "Rechnungsdatum", heuteIso(), "date")}
      <p class="muted">Rechnungsnummer: <strong>${esc(rechnungNr(E().rnNaechste))}</strong> · Zahlungsziel ${esc(E().zahlungsziel)} Tage · Faktor ${faktorText(kalk.faktor)} (${preisHerkunft})</p>
      <div id="rVorschau"></div>
      <button type="button" id="rErstellen">Rechnung erstellen</button>
      <div id="msg"></div>
    </div>
  `, { zurueck: `#/rezept/${id}` });

  const lesen = () => {
    qa(".tag-zeile").forEach((el, i) => {
      const z = zeilen[i];
      z.haken = q(".tag-haken", el).checked;
      z.datum = q(".tag-datum", el).value;
      if (z.neu) {
        z.erbracht = qa(".tag-erbr", el).filter((c) => c.checked).map((c) => c.value);
        const hb = q(".tag-hb", el);
        z.hausbesuch = hb ? hb.checked : false;
      }
    });
  };
  const zeichne = () => {
    q("#tage").innerHTML = zeilen.length ? zeilen.map((z) => `
      <div class="tag-zeile ${z.neu ? "neu" : ""}">
        <div class="tag-kopf">
          <input type="checkbox" class="tag-haken" ${z.haken ? "checked" : ""} aria-label="abrechnen">
          <input type="date" class="tag-datum" value="${esc(z.datum)}">
          ${z.neu ? `<span class="pill-orange">ohne Doku</span>` : ""}
        </div>
        ${z.neu ? `<div class="chips klein">${r.zeilen.map((rz) => {
            const pp = preisPosition(E().preise, rz.preisId);
            return `<label class="chip"><input type="checkbox" class="tag-erbr" value="${rz.lineId}" ${z.erbracht.includes(rz.lineId) ? "checked" : ""}>${esc(pp ? pp.name.replace(/\s*\(.*\)$/, "") : "?")}${rz.einheiten > 1 ? ` (${rz.einheiten})` : ""}</label>`;
          }).join("")}${r.hausbesuch !== "kein" ? `<label class="chip"><input type="checkbox" class="tag-hb" ${z.hausbesuch ? "checked" : ""}>Hausbesuch</label>` : ""}</div>`
          : `<div class="muted">${esc(erbrachtText(z, r))}</div>`}
      </div>`).join("") : `<p class="muted">Keine offenen Behandlungen. Fehlende Termine unten ergänzen.</p>`;
    qa("#tage input").forEach((el) => el.addEventListener("change", vorschau));
    vorschau();
  };
  const vorschau = () => {
    lesen();
    const gew = zeilen.filter((z) => z.haken);
    const pos = rechnungsPositionen(kalk, gew);
    q("#rVorschau").innerHTML = `
      <table class="mini">
        ${pos.zeilen.map((z) => `<tr><td>${esc(z.name)}</td><td class="r">${z.menge} × ${euro(z.einzelpreis)}</td><td class="r">${euro(z.betrag)}</td></tr>`).join("")}
        <tr class="summe"><td>${gew.length} Behandlungstag${gew.length === 1 ? "" : "e"}</td><td></td><td class="r">${euro(pos.summe)}</td></tr>
      </table>`;
  };
  q("#tagNeu").onclick = () => {
    lesen();
    zeilen.push({ id: null, neu: true, haken: true, datum: heuteIso(), erbracht: standardErbracht(), hausbesuch: r.hausbesuch !== "kein", text: "" });
    zeichne();
  };
  zeichne();

  q("#rErstellen").onclick = async () => {
    lesen();
    const gew = zeilen.filter((z) => z.haken);
    const rDatum = q("#rDatum").value;
    if (!rDatum) return fehler("#msg", "Bitte ein Rechnungsdatum wählen.");
    if (!gew.length) return fehler("#msg", "Bitte mindestens einen Behandlungstag anhaken.");
    if (gew.some((z) => !z.datum)) return fehler("#msg", "Bei jedem angehakten Termin muss ein Datum stehen.");
    if (gew.some((z) => !z.erbracht.length && !z.hausbesuch)) return fehler("#msg", "Ein ergänzter Termin hat keine Leistung angehakt.");
    const pos = rechnungsPositionen(kalk, gew);
    if (!confirm(`Rechnung ${rechnungNr(E().rnNaechste)} über ${euro(pos.summe)} erstellen?`)) return;
    // Datumsänderungen übernehmen, ergänzte Termine anlegen
    for (const z of zeilen) {
      if (!z.neu) {
        const b = daten.behandlungen.find((x) => x.id === z.id);
        if (b && z.datum) b.datum = z.datum;
      }
    }
    const rnId = uid();
    const ids = [];
    for (const z of gew) {
      if (z.neu) {
        const b = { id: uid(), rezeptId: id, datum: z.datum, erbracht: z.erbracht, hausbesuch: z.hausbesuch, text: "", rechnungId: rnId, erstellt: Date.now(), nachgetragen: true };
        daten.behandlungen.push(b);
        ids.push(b.id);
      } else {
        daten.behandlungen.find((x) => x.id === z.id).rechnungId = rnId;
        ids.push(z.id);
      }
    }
    const e = E();
    const tage = gew.map((z) => z.datum).sort();
    const nummer = rechnungNr(e.rnNaechste);
    const rn = {
      id: rnId, nummer, datum: rDatum, faellig: plusTage(rDatum, e.zahlungsziel), status: "offen",
      patientId: p.id, rezeptId: id, behandlungIds: ids, betrag: pos.summe, erstellt: Date.now(),
      doc: {
        absender: { praxis: e.praxis, name: e.name, zusatz: e.zusatz, strasse: e.strasse, plzOrt: e.plzOrt, telefon: e.telefon, email: e.email,
          steuernummer: e.steuernummer, iban: e.iban, bic: e.bic, bank: e.bank, kontoinhaber: e.kontoinhaber },
        empfaenger: empfaengerVon(p),
        patient: { name: patientName(p), mitAnrede: patientMitAnrede(p), geburtsdatum: p.geburtsdatum },
        verordnung: { arzt: r.arzt, arztOrt: r.arztOrt, ausstellung: r.ausstellung, diagnose: r.diagnose, verordnet: verordnetText(kalk), termine: r.termine, frequenz: r.frequenz },
        kvDatum: mitKv ? r.kv.datum : null, faktor: kalk.faktor, hbFaktor: kalk.hbFaktor, faktorHausbesuch: kalk.faktorHausbesuch, hatHausbesuch: !!kalk.hb && pos.zeilen.some((z) => z.hb || (z.pos && z.pos === kalk.hb.pos)), textStand: 3,
        mit15: kalk.zeilen.some((z) => (z.preisId === "kg" || /^mld_/.test(z.preisId || "")) && pos.zeilen.some((y) => y.name === z.name)),
        tage, zeilen: pos.zeilen, summe: pos.summe, zahlungsziel: e.zahlungsziel,
      },
    };
    daten.rechnungen.push(rn);
    e.rnNaechste += 1;
    await speichern();
    meldung(`Rechnung ${nummer} erstellt.`);
    geh(`#/rechnung/${rnId}/druck`);
  };
}

// ---------- Rechnungen ----------
function rechnungEintrag(x) {
  const [st, cls] = rechnungStatus(x);
  return `<a class="listeneintrag" href="#/rechnung/${x.id}">
    <strong>${esc(x.nummer)} <span class="${cls}">${st}</span></strong>
    <span>${esc(x.doc.patient.name)} · ${esc(datumDe(x.datum))} · <strong>${euro(x.betrag)}</strong></span>
  </a>`;
}

function viewRechnungen() {
  const jahr = String(new Date().getFullYear());
  const alle = daten.rechnungen.slice().sort((a, b) => b.datum.localeCompare(a.datum) || b.nummer.localeCompare(a.nummer));
  const offen = alle.filter((x) => x.status === "offen");
  const ueber = offen.filter((x) => x.faellig < heuteIso());
  const umsatz = alle.filter((x) => x.status !== "storniert" && x.datum.startsWith(jahr)).reduce((s, x) => s + x.betrag, 0);
  const bezahltJahr = alle.filter((x) => x.status === "bezahlt" && x.datum.startsWith(jahr)).reduce((s, x) => s + x.betrag, 0);
  layout("Rechnungen", `
    ${belegeUmschalter("rechnungen")}
    <div class="kacheln">
      <div class="kachel"><span>Offen</span><strong>${euro(offen.reduce((s, x) => s + x.betrag, 0))}</strong><small>${offen.length} Rechnung${offen.length === 1 ? "" : "en"}${ueber.length ? `, davon ${ueber.length} überfällig` : ""}</small></div>
      <div class="kachel"><span>Umsatz ${jahr}</span><strong>${euro(umsatz)}</strong><small>bezahlt ${euro(bezahltJahr)}</small></div>
    </div>
    <button type="button" id="prognoseBtn" class="secondary">Voraussichtliche Summe aller Rezepte</button>
    <div id="prognose"></div>
    <div class="filter">
      <select id="filter" aria-label="Filter"><option value="alle">Alle</option><option value="offen">Offen</option><option value="ueber">Überfällig</option><option value="bezahlt">Bezahlt</option><option value="storniert">Storniert</option></select>
    </div>
    <div id="rListe"></div>
  `);
  const zeichne = () => {
    const f = q("#filter").value;
    const liste = alle.filter((x) => f === "alle" || (f === "ueber" ? rechnungStatus(x)[0] === "überfällig" : f === "offen" ? x.status === "offen" : x.status === f));
    q("#rListe").innerHTML = liste.length ? liste.map(rechnungEintrag).join("") : `<p class="muted">Keine Rechnungen.</p>`;
  };
  q("#filter").onchange = zeichne;
  q("#prognoseBtn").onclick = () => { q("#prognose").innerHTML = prognoseHtml(daten.rezepte, ""); };
  zeichne();
}

function viewRechnung(id) {
  const x = daten.rechnungen.find((y) => y.id === id);
  if (!x) return geh("#/rechnungen");
  const [st, cls] = rechnungStatus(x);
  layout(`Rechnung ${x.nummer}`, `
    <div class="card">
      <h1>Rechnung ${esc(x.nummer)} <span class="${cls}">${st}</span></h1>
      <p>${esc(x.doc.patient.name)}<br>Rechnungsdatum ${esc(datumDe(x.datum))} · fällig ${esc(datumDe(x.faellig))}<br>
      Betrag <strong>${euro(x.betrag)}</strong> · ${x.doc.tage.length} Behandlungstage
      ${x.status === "bezahlt" ? `<br>bezahlt am ${esc(datumDe(x.bezahltAm))}` : ""}
      ${x.status === "storniert" ? `<br>storniert am ${esc(datumDe(x.storniertAm))}` : ""}</p>
      <a class="btn" href="#/rechnung/${id}/druck">Ansehen / PDF</a>
      ${rezept(x.rezeptId) ? `<a class="btn secondary" href="#/rezept/${x.rezeptId}">Zum Rezept</a>` : ""}
    </div>
    ${x.status === "offen" ? `<div class="card">
      ${feld("bezDatum", "Bezahlt am", heuteIso(), "date")}
      <button type="button" id="bezahltBtn">Als bezahlt markieren</button>
    </div>` : ""}
    ${x.status === "bezahlt" ? `<div class="card"><button type="button" id="offenBtn" class="secondary">Wieder auf offen setzen</button></div>` : ""}
    ${x.status !== "storniert" ? `<div class="card"><p class="muted">Stornieren: Die Nummer bleibt vergeben, die Behandlungen werden wieder frei zum Abrechnen.</p>
      <button type="button" id="stornoBtn" class="danger">Rechnung stornieren</button></div>` : ""}
  `, { zurueck: "#/rechnungen" });
  const bz = q("#bezahltBtn");
  if (bz) bz.onclick = async () => {
    const am = q("#bezDatum").value || heuteIso();
    if (am < x.datum && !confirm(`Zahlungsdatum (${datumDe(am)}) liegt vor dem Rechnungsdatum (${datumDe(x.datum)}) – trotzdem speichern?`)) return;
    x.status = "bezahlt"; x.bezahltAm = am; await speichern(); meldung("Als bezahlt markiert."); render();
  };
  const of = q("#offenBtn");
  if (of) of.onclick = async () => { x.status = "offen"; delete x.bezahltAm; await speichern(); render(); };
  const sb = q("#stornoBtn");
  if (sb) sb.onclick = async () => {
    if (!confirm(`Rechnung ${x.nummer} wirklich stornieren?`)) return;
    x.status = "storniert";
    x.storniertAm = heuteIso();
    for (const b of daten.behandlungen) if (b.rechnungId === x.id) b.rechnungId = null;
    await speichern();
    meldung("Rechnung storniert.");
    render();
  };
}

// ---------- Druckansicht ----------
function viewDruck(art, id) {
  let html, titel, zurueck;
  if (art === "kv") {
    const r = rezept(id);
    if (!r) return geh("#/");
    const p = patient(r.patientId);
    const gueltig = kvGueltig(r);
    if (gueltig && r.kv.doc) html = kvHtmlAusDoc(r.kv, null);
    else html = kostenvoranschlagHtml({ e: E(), patient: p, rezept: r, kalk: rezeptKalkulation(r, E()), kv: null, datum: heuteIso() });
    titel = `Kostenvoranschlag ${p.nachname} ${datumDe(r.ausstellung)}`;
    zurueck = `#/rezept/${id}`;
  } else if (art === "kvid") {
    const t = alleKvs().find((x) => x.kv.id === id);
    if (!t) return geh("#/kvs");
    html = kvHtmlAusDoc(t.kv, t.ersetzt);
    titel = `Kostenvoranschlag ${t.kv.doc.patient.nachname} ${datumDe(t.kv.datum)}${t.ersetzt ? " (ersetzt)" : ""}`;
    zurueck = "#/kvs";
  } else if (art === "fahrten") {
    const jahr = /^\d{4}$/.test(id || "") ? id : String(new Date().getFullYear());
    html = fahrtenHtml(jahresFahrten(daten, jahr), E(), jahr);
    titel = `Fahrtenliste ${jahr}`;
    zurueck = `#/fahrten?jahr=${jahr}`;
  } else if (art === "steuer") {
    const jahr = /^\d{4}$/.test(id || "") ? id : String(new Date().getFullYear());
    html = jahresHtml(jahresdaten(daten, jahr), E());
    titel = `Steuervorbereitung ${jahr}`;
    zurueck = `#/steuer?jahr=${jahr}`;
  } else {
    const x = daten.rechnungen.find((y) => y.id === id);
    if (!x) return geh("#/rechnungen");
    html = rechnungHtml(x);
    titel = `Rechnung ${x.nummer} ${x.doc.patient.name}`;
    zurueck = `#/rechnung/${id}`;
  }
  layout(art === "fahrten" ? "Fahrtenliste" : art === "steuer" ? "Jahresübersicht" : art === "rechnung" ? "Rechnung" : "Kostenvoranschlag", `
    <div class="druck-leiste">
      <button type="button" id="druckBtn">Drucken / Als PDF speichern</button>
    </div>
    <p class="muted klein">Im Druckdialog „Als PDF speichern“ und Papierformat A4 wählen.</p>
    <div class="vorschau"><div class="vorschau-innen" id="vorschau">${html}</div></div>
  `, { zurueck, nav: false });
  // Passt das Blatt nicht auf eine A4-Seite, wird die Schrift schrittweise kleiner.
  const einpassen = () => {
    const v = q("#vorschau");
    const blatt = q(".blatt", v);
    v.style.zoom = "1";
    if (!blatt) return; // mehrseitige Jahresübersicht: nicht einpassen
    const maxPx = (296 / 25.4) * 96;
    let pt = 9.5;
    blatt.style.fontSize = pt + "pt";
    while (blatt.offsetHeight > maxPx + 1 && pt > 7) {
      pt -= 0.25;
      blatt.style.fontSize = pt + "pt";
    }
  };
  einpassen();
  const skalieren = () => {
    const v = q("#vorschau");
    if (!v) return;
    const breite = v.parentElement.clientWidth;
    v.style.zoom = String(Math.min(1, breite / 794));
  };
  skalieren();
  window.onresize = skalieren;
  // Eigener Druckbereich direkt unter <body>: ohne Vorschau-Zoom und ohne App-Ränder.
  // So nutzt der Druck immer die volle A4-Breite, auch am schmalen Handy (Korrektur 1.2.0).
  const wurzel = document.createElement("div");
  wurzel.id = "druckWurzel";
  const original = q("#vorschau").firstElementChild;
  const kopie = original.cloneNode(true);
  kopie.style.fontSize = original.style.fontSize;
  wurzel.appendChild(kopie);
  document.body.appendChild(wurzel);
  q("#druckBtn").onclick = () => {
    titelVorher = "Mobile Physio Privat";
    document.title = titel;
    window.print();
    setTimeout(() => { document.title = titelVorher; }, 1500);
  };
}

// ---------- Einstellungen ----------
function viewEinstellungen() {
  const e = E();
  const params = new URLSearchParams((location.hash.split("?")[1]) || "");
  const lb = e.letztesBackup ? new Date(e.letztesBackup).toLocaleString("de-DE") : "noch nie";
  layout("Einstellungen", `
    <h1>Einstellungen</h1>
    <form id="ef">
      <details class="card" ${params.get("backup") ? "" : "open"}>
        <summary><h2>Briefkopf und Bank</h2></summary>
        ${feld("praxis", "Praxisname", e.praxis)}
        <div class="row"><div>${feld("name", "Name", e.name)}</div><div>${feld("zusatz", "Zusatz", e.zusatz)}</div></div>
        ${feld("strasse", "Straße", e.strasse)}
        ${feld("plzOrt", "PLZ Ort", e.plzOrt)}
        <div class="row"><div>${feld("telefon", "Telefon", e.telefon, "tel")}</div><div>${feld("email", "E-Mail", e.email, "email")}</div></div>
        ${feld("steuernummer", "Steuernummer", e.steuernummer)}
        ${feld("iban", "IBAN", e.iban)}
        <div class="row"><div>${feld("bic", "BIC", e.bic)}</div><div>${feld("bank", "Bank", e.bank)}</div></div>
        ${feld("kontoinhaber", "Kontoinhaber (leer = Name)", e.kontoinhaber)}
      </details>
      <details class="card">
        <summary><h2>Rechnungen</h2></summary>
        <div class="row">
          <div>${feld("zahlungsziel", "Zahlungsziel (Tage)", e.zahlungsziel, "number", 'min="0" max="90" inputmode="numeric"')}</div>
          <div>${feld("rnStellen", "Stellen der Nummer", e.rnStellen, "number", 'min="1" max="6" inputmode="numeric"')}</div>
        </div>
        <div class="row">
          <div>${feld("rnPraefix", "Präfix", e.rnPraefix)}</div>
          <div>${feld("rnNaechste", "Nächste laufende Nr.", e.rnNaechste, "number", 'min="1" inputmode="numeric"')}</div>
        </div>
        <p class="muted">Nächste Rechnungsnummer: <strong id="rnBeispiel">${esc(rechnungNr(e.rnNaechste))}</strong></p>
        ${feld("kmSatz", "Kilometersatz Fahrtkosten (€ pro km)", centAlsText(e.kmSatz), "text", 'inputmode="decimal"')}
        <label class="check"><input type="checkbox" id="faktorHausbesuch" ${e.faktorHausbesuch ? "checked" : ""}> Faktor auch auf Hausbesuch (Vorgabe für neue Rezepte, je Rezept änderbar)</label>
        ${feld("unterschriftOrt", "Fester Ort zur Auswahl bei der Unterschrift", e.unterschriftOrt, "text", 'placeholder="z. B. Stammham"')}
        <p class="muted">Gilt für neue Kostenvoranschläge. Bereits unterschriebene behalten ihre Preise.</p>
      </details>
      <details class="card">
        <summary><h2>Preisliste (GKV, 1 Einheit)</h2></summary>
        <p class="muted">KG zählt als 15 Minuten. Manuelle Lymphdrainage wird je 15 Minuten zum KG-Satz berechnet (30 Min. = 2 × KG, 45 Min. = 3 × KG, 60 Min. = 4 × KG).</p>
        <p class="muted">Stand: GKV-Preisliste Physiotherapie ab 01.01.2026. Geänderte Preise gelten nur für Rezepte, deren Kostenvoranschlag noch nicht unterschrieben ist.</p>
        <table class="preise">
          <thead><tr><th>Leistung</th><th class="r">GKV €</th></tr></thead>
          <tbody>
          ${e.preise.filter((p) => !p.entfernt).map((p) => `<tr>
            <td>${esc(p.name)}</td>
            <td class="r">${p.wieKg ? `<span class="muted">= KG${(p.kgMal || 1) > 1 ? " × " + p.kgMal : ""}</span>` : `<input class="pr-gkv" data-id="${p.id}" value="${esc(centAlsText(p.gkv))}" inputmode="decimal" aria-label="Preis">`}</td>
          </tr>`).join("")}
          </tbody>
        </table>
        <button type="button" id="preiseStandard" class="secondary">Preise auf Stand 01.01.2026 zurücksetzen</button>
      </details>
      <button type="submit">Einstellungen speichern</button>
      <div id="msg"></div>
    </form>
    <div class="card" id="backup">
      <h2>Backup</h2>
      <p class="muted">Letztes Backup: ${esc(lb)}. Die Datei ist mit deiner aktuellen PIN verschlüsselt. Am besten in einen Cloud-Ordner oder auf den PC kopieren.</p>
      <button type="button" id="bkExport">Backup speichern</button>
      <hr>
      <label for="bkDatei">Backup einspielen (ersetzt alle Daten auf diesem Gerät)</label>
      <input id="bkDatei" type="file" accept=".mpp,application/json,.json">
      <label for="bkPin">PIN des Backups</label>
      <input id="bkPin" type="password" inputmode="numeric" maxlength="12">
      <button type="button" id="bkImport" class="secondary">Backup einspielen</button>
      <div id="bkMsg"></div>
    </div>
    <div class="card">
      <h2>Fahrten</h2>
      <p class="muted">Zuhause-Adresse, Kennzeichen, Patientenkürzel, Orte und gemerkte Strecken.</p>
      <a class="btn secondary" href="#/fahrten/einstellungen">Fahrten-Einstellungen</a>
    </div>
    <div class="card">
      <h2>App</h2>
      <p>Version <strong>${VERSION}</strong></p>
      <p id="offlineStatus" class="muted">Offline-Bereitschaft wird geprüft …</p>
    </div>
    <p class="muted center">Mobile Physio Privat · Version ${VERSION}</p>
  `);
  if (params.get("backup")) q("#backup").scrollIntoView();
  const nrVorschau = () => {
    const n = Number(q("#rnNaechste").value) || 1;
    q("#rnBeispiel").textContent = q("#rnPraefix").value + String(n).padStart(Number(q("#rnStellen").value) || 3, "0");
  };
  ["#rnPraefix", "#rnNaechste", "#rnStellen"].forEach((s) => q(s).addEventListener("input", nrVorschau));

  q("#ef").onsubmit = async (ev) => {
    ev.preventDefault();
    const v = (k) => q("#" + k).value.trim();
    const preise = e.preise.map((p) => ({ ...p }));
    for (const inp of qa(".pr-gkv")) {
      const c = centAusText(inp.value);
      if (c === null) return fehler("#msg", `Ungültiger Preis: „${inp.value}“`);
      preise.find((p) => p.id === inp.dataset.id).gkv = c;
    }
    const kmSatz = centAusText(v("kmSatz"));
    if (kmSatz === null) return fehler("#msg", "Bitte einen gültigen Kilometersatz eintragen, z. B. 0,30.");
    const naechste = parseInt(v("rnNaechste"), 10);
    if (!(naechste >= 1)) return fehler("#msg", "Die nächste Rechnungsnummer muss mindestens 1 sein.");
    const pruefNr = v("rnPraefix") + String(naechste).padStart(Number(v("rnStellen")) || 3, "0");
    if (daten.rechnungen.some((x) => x.nummer === pruefNr)) return fehler("#msg", `Die Rechnungsnummer ${pruefNr} ist schon vergeben.`);
    Object.assign(e, {
      praxis: v("praxis"), name: v("name"), zusatz: v("zusatz"), strasse: v("strasse"), plzOrt: v("plzOrt"), telefon: v("telefon"), email: v("email"),
      steuernummer: v("steuernummer"), iban: v("iban"), bic: v("bic"), bank: v("bank"), kontoinhaber: v("kontoinhaber"),
      zahlungsziel: Math.max(0, parseInt(v("zahlungsziel"), 10) || 14), rnPraefix: v("rnPraefix"), rnNaechste: naechste,
      rnStellen: Math.min(6, Math.max(1, parseInt(v("rnStellen"), 10) || 3)), faktorHausbesuch: q("#faktorHausbesuch").checked, preise, kmSatz, unterschriftOrt: v("unterschriftOrt"),
    });
    await speichern();
    meldung("Einstellungen gespeichert.");
    render();
  };
  q("#preiseStandard").onclick = () => {
    if (!confirm("Alle Preise auf den Stand 01.01.2026 zurücksetzen? (Wird erst mit „Einstellungen speichern“ übernommen.)")) return;
    for (const p of STANDARD_PREISE) {
      const g = q(`.pr-gkv[data-id="${p.id}"]`);
      if (g) g.value = centAlsText(p.gkv);
    }
  };
  q("#bkExport").onclick = async () => {
    daten.einstellungen.letztesBackup = Date.now();
    const umschlag = await K.verschluesseln(sitzung.key, sitzung.salt, sitzung.iter, daten, ZWECK_BACKUP);
    const datei = JSON.stringify({ app: "mobile-physio-privat", art: "backup", version: VERSION, erstellt: new Date().toISOString(), umschlag });
    const blob = new Blob([datei], { type: "application/octet-stream" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mobile-physio-privat-backup-${heuteIso()}.mpp`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    await speichern();
    meldung("Backup gespeichert (Downloads).");
    render();
  };
  q("#bkImport").onclick = async () => {
    try {
      const datei = q("#bkDatei").files[0];
      if (!datei) return fehler("#bkMsg", "Bitte eine Backup-Datei wählen.");
      const umschlag = backupLesen(await datei.text());
      q("#bkMsg").innerHTML = `<p class="muted">Wird geöffnet …</p>`;
      const erg = await K.oeffnenMitPin(umschlag, q("#bkPin").value);
      const d = erg.daten;
      if (!confirm(`Backup vom ${new Date(d.einstellungen.letztesBackup || Date.now()).toLocaleString("de-DE")} einspielen?\n${d.patienten.length} Patienten, ${d.rezepte.length} Rezepte, ${d.rechnungen.length} Rechnungen.\nAlle aktuellen Daten auf diesem Gerät werden ersetzt.`)) {
        q("#bkMsg").innerHTML = "";
        return;
      }
      daten = datenErgaenzen(d);
      await speichern(); // mit der aktuellen PIN dieses Geräts
      meldung("Backup eingespielt.");
      geh("#/");
    } catch (err) {
      fehler("#bkMsg", err.message === "format" ? "Das ist keine Backup-Datei dieser App." : "Backup konnte nicht geöffnet werden (PIN falsch?).");
    }
  };
  offlineStatusZeigen();
}

function backupLesen(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { throw new Error("format"); }
  if (!obj || obj.app !== "mobile-physio-privat" || !obj.umschlag || obj.umschlag.zweck !== ZWECK_BACKUP) throw new Error("format");
  return obj.umschlag;
}

// ---------- Kostenvoranschläge (Übersicht, seit 1.1.0) ----------
function kvHtmlAusDoc(kv, ersetzt) {
  const d = kv.doc;
  return kostenvoranschlagHtml({ e: d.e, patient: d.patient, rezept: d.rezept, kalk: d.kalk, kv, datum: d.datum, ersetzt, textStand: d.textStand || 1 });
}

// Alle unterschriebenen Kostenvoranschläge: gültige (r.kv) und ersetzte (r.kvAlt).
function alleKvs() {
  const liste = [];
  for (const r of daten.rezepte) {
    for (const kv of r.kvAlt || []) if (kv && kv.bild && kv.doc) liste.push({ r, kv, ersetzt: { am: kv.ersetztAm || null } });
    // r.kv mit "ungueltig" ist eine Kopie des letzten Eintrags in kvAlt
    if (r.kv && r.kv.bild && r.kv.doc && !r.kv.ungueltig) liste.push({ r, kv: r.kv, ersetzt: kvGueltig(r) ? null : { am: null } });
  }
  return liste.sort((a, b) => (b.kv.datum || "").localeCompare(a.kv.datum || "") || (b.kv.unterschriebenAm || 0) - (a.kv.unterschriebenAm || 0));
}

function belegeUmschalter(aktiv) {
  return `<div class="umschalter">
    <a href="#/rechnungen" class="${aktiv === "rechnungen" ? "aktiv" : ""}">Rechnungen</a>
    <a href="#/kvs" class="${aktiv === "kvs" ? "aktiv" : ""}">Kostenvoranschläge</a>
  </div>`;
}

// Voraussichtlicher Umsatz aus eingetippten Rezepten: mit gültigem KV dessen eingefrorene Preise,
// sonst die aktuellen Preise des Rezepts. Abgeschlossene Rezepte zählen nur mit dem, was abgerechnet ist.
function prognose(rezepte) {
  const erg = { anzahl: 0, mitKv: 0, ohneKv: 0, geplant: 0, abgerechnet: 0, bezahlt: 0, erwartet: 0 };
  for (const r of rezepte) {
    const kalk = kalkFuer(r);
    const rn = daten.rechnungen.filter((y) => y.rezeptId === r.id && y.status !== "storniert");
    const ab = rn.reduce((s, y) => s + y.betrag, 0);
    const bz = rn.filter((y) => y.status === "bezahlt").reduce((s, y) => s + y.betrag, 0);
    erg.anzahl++; if (kvGueltig(r)) erg.mitKv++; else erg.ohneKv++;
    erg.geplant += r.abgeschlossen ? ab : kalk.gesamt;
    erg.erwartet += r.abgeschlossen ? ab : Math.max(kalk.gesamt, ab);
    erg.abgerechnet += ab; erg.bezahlt += bz;
  }
  return erg;
}

function prognoseHtml(rezepte, filterText) {
  const x = prognose(rezepte);
  return `<div class="card summe-karte">
    <h2>Voraussichtliche Summe</h2>
    <p class="muted">${x.anzahl} Rezept${x.anzahl === 1 ? "" : "e"} (${x.mitKv} mit, ${x.ohneKv} ohne Kostenvoranschlag)${filterText ? " · " + esc(filterText) : ""}</p>
    <div class="kalk-zahl"><span>Summe aller Rezepte</span><strong>${euro(x.erwartet)}</strong></div>
    <div class="kalk-zahl"><span>davon schon in Rechnung gestellt</span><strong>${euro(x.abgerechnet)}</strong></div>
    <div class="kalk-zahl"><span>davon schon bezahlt</span><strong>${euro(x.bezahlt)}</strong></div>
    <div class="kalk-zahl gross"><span>kommt voraussichtlich noch herein</span><strong>${euro(x.erwartet - x.bezahlt)}</strong></div>
    <p class="muted klein">Annahme: Jedes Rezept wird voll erbracht und bezahlt. Mit Kostenvoranschlag zählen dessen Preise, ohne die aktuellen Preise des Rezepts. Bei abgeschlossenen Rezepten zählt nur, was abgerechnet ist.</p>
  </div>`;
}

function viewKvs() {
  const alle = alleKvs();
  const jahre = [...new Set(alle.map((x) => (x.kv.datum || "").slice(0, 4)).filter(Boolean))].sort().reverse();
  layout("Kostenvoranschläge", `
    ${belegeUmschalter("kvs")}
    <div class="row filter">
      <select id="kvJahr" aria-label="Jahr"><option value="">Alle Jahre</option>${jahre.map((j) => `<option>${j}</option>`).join("")}</select>
      <input id="kvSuche" type="search" placeholder="Patient suchen" aria-label="Patient suchen">
    </div>
    <button type="button" id="kvSummeBtn" class="secondary">Voraussichtliche Summe berechnen</button>
    <div id="kvSumme"></div>
    <div id="kvListe"></div>
  `);
  const zeichne = () => {
    const j = q("#kvJahr").value;
    const s = q("#kvSuche").value.trim().toLowerCase();
    const liste = alle.filter((x) => (!j || (x.kv.datum || "").startsWith(j)) &&
      (!s || [x.kv.doc.patient.vorname, x.kv.doc.patient.nachname].join(" ").toLowerCase().includes(s)));
    q("#kvListe").innerHTML = liste.length ? liste.map((x) => {
      const pt = x.kv.doc.patient;
      return `<a class="listeneintrag ${x.ersetzt ? "ersetzt" : ""}" href="#/kv/${x.kv.id}">
        <strong>${esc(pt.nachname)}, ${esc(pt.vorname)} ${x.ersetzt ? `<span class="pill-gray">ersetzt${x.ersetzt.am ? " am " + esc(datumDe(x.ersetzt.am)) : ""}</span>` : `<span class="pill-green">gültig</span>`}</strong>
        <span class="muted">Rezept vom ${esc(datumDe(x.kv.doc.rezept.ausstellung))} · unterschrieben am ${esc(datumDe(x.kv.datum))}</span>
        <span>Gesamtsumme <strong>${euro(x.kv.doc.kalk.gesamt)}</strong> · Faktor ${faktorText(x.kv.doc.kalk.faktor)}</span>
      </a>`;
    }).join("") : `<p class="muted">${alle.length ? "Keine Treffer." : "Noch kein Kostenvoranschlag unterschrieben."}</p>`;
    if (q("#kvSumme").innerHTML) summeZeigen();
  };
  // Voraussichtliche Summe (seit 1.7.0 über alle Rezepte, mit und ohne Kostenvoranschlag)
  const summeZeigen = () => {
    const j = q("#kvJahr").value, s2 = q("#kvSuche").value.trim().toLowerCase();
    const rz = daten.rezepte.filter((r) => {
      const p = patient(r.patientId) || {};
      return (!j || (r.ausstellung || "").startsWith(j)) && (!s2 || [p.vorname, p.nachname].join(" ").toLowerCase().includes(s2));
    });
    q("#kvSumme").innerHTML = prognoseHtml(rz, [j ? "Rezepte aus " + j : "", s2 ? "Suche aktiv" : ""].filter(Boolean).join(", "));
  };
  q("#kvSummeBtn").onclick = summeZeigen;
  q("#kvJahr").onchange = zeichne;
  q("#kvSuche").oninput = zeichne;
  zeichne();
}

// ---------- Steuervorbereitung (seit 1.1.0) ----------
function datei(name, inhalt, typ) {
  const blob = new Blob([inhalt], { type: typ });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

function steuerJahr() {
  const params = new URLSearchParams((location.hash.split("?")[1]) || "");
  const j = params.get("jahr");
  return /^\d{4}$/.test(j || "") ? j : String(new Date().getFullYear());
}

function viewSteuer() {
  const jahr = steuerJahr();
  const jd = jahresdaten(daten, jahr);
  const jahre = new Set([String(new Date().getFullYear()), jahr]);
  for (const a of daten.ausgaben) if (a.datum) jahre.add(a.datum.slice(0, 4));
  for (const r of daten.rechnungen) { if (r.datum) jahre.add(r.datum.slice(0, 4)); if (r.bezahltAm) jahre.add(r.bezahltAm.slice(0, 4)); }
  const maxMonat = Math.max(1, ...jd.monate.map((m) => Math.max(m.ein, m.aus)));
  const neuesteZuerst = jd.ausgaben.slice().reverse();
  layout("Steuer", `
    ${steuerUmschalter("steuer")}
    <div class="zeile-oben">
      <h1>Steuer ${esc(jahr)}</h1>
      <select id="jahrWahl" class="jahr-wahl" aria-label="Jahr">${[...jahre].sort().reverse().map((j) => `<option ${j === jahr ? "selected" : ""}>${j}</option>`).join("")}</select>
    </div>
    <div class="card ergebnis-karte">
      <div class="kalk-zahl"><span>Einnahmen (bezahlt)</span><strong>${euro(jd.summeEin)}</strong></div>
      <div class="kalk-zahl"><span>Ausgaben</span><strong>− ${euro(jd.summeAus)}</strong></div>
      <div class="kalk-zahl gross ${jd.ergebnis < 0 ? "verlust" : "gewinn"}"><span>${jd.ergebnis < 0 ? "Verlust" : "Gewinn"}</span><strong>${euro(jd.ergebnis)}</strong></div>
      <p class="muted">Einnahmen zählen mit dem Datum „bezahlt am“. Vorläufig, ersetzt keine Steuerberatung.</p>
      ${jd.doppeltPruefen ? `<div class="hinweis warn">⚠ Bitte prüfen, ob Fahrten doppelt erfasst sind: Es gibt Fahrten in der Fahrtenliste und alte Ausgaben der Kategorie „Fahrtkosten“ mit Kilometern.</div>` : ""}
      <div class="row">
        <a class="btn secondary" href="#/steuer/druck?jahr=${jahr}">Jahresübersicht drucken / als PDF</a>
        <button type="button" id="csvBtn" class="secondary">Als CSV exportieren</button>
      </div>
    </div>
    <div class="card">
      <div class="zeile-oben"><h2>Ausgaben</h2><a class="btn klein" href="#/ausgabe/neu?jahr=${jahr}">+ Ausgabe</a></div>
      ${neuesteZuerst.length ? neuesteZuerst.map((a) => `<a class="listeneintrag" href="#/ausgabe/${a.id}">
        <strong>${esc(a.bezeichnung)} <span class="betrag-rechts">${euro(a.betrag)}</span></strong>
        <span class="muted">${esc(a.nr)} · ${esc(datumDe(a.datum))} · ${esc(a.kategorie)}${a.km ? ` · ${esc(a.km)} km` : ""}${a.beleg ? "" : ` · <span class="pill-orange">kein Beleg</span>`}</span>
      </a>`).join("") : `<p class="muted">Noch keine Ausgaben in ${esc(jahr)}.</p>`}
      ${jd.fahrten.liste.length ? `<a class="listeneintrag" href="#/fahrten?jahr=${jahr}">
        <strong>${esc(jd.fahrtLabel)} <span class="betrag-rechts">${euro(jd.fahrten.betrag)}</span></strong>
        <span class="muted">${jd.fahrten.liste.length} Fahrten · automatisch aus dem Reiter „Fahrten“</span>
      </a>` : ""}
      <div class="kalk-zahl"><span>Summe Ausgaben</span><strong>${euro(jd.summeAus)}</strong></div>
      ${jd.jeKategorie.length ? `<table class="mini mt">${jd.jeKategorie.map((k) => `<tr><td>${esc(k.kategorie)}</td><td class="r">${euro(k.summe)}</td></tr>`).join("")}</table>` : ""}
    </div>
    <div class="card">
      <h2>Einnahmen</h2>
      ${jd.einnahmen.length ? `<div class="tabelle-scroll"><table class="mini">
        <tr class="kopf"><td>Nr.</td><td>Patient/in</td><td>Rg.-Datum</td><td>bezahlt</td><td class="r">Betrag</td></tr>
        ${jd.einnahmen.map((e) => `<tr><td>${esc(e.nummer)}</td><td>${esc(e.patient)}</td><td>${esc(datumDe(e.datum))}</td><td>${esc(datumDe(e.bezahltAm))}</td><td class="r">${euro(e.betrag)}</td></tr>`).join("")}
        <tr class="summe"><td colspan="4">Summe</td><td class="r">${euro(jd.summeEin)}</td></tr>
      </table></div>` : `<p class="muted">Keine im Jahr ${esc(jahr)} bezahlten Rechnungen.</p>`}
      ${jd.offen.length ? `<div class="hinweis">Noch offen mit Rechnungsdatum ${esc(jahr)}: ${jd.offen.length} Rechnung${jd.offen.length === 1 ? "" : "en"} über ${euro(jd.summeOffen)}. Sie zählen erst, wenn sie bezahlt sind.</div>` : ""}
    </div>
    <div class="card">
      <h2>Monate</h2>
      <div class="legende"><span class="balken-ein klein-balken"></span> Einnahmen <span class="balken-aus klein-balken"></span> Ausgaben</div>
      <table class="mini monate">
        ${jd.monate.map((m) => `<tr><td>${m.name.slice(0, 3)}</td>
          <td class="balken-zelle"><div class="balken-ein" data-w="${(m.ein / maxMonat) * 100}"></div><div class="balken-aus" data-w="${(m.aus / maxMonat) * 100}"></div></td>
          <td class="r">${euro(m.ein)}<br><span class="muted">− ${euro(m.aus)}</span></td></tr>`).join("")}
      </table>
    </div>
  `);
  qa("[data-w]").forEach((el) => { el.style.width = Math.max(0, Math.min(100, Number(el.dataset.w))) + "%"; });
  q("#jahrWahl").onchange = () => geh(`#/steuer?jahr=${q("#jahrWahl").value}`);
  q("#csvBtn").onclick = () => {
    datei(`steuer-${jahr}-einnahmen-ausgaben.csv`, jahresCsv(jahresdaten(daten, jahr)), "text/csv;charset=utf-8");
    meldung("CSV gespeichert (Downloads).");
  };
}

function viewAusgabeForm(id) {
  const vorhanden = id ? daten.ausgaben.find((a) => a.id === id) : null;
  if (id && !vorhanden) return geh("#/steuer");
  const jahrParam = new URLSearchParams((location.hash.split("?")[1]) || "").get("jahr");
  const heute = heuteIso();
  const standardDatum = jahrParam && jahrParam !== heute.slice(0, 4) ? `${jahrParam}-12-31` : heute;
  const a = vorhanden || { datum: standardDatum, bezeichnung: "", betrag: null, kategorie: KATEGORIEN[0], notiz: "", beleg: true, km: null };
  layout(id ? `Ausgabe ${a.nr}` : "Neue Ausgabe", `
    <form id="af" class="card">
      <h2>${id ? `Ausgabe ${esc(a.nr)}` : "Neue Ausgabe"}</h2>
      ${id ? "" : `<p class="muted">Die Belegnummer wird beim Speichern vergeben – bitte auf den Papierbeleg schreiben.</p>`}
      ${feld("aDatum", "Datum *", a.datum, "date")}
      ${feld("aBez", "Bezeichnung *", a.bezeichnung, "text", 'placeholder="z. B. Desinfektionsmittel"')}
      <label for="aKat">Kategorie</label>
      <select id="aKat">${[...KATEGORIEN, ...(KATEGORIEN.includes(a.kategorie) ? [] : [a.kategorie])].map((k) => `<option ${k === a.kategorie ? "selected" : ""}>${esc(k)}</option>`).join("")}</select>
      ${feld("aBetrag", "Betrag in € *", a.betrag === null ? "" : centAlsText(a.betrag), "text", 'inputmode="decimal" placeholder="0,00"')}
      <label for="aNotiz">Notiz (optional)</label><textarea id="aNotiz" rows="2">${esc(a.notiz || "")}</textarea>
      <label class="check"><input type="checkbox" id="aBeleg" ${a.beleg ? "checked" : ""}> Beleg vorhanden</label>
      <button type="submit">Speichern</button>
      <div id="msg"></div>
    </form>
    ${id ? `<div class="card"><button type="button" id="aLoeschen" class="danger">Ausgabe löschen</button></div>` : ""}
  `, { zurueck: `#/steuer?jahr=${(a.datum || heute).slice(0, 4)}` });
  q("#af").onsubmit = async (ev) => {
    ev.preventDefault();
    const datum = q("#aDatum").value;
    const bezeichnung = q("#aBez").value.trim();
    const betrag = centAusText(q("#aBetrag").value);
    const kategorie = q("#aKat").value;
    if (!datum || !bezeichnung) return fehler("#msg", "Bitte Datum und Bezeichnung eintragen.");
    if (betrag === null) return fehler("#msg", "Bitte einen gültigen Betrag eintragen, z. B. 12,50.");
    const neu = {
      datum, bezeichnung, betrag, kategorie, notiz: q("#aNotiz").value.trim(), beleg: q("#aBeleg").checked,
      // km nur noch bei alten Ausgaben (bis 1.1.0) vorhanden, bleibt unverändert
      km: vorhanden && vorhanden.kategorie === kategorie ? vorhanden.km ?? null : null,
    };
    const jahr = datum.slice(0, 4);
    if (vorhanden) {
      // Neues Jahr -> neue Belegnummer in diesem Jahr
      if (!vorhanden.nr || !vorhanden.nr.startsWith(`A-${jahr}-`)) neu.nr = naechsteBelegNr(daten.ausgaben, E().belegZaehler, jahr);
      Object.assign(vorhanden, neu);
    } else {
      neu.nr = naechsteBelegNr(daten.ausgaben, E().belegZaehler, jahr);
      daten.ausgaben.push({ ...neu, id: uid(), erstellt: Date.now() });
    }
    await speichern();
    meldung(`Ausgabe ${neu.nr || vorhanden.nr} gespeichert.`);
    geh(`#/steuer?jahr=${jahr}`);
  };
  const lb = q("#aLoeschen");
  if (lb) lb.onclick = async () => {
    if (!confirm(`Ausgabe ${a.nr} „${a.bezeichnung}“ wirklich löschen? Die Belegnummer wird nicht neu vergeben.`)) return;
    daten.ausgaben = daten.ausgaben.filter((x) => x.id !== id);
    await speichern();
    meldung("Ausgabe gelöscht.");
    geh(`#/steuer?jahr=${a.datum.slice(0, 4)}`);
  };
}

// ---------- Fixkosten und Netto-Rechner (seit 1.8.0) ----------
const RHYTHMEN = [["monat", "monatlich", 12], ["quartal", "vierteljährlich", 4], ["halbjahr", "halbjährlich", 2], ["jahr", "jährlich", 1]];
const rhythmus = (k) => RHYTHMEN.find((x) => x[0] === k) || RHYTHMEN[0];
const fixJahresbetrag = (f) => f.betrag * rhythmus(f.rhythmus)[2];

function steuerUmschalter(aktiv) {
  return `<div class="umschalter">
    <a href="#/steuer" class="${aktiv === "steuer" ? "aktiv" : ""}">Übersicht</a>
    <a href="#/fixkosten" class="${aktiv === "fixkosten" ? "aktiv" : ""}">Fixkosten</a>
    <a href="#/netto" class="${aktiv === "netto" ? "aktiv" : ""}">Netto</a>
  </div>`;
}

function viewFixkosten() {
  const liste = daten.fixkosten.slice().sort((a, b) => (b.aktiv - a.aktiv) || a.bezeichnung.localeCompare(b.bezeichnung, "de"));
  const jahrSumme = daten.fixkosten.filter((f) => f.aktiv).reduce((s, f) => s + fixJahresbetrag(f), 0);
  layout("Fixkosten", `
    ${steuerUmschalter("fixkosten")}
    <div class="card ergebnis-karte">
      <div class="kalk-zahl"><span>Fixkosten pro Monat</span><strong>${euro(Math.round(jahrSumme / 12))}</strong></div>
      <div class="kalk-zahl gross"><span>Fixkosten pro Jahr</span><strong>${euro(jahrSumme)}</strong></div>
      <p class="muted klein">Feste Kosten wie Versicherungen, Beiträge, Telefon oder Software. Sie fließen in die Netto-Berechnung ein, nicht in die Steuer-Übersicht.</p>
    </div>
    <div class="card">
      <div class="zeile-oben"><h2>Fixkosten</h2><a class="btn klein" href="#/fixkosten/neu">+ Fixkosten</a></div>
      ${liste.length ? liste.map((f) => `<a class="listeneintrag ${f.aktiv ? "" : "ersetzt"}" href="#/fixkosten/${f.id}">
        <strong>${esc(f.bezeichnung)} <span class="betrag-rechts">${euro(f.betrag)}</span></strong>
        <span class="muted">${esc(rhythmus(f.rhythmus)[1])} · ${euro(fixJahresbetrag(f))} im Jahr${f.aktiv ? "" : " · <span class=\"pill-gray\">pausiert</span>"}${f.notiz ? " · " + esc(f.notiz) : ""}</span>
      </a>`).join("") : `<p class="muted">Noch keine Fixkosten eingetragen.</p>`}
    </div>
    <a class="btn" href="#/netto">Netto berechnen</a>
  `);
}

function viewFixkostenForm(id) {
  const vorhanden = id && id !== "neu" ? daten.fixkosten.find((f) => f.id === id) : null;
  if (id && !vorhanden) return geh("#/fixkosten");
  const f = vorhanden || { bezeichnung: "", betrag: null, rhythmus: "monat", aktiv: true, notiz: "" };
  layout(vorhanden ? "Fixkosten bearbeiten" : "Neue Fixkosten", `
    <form id="fkf" class="card">
      ${feld("fkBez", "Bezeichnung *", f.bezeichnung, "text", 'placeholder="z. B. Berufshaftpflicht"')}
      <div class="row">
        <div>${feld("fkBetrag", "Betrag in € *", f.betrag === null ? "" : centAlsText(f.betrag), "text", 'inputmode="decimal" placeholder="0,00"')}</div>
        <div><label for="fkRh">Wie oft?</label><select id="fkRh">${RHYTHMEN.map(([k, t]) => `<option value="${k}" ${k === f.rhythmus ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      </div>
      <p class="muted klein" id="fkJahr"></p>
      <label for="fkNotiz">Notiz (optional)</label><textarea id="fkNotiz" rows="2">${esc(f.notiz || "")}</textarea>
      <label class="check"><input type="checkbox" id="fkAktiv" ${f.aktiv ? "checked" : ""}> zählt mit (abwählen, wenn gekündigt oder pausiert)</label>
      <button type="submit">Speichern</button>
      <div id="msg"></div>
    </form>
    ${vorhanden ? `<div class="card"><button type="button" id="fkLoeschen" class="danger">Fixkosten löschen</button></div>` : ""}
  `, { zurueck: "#/fixkosten" });
  const zeigeJahr = () => {
    const c = centAusText(q("#fkBetrag").value);
    q("#fkJahr").textContent = c === null ? "" : `Das sind ${euro(c * rhythmus(q("#fkRh").value)[2])} im Jahr.`;
  };
  q("#fkBetrag").oninput = zeigeJahr; q("#fkRh").onchange = zeigeJahr; zeigeJahr();
  q("#fkf").onsubmit = async (ev) => {
    ev.preventDefault();
    const bezeichnung = q("#fkBez").value.trim();
    const betrag = centAusText(q("#fkBetrag").value);
    if (!bezeichnung) return fehler("#msg", "Bitte eine Bezeichnung eintragen.");
    if (betrag === null) return fehler("#msg", "Bitte einen gültigen Betrag eintragen, z. B. 25,90.");
    const neu = { bezeichnung, betrag, rhythmus: q("#fkRh").value, aktiv: q("#fkAktiv").checked, notiz: q("#fkNotiz").value.trim() };
    if (vorhanden) Object.assign(vorhanden, neu);
    else daten.fixkosten.push({ ...neu, id: uid(), erstellt: Date.now() });
    await speichern();
    meldung("Fixkosten gespeichert.");
    geh("#/fixkosten");
  };
  const lb = q("#fkLoeschen");
  if (lb) lb.onclick = async () => {
    if (!confirm(`„${f.bezeichnung}“ wirklich löschen?`)) return;
    daten.fixkosten = daten.fixkosten.filter((x) => x.id !== id);
    await speichern();
    meldung("Fixkosten gelöscht.");
    geh("#/fixkosten");
  };
}

// Umsatz des laufenden Jahres für die Kostenverteilung (automatisch):
// Rechnungen dieses Jahres (nicht storniert) + was aus offenen Rezepten noch abgerechnet wird.
function umsatzAutomatisch(jahr) {
  const rechnungen = daten.rechnungen.filter((x) => x.status !== "storniert" && (x.datum || "").startsWith(jahr)).reduce((s, x) => s + x.betrag, 0);
  let offen = 0;
  for (const r of daten.rezepte) {
    if (r.abgeschlossen) continue;
    const ab = daten.rechnungen.filter((y) => y.rezeptId === r.id && y.status !== "storniert").reduce((s, y) => s + y.betrag, 0);
    offen += Math.max(0, kalkFuer(r).gesamt - ab);
  }
  return { rechnungen, offen, summe: rechnungen + offen };
}

// Netto-Rechnung: Kosten werden anteilig nach Umsatz verteilt, danach Steuern auf den Rest.
function nettoRechnen({ betrag, mitFix, mitLaufend, steuer, umsatz, fixJahr, laufend }) {
  const kosten = (mitFix ? fixJahr : 0) + (mitLaufend ? laufend : 0);
  const basis = Math.max(umsatz, betrag, 1);
  const quote = Math.min(1, kosten / basis);
  const kostenAnteil = Math.round(betrag * quote);
  const gewinn = betrag - kostenAnteil;
  const steuern = Math.round(Math.max(0, gewinn) * steuer / 100);
  return { kosten, basis, quote, kostenAnteil, gewinn, steuern, netto: gewinn - steuern };
}

function viewNetto(rezeptId) {
  const r = rezeptId ? rezept(rezeptId) : null;
  const e = E();
  const jahr = String(new Date().getFullYear());
  const auto = umsatzAutomatisch(jahr);
  const fixJahr = daten.fixkosten.filter((f) => f.aktiv).reduce((s, f) => s + fixJahresbetrag(f), 0);
  const laufend = jahresdaten(daten, jahr).summeAus;
  const p = r ? patient(r.patientId) : null;
  const vorbelegt = r ? kalkFuer(r).gesamt : prognose(daten.rezepte.filter((x) => !x.abgeschlossen)).erwartet - prognose(daten.rezepte.filter((x) => !x.abgeschlossen)).bezahlt;
  layout("Netto", `
    ${r ? "" : steuerUmschalter("netto")}
    <div class="card">
      <h1>Was bleibt netto?</h1>
      ${r ? `<p class="muted">${esc(patientMitAnrede(p))} · Rezept vom ${esc(datumDe(r.ausstellung))}</p>` : ""}
      ${feld("nBetrag", r ? "Betrag des Rezepts in €" : "Betrag in € (vorbelegt: was aus offenen Rezepten noch hereinkommt)", centAlsText(Math.max(0, vorbelegt)), "text", 'inputmode="decimal"')}
      <label class="check"><input type="checkbox" id="nFix" ${e.nettoMitFix ? "checked" : ""}> Fixkosten abziehen (${euro(fixJahr)} im Jahr)</label>
      <label class="check"><input type="checkbox" id="nLaufend" ${e.nettoMitLaufend ? "checked" : ""}> laufende Kosten abziehen (Ausgaben und Fahrten ${esc(jahr)} bisher: ${euro(laufend)})</label>
      <div class="row">
        <div>${feld("nSteuer", "Steuern in %", String(e.nettoSteuer).replace(".", ","), "text", 'inputmode="decimal"')}</div>
        <div>${feld("nUmsatz", "Umsatz im Jahr in €", e.nettoUmsatz === null || e.nettoUmsatz === undefined ? "" : centAlsText(e.nettoUmsatz), "text", `inputmode="decimal" placeholder="automatisch ${esc(centAlsText(auto.summe))}"`)}</div>
      </div>
      <p class="muted klein">Umsatz leer lassen = automatisch: Rechnungen ${esc(jahr)} (${euro(auto.rechnungen)}) plus was aus offenen Rezepten noch abgerechnet wird (${euro(auto.offen)}).</p>
    </div>
    <div class="card summe-karte" id="nErgebnis"></div>
    <div id="msg"></div>
  `, { zurueck: r ? `#/rezept/${r.id}` : null });
  const zahl = (t) => { const v = parseFloat(String(t).replace(",", ".")); return Number.isFinite(v) ? v : null; };
  const rechne = async (speichernJa) => {
    const betrag = centAusText(q("#nBetrag").value);
    const steuer = zahl(q("#nSteuer").value);
    const umsatzText = q("#nUmsatz").value.trim();
    const umsatzEigen = umsatzText ? centAusText(umsatzText) : null;
    if (betrag === null || steuer === null || steuer < 0 || steuer > 100 || (umsatzText && umsatzEigen === null)) {
      q("#nErgebnis").innerHTML = `<p class="muted">Bitte gültige Zahlen eintragen.</p>`; return;
    }
    const x = nettoRechnen({ betrag, mitFix: q("#nFix").checked, mitLaufend: q("#nLaufend").checked, steuer,
      umsatz: umsatzEigen ?? auto.summe, fixJahr, laufend });
    const prozent = (v) => (v * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " %";
    q("#nErgebnis").innerHTML = `
      <div class="kalk-zahl"><span>Betrag</span><strong>${euro(betrag)}</strong></div>
      <div class="kalk-zahl"><span>Kostenanteil (${prozent(x.quote)})</span><strong>− ${euro(x.kostenAnteil)}</strong></div>
      <div class="kalk-zahl"><span>Gewinn vor Steuern</span><strong>${euro(x.gewinn)}</strong></div>
      <div class="kalk-zahl"><span>Steuern ${esc(String(steuer).replace(".", ","))} %</span><strong>− ${euro(x.steuern)}</strong></div>
      <div class="kalk-zahl gross"><span>bleibt netto voraussichtlich</span><strong>${euro(x.netto)}</strong></div>
      ${umsatzEigen === null && x.quote >= 0.5 ? `<div class="hinweis warn">Bisher ist wenig Umsatz erfasst, deshalb ist der Kostenanteil sehr hoch. Trag oben deinen geplanten Jahresumsatz ein, dann wird es realistischer.</div>` : ""}
      <p class="muted klein">Kostenanteil: Kosten ${euro(x.kosten)} im Jahr geteilt durch Umsatz ${euro(x.basis)} = ${prozent(x.quote)} von jedem Euro. Grobe Schätzung, ersetzt keine Steuerberatung.</p>
      ${q("#nFix").checked && q("#nLaufend").checked && fixJahr && laufend ? `<p class="muted klein">Fixkosten, die du schon bezahlt und als Ausgabe eingetragen hast, zählen sonst doppelt.</p>` : ""}`;
    if (speichernJa) {
      Object.assign(e, { nettoMitFix: q("#nFix").checked, nettoMitLaufend: q("#nLaufend").checked, nettoSteuer: steuer, nettoUmsatz: umsatzEigen });
      await speichern();
    }
  };
  for (const id of ["nBetrag", "nSteuer", "nUmsatz"]) { q("#" + id).oninput = () => rechne(false); q("#" + id).onchange = () => rechne(true); }
  for (const id of ["nFix", "nLaufend"]) q("#" + id).onchange = () => rechne(true);
  rechne(false);
}

// ---------- Fahrten (seit 1.2.0) ----------
function fahrtJahr() {
  const j = new URLSearchParams((location.hash.split("?")[1]) || "").get("jahr");
  return /^\d{4}$/.test(j || "") ? j : String(new Date().getFullYear());
}

function fahrtLink(datum, text) {
  return `<a class="btn klein" href="#/fahrt/neu?datum=${esc(datum)}&vorschlag=1">${text}</a>`;
}

function viewFahrten() {
  const jahr = fahrtJahr();
  const jf = jahresFahrten(daten, jahr);
  const fehlend = fehlendeTage(daten, heuteIso());
  const jahre = new Set([String(new Date().getFullYear()), jahr, ...daten.fahrten.map((f) => f.datum.slice(0, 4))]);
  const monate = new Map();
  for (const f of jf.liste.slice().reverse()) {
    const m = f.datum.slice(0, 7);
    if (!monate.has(m)) monate.set(m, []);
    monate.get(m).push(f);
  }
  layout("Fahrten", `
    ${fehlend.slice(0, 5).map((t) => `<div class="hinweis warn fahrt-fehlt"><span>Fahrt fehlt für ${esc(datumDe(t))}</span>
      <span class="knopfreihe">${fahrtLink(t, "anlegen")}<button type="button" class="btn klein secondary ignorierBtn" data-datum="${esc(t)}">keine Fahrt</button></span></div>`).join("")}
    ${fehlend.length > 5 ? `<p class="muted">… und ${fehlend.length - 5} weitere Tage ohne Fahrt.</p>` : ""}
    <div class="zeile-oben">
      <h1>Fahrten ${esc(jahr)}</h1>
      <select id="jahrWahl" class="jahr-wahl" aria-label="Jahr">${[...jahre].sort().reverse().map((j) => `<option ${j === jahr ? "selected" : ""}>${j}</option>`).join("")}</select>
    </div>
    <div class="card">
      <div class="kalk-zahl gross"><span>${jf.liste.length} Fahrten · ${kmText(jf.km10)} km</span><strong>${euro(jf.betrag)}</strong></div>
      <a class="btn" href="#/fahrt/neu">+ Fahrt</a>
      <div class="row">
        <a class="btn secondary" href="#/fahrten/druck?jahr=${jahr}">Fahrtenliste PDF</a>
        <button type="button" id="fCsv" class="secondary">Als CSV</button>
      </div>
      <a class="btn secondary" href="#/fahrten/einstellungen">Orte und Strecken</a>
    </div>
    ${jf.liste.length ? [...monate.entries()].map(([m, liste]) => {
      const km = liste.reduce((s, f) => s + f.km10, 0), b = liste.reduce((s, f) => s + f.betrag, 0);
      return `<div class="card">
        <div class="zeile-oben"><h2>${MONATE[Number(m.slice(5)) - 1]}</h2><span class="muted">${kmText(km)} km · <strong>${euro(b)}</strong></span></div>
        ${liste.map((f) => `<a class="listeneintrag" href="#/fahrt/${f.id}">
          <strong>${esc(datumDe(f.datum))} <span class="betrag-rechts">${kmText(f.km10)} km · ${euro(f.betrag)}</span></strong>
          <span class="muted">${esc(routeKurz(f))}</span>
        </a>`).join("")}
      </div>`;
    }).join("") : `<p class="muted">Noch keine Fahrten in ${esc(jahr)}.</p>`}
  `);
  q("#jahrWahl").onchange = () => geh(`#/fahrten?jahr=${q("#jahrWahl").value}`);
  q("#fCsv").onclick = () => {
    datei(`fahrtenliste-${jahr}.csv`, fahrtenCsv(jahresFahrten(daten, jahr), E()), "text/csv;charset=utf-8");
    meldung("CSV gespeichert (Downloads).");
  };
  qa(".ignorierBtn").forEach((b) => b.onclick = async () => {
    if (!confirm(`Für den ${datumDe(b.dataset.datum)} keine Fahrt erfassen? Der Hinweis verschwindet dann.`)) return;
    E().fahrtIgnoriert = [...(E().fahrtIgnoriert || []), b.dataset.datum];
    await speichern();
    render();
  });
}

function viewFahrtForm(id) {
  const vorhanden = id ? daten.fahrten.find((f) => f.id === id) : null;
  if (id && !vorhanden) return geh("#/fahrten");
  const params = new URLSearchParams((location.hash.split("?")[1]) || "");
  const datum0 = vorhanden ? vorhanden.datum : (/^\d{4}-\d{2}-\d{2}$/.test(params.get("datum") || "") ? params.get("datum") : heuteIso());
  // Arbeitsstand: Stationen (Ort-IDs) und eingegebene km je Abschnitt
  let stationen = vorhanden ? vorhanden.stationen.map((s) => s.ortId) : (params.get("vorschlag") ? vorschlagFuer(daten, datum0) : []);
  const eingabe = new Map();   // "von>bis" -> Text
  const merken = new Map();    // "von>bis" -> bool
  if (vorhanden) for (const a of vorhanden.abschnitte) eingabe.set(`${a.von}>${a.bis}`, kmText(a.km10));
  const satz = vorhanden ? vorhanden.kmSatz : E().kmSatz;

  layout(id ? "Fahrt bearbeiten" : "Neue Fahrt", `
    <form id="ff">
      <div class="card">
        ${feld("fDatum", "Datum", datum0, "date")}
        ${!id ? `<button type="button" id="vorschlagBtn" class="secondary">Vorschlag aus der Doku dieses Tages</button>` : ""}
        <h2 class="mt">Runde</h2>
        <div id="runde"></div>
        <div id="fSumme" class="kalk"></div>
      </div>
      <div class="card">
        <h2>Station hinzufügen</h2>
        <input id="ortSuche" type="search" placeholder="Ort suchen" aria-label="Ort suchen">
        <div id="ortWahl" class="chips mt-klein"></div>
        <details class="mt"><summary>Eigenen Ort anlegen (z. B. Sanitätshaus)</summary>
          ${feld("neuName", "Kurzname", "")}
          ${feld("neuStrasse", "Straße", "")}
          ${feld("neuPlzOrt", "PLZ Ort", "")}
          <button type="button" id="neuOrtBtn" class="secondary">Ort anlegen und hinzufügen</button>
        </details>
      </div>
      <div class="card">
        ${feld("fAnlass", "Zweck / Anlass", vorhanden ? vorhanden.anlass : STANDARD_ANLASS)}
        <label for="fNotiz">Notiz (optional)</label><textarea id="fNotiz" rows="2">${esc(vorhanden ? vorhanden.notiz || "" : "")}</textarea>
        <button type="submit">Fahrt speichern</button>
        <div id="msg"></div>
      </div>
    </form>
    ${id ? `<div class="card"><button type="button" id="fLoeschen" class="danger">Fahrt löschen</button></div>` : ""}
  `, { zurueck: `#/fahrten?jahr=${datum0.slice(0, 4)}` });

  const name = (oid) => { const o = ortVon(daten, oid); return o ? (o.typ === "zuhause" ? "Zuhause" : o.name) : "(gelöschter Ort)"; };
  const abschnitte = () => {
    const kette = [ZUHAUSE, ...stationen, ZUHAUSE];
    const liste = [];
    for (let i = 0; i < kette.length - 1; i++) liste.push({ von: kette[i], bis: kette[i + 1] });
    return stationen.length ? liste : [];
  };
  const lesen = () => {
    qa(".abs-km").forEach((el) => eingabe.set(el.dataset.k, el.value));
    qa(".abs-merken").forEach((el) => merken.set(el.dataset.k, el.checked));
  };
  const summe = () => {
    let km10 = 0, fehlt = false;
    for (const a of abschnitte()) {
      const v = km10AusText(eingabe.get(`${a.von}>${a.bis}`));
      if (v === null) fehlt = true; else km10 += v;
    }
    q("#fSumme").innerHTML = stationen.length
      ? `<div class="kalk-zahl gross"><span>${kmText(km10)} km × ${euro(satz)}</span><strong>${euro(betragFuer(km10, satz))}</strong></div>${fehlt ? `<p class="error">Bitte alle Kilometer eintragen.</p>` : ""}`
      : "";
    // Haken "merken" nur zeigen, wenn von gemerkter Strecke abweichend
    qa(".abs-km").forEach((el) => {
      const [von, bis] = el.dataset.k.split(">");
      const g = gemerkt(daten, von, bis);
      const v = km10AusText(el.value);
      const box = q(`.abs-merken-box[data-k="${el.dataset.k}"]`);
      if (box) box.classList.toggle("versteckt", !(g !== null && v !== null && v !== g));
    });
  };
  const zeichneRunde = () => {
    const abs = abschnitte();
    // Vorschlag aus gemerkten Strecken, wenn noch nichts eingetragen
    for (const a of abs) {
      const k = `${a.von}>${a.bis}`;
      if (!eingabe.has(k) || eingabe.get(k) === "") { const g = gemerkt(daten, a.von, a.bis); if (g !== null) eingabe.set(k, kmText(g)); }
    }
    q("#runde").innerHTML = !stationen.length ? `<p class="muted">Start und Ende: Zuhause. Bitte unten die Stationen der Reihe nach antippen.</p>` : `
      <div class="station fest">🏠 Zuhause</div>
      ${stationen.map((sid, i) => `
        ${abschnittHtml(abs[i])}
        <div class="station">
          <span>${i + 1}. ${esc(name(sid))}</span>
          <span class="station-knoepfe">
            <button type="button" class="klein-btn st-hoch" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="nach oben">▲</button>
            <button type="button" class="klein-btn st-runter" data-i="${i}" ${i === stationen.length - 1 ? "disabled" : ""} aria-label="nach unten">▼</button>
            <button type="button" class="klein-btn st-weg" data-i="${i}" aria-label="entfernen">✕</button>
          </span>
        </div>`).join("")}
      ${abschnittHtml(abs[abs.length - 1])}
      <div class="station fest">🏠 Zuhause</div>`;
    qa(".abs-km").forEach((el) => el.addEventListener("input", () => { eingabe.set(el.dataset.k, el.value); summe(); }));
    qa(".abs-merken").forEach((el) => el.addEventListener("change", () => merken.set(el.dataset.k, el.checked)));
    const tausch = (i, j) => { lesen(); [stationen[i], stationen[j]] = [stationen[j], stationen[i]]; zeichneRunde(); };
    qa(".st-hoch").forEach((b) => b.onclick = () => tausch(Number(b.dataset.i), Number(b.dataset.i) - 1));
    qa(".st-runter").forEach((b) => b.onclick = () => tausch(Number(b.dataset.i), Number(b.dataset.i) + 1));
    qa(".st-weg").forEach((b) => b.onclick = () => { lesen(); stationen.splice(Number(b.dataset.i), 1); zeichneRunde(); zeichneOrte(); });
    summe();
  };
  const abschnittHtml = (a) => {
    const k = `${a.von}>${a.bis}`;
    const g = gemerkt(daten, a.von, a.bis);
    return `<div class="abschnitt">
      <span class="abs-pfeil">↓</span>
      <input class="abs-km" data-k="${esc(k)}" value="${esc(eingabe.get(k) || "")}" inputmode="decimal" placeholder="km" aria-label="Kilometer ${esc(name(a.von))} nach ${esc(name(a.bis))}">
      <span class="muted klein">km ${g === null ? `<span class="pill-orange">neu – wird gemerkt</span>` : `(gemerkt ${kmText(g)})`}</span>
      ${g !== null ? `<label class="abs-merken-box check klein versteckt" data-k="${esc(k)}"><input type="checkbox" class="abs-merken" data-k="${esc(k)}" ${merken.get(k) ? "checked" : ""}> Als neue Standardstrecke merken</label>` : ""}
    </div>`;
  };
  const zeichneOrte = () => {
    const n = haeufigkeit(daten);
    const s = q("#ortSuche").value.trim().toLowerCase();
    const orte = daten.orte.filter((o) => !o.ausgeblendet && (!s || [o.name, o.strasse, o.plzOrt].join(" ").toLowerCase().includes(s)))
      .sort((a, b) => (n[b.id] || 0) - (n[a.id] || 0) || a.name.localeCompare(b.name, "de"));
    q("#ortWahl").innerHTML = orte.length ? orte.map((o) => `<button type="button" class="chip ort-chip" data-id="${o.id}" ${stationen[stationen.length - 1] === o.id ? "disabled" : ""}>
      ${esc(o.name)}${o.name !== o.strasse && o.strasse ? `<small>${esc(o.strasse)}</small>` : o.plzOrt ? `<small>${esc(o.plzOrt)}</small>` : ""}</button>`).join("")
      : `<p class="muted">Keine Orte. Orte entstehen aus den Patientenadressen oder unten als eigener Ort.</p>`;
    qa(".ort-chip").forEach((b) => b.onclick = () => { lesen(); stationen.push(b.dataset.id); zeichneRunde(); zeichneOrte(); });
  };
  q("#ortSuche").oninput = zeichneOrte;
  zeichneRunde();
  zeichneOrte();

  const vb = q("#vorschlagBtn");
  if (vb) vb.onclick = () => {
    const v = vorschlagFuer(daten, q("#fDatum").value);
    if (!v.length) return meldung("Für diesen Tag ist keine Behandlung mit Adresse dokumentiert.", "warn");
    lesen(); stationen = v; zeichneRunde(); zeichneOrte();
  };
  q("#neuOrtBtn").onclick = async () => {
    const nm = q("#neuName").value.trim();
    if (!nm) return meldung("Bitte einen Kurznamen eintragen.", "warn");
    const o = { id: uid(), typ: "eigen", schluessel: null, name: nm, strasse: q("#neuStrasse").value.trim(), plzOrt: q("#neuPlzOrt").value.trim(), ausgeblendet: false, erstellt: Date.now() };
    daten.orte.push(o);
    await speichern();
    lesen(); stationen.push(o.id);
    ["#neuName", "#neuStrasse", "#neuPlzOrt"].forEach((x) => { q(x).value = ""; });
    zeichneRunde(); zeichneOrte();
    meldung(`Ort „${nm}“ angelegt.`);
  };

  q("#ff").onsubmit = async (ev) => {
    ev.preventDefault();
    lesen();
    const datum = q("#fDatum").value;
    if (!datum) return fehler("#msg", "Bitte ein Datum eintragen.");
    if (!stationen.length) return fehler("#msg", "Bitte mindestens eine Station antippen.");
    const abs = [];
    for (const a of abschnitte()) {
      const k = `${a.von}>${a.bis}`;
      const v = km10AusText(eingabe.get(k));
      if (v === null || v <= 0) return fehler("#msg", `Bitte die Kilometer für ${name(a.von)} → ${name(a.bis)} eintragen (z. B. 8,4).`);
      abs.push({ von: a.von, bis: a.bis, km10: v });
    }
    // Strecken merken: neue immer, geänderte nur mit Haken
    for (const a of abs) {
      const g = gemerkt(daten, a.von, a.bis);
      if (g === null || (g !== a.km10 && merken.get(`${a.von}>${a.bis}`))) daten.strecken[streckeSchluessel(a.von, a.bis)] = a.km10;
    }
    const km10 = abs.reduce((s, a) => s + a.km10, 0);
    // Strecke als Text einfrieren (spätere Adressänderungen ändern die Fahrt nicht)
    const neu = {
      datum, abschnitte: abs, km10, kmSatz: satz, betrag: betragFuer(km10, satz),
      start: "Zuhause", ende: "Zuhause",
      stationen: stationen.map((sid) => { const o = ortVon(daten, sid); return { ortId: sid, name: name(sid), ziel: zielText(o), kuerzel: kuerzelAm(daten, datum, sid) }; }),
      anlass: q("#fAnlass").value.trim() || STANDARD_ANLASS, notiz: q("#fNotiz").value.trim(),
    };
    if (vorhanden) Object.assign(vorhanden, neu, { geaendert: Date.now() });
    else daten.fahrten.push({ ...neu, id: uid(), erstellt: Date.now() });
    await speichern();
    meldung(`Fahrt gespeichert: ${kmText(km10)} km = ${euro(neu.betrag)}.`);
    geh(`#/fahrten?jahr=${datum.slice(0, 4)}`);
  };
  const lb = q("#fLoeschen");
  if (lb) lb.onclick = async () => {
    if (!confirm(`Fahrt vom ${datumDe(vorhanden.datum)} (${kmText(vorhanden.km10)} km) wirklich löschen?`)) return;
    daten.fahrten = daten.fahrten.filter((f) => f.id !== id);
    await speichern();
    meldung("Fahrt gelöscht.");
    geh(`#/fahrten?jahr=${vorhanden.datum.slice(0, 4)}`);
  };
}

function viewFahrtenEinstellungen() {
  const e = E();
  const n = haeufigkeit(daten);
  const zh = zuhauseOrt(e);
  const orte = daten.orte.slice().sort((a, b) => !!a.ausgeblendet - !!b.ausgeblendet || a.name.localeCompare(b.name, "de"));
  const strecken = Object.entries(daten.strecken).map(([k, km10]) => { const [a, b] = k.split("|"); return { k, a, b, km10 }; })
    .sort((x, y) => (ortVon(daten, x.a) || {}).name?.localeCompare((ortVon(daten, y.a) || {}).name || "", "de") || 0);
  const nm = (id) => { const o = ortVon(daten, id); return o ? (o.typ === "zuhause" ? "Zuhause" : o.name) : "(gelöschter Ort)"; };
  layout("Orte und Strecken", `
    <form id="fe">
      <div class="card">
        <h2>Fahrten – Einstellungen</h2>
        <p class="muted">Zuhause (Start und Ende jeder Fahrt). Leer = Adresse aus dem Briefkopf (${esc([e.strasse, e.plzOrt].filter(Boolean).join(", ") || "noch leer")}).</p>
        ${feld("zhStrasse", "Straße Zuhause", e.fahrtZuhauseStrasse, "text", `placeholder="${esc(e.strasse || "")}"`)}
        ${feld("zhPlzOrt", "PLZ Ort Zuhause", e.fahrtZuhausePlzOrt, "text", `placeholder="${esc(e.plzOrt || "")}"`)}
        ${feld("kennzeichen", "Fahrzeug (Kennzeichen)", e.kennzeichen, "text", 'placeholder="z. B. IN-AB 123"')}
        <p class="muted">Kilometersatz: ${euro(e.kmSatz)} je km (änderbar unter Einstellungen → Rechnungen).</p>
        <label class="check"><input type="checkbox" id="kuerzelZeigen" ${e.kuerzelZeigen ? "checked" : ""}> Patientenkürzel in der Fahrtenliste zeigen (z. B. „H. B.“)</label>
      </div>
      <div class="card">
        <h2>Orte (${daten.orte.length})</h2>
        <p class="muted">Aus den Patientenadressen entstehen Orte automatisch (gleiche Adresse = ein Ort). Kurzname änderbar, ausgeblendete Orte erscheinen nicht mehr in der Auswahl.</p>
        ${orte.length ? orte.map((o) => `<div class="ort-zeile ${o.ausgeblendet ? "aus" : ""}">
          <input class="ort-name" data-id="${o.id}" value="${esc(o.name)}" aria-label="Kurzname">
          <div class="muted klein">${esc([o.strasse, o.plzOrt].filter(Boolean).join(", ") || "ohne Adresse")} · ${o.typ === "eigen" ? "eigener Ort" : "Patientenadresse"} · ${n[o.id] || 0}× gefahren</div>
          <label class="check klein"><input type="checkbox" class="ort-aus" data-id="${o.id}" ${o.ausgeblendet ? "checked" : ""}> ausblenden</label>
        </div>`).join("") : `<p class="muted">Noch keine Orte.</p>`}
        <details class="mt"><summary>Eigenen Ort anlegen</summary>
          ${feld("eoName", "Kurzname", "", "text", 'placeholder="z. B. Sanitätshaus Müller"')}
          ${feld("eoStrasse", "Straße", "")}
          ${feld("eoPlzOrt", "PLZ Ort", "")}
        </details>
      </div>
      <div class="card">
        <h2>Gemerkte Strecken (${strecken.length})</h2>
        <p class="muted">Gelten in beide Richtungen. Leeren = Strecke vergessen.</p>
        ${strecken.length ? strecken.map((s) => `<div class="strecke-zeile">
          <span>${esc(nm(s.a))} ↔ ${esc(nm(s.b))}</span>
          <input class="strecke-km" data-k="${esc(s.k)}" value="${esc(kmText(s.km10))}" inputmode="decimal" aria-label="Kilometer"><span class="muted">km</span>
        </div>`).join("") : `<p class="muted">Noch keine Strecken. Sie entstehen beim Erfassen von Fahrten.</p>`}
      </div>
      <button type="submit">Speichern</button>
      <div id="msg"></div>
    </form>
  `, { zurueck: "#/fahrten" });
  q("#fe").onsubmit = async (ev) => {
    ev.preventDefault();
    const neueKm = {};
    for (const el of qa(".strecke-km")) {
      if (el.value.trim() === "") continue;
      const v = km10AusText(el.value);
      if (v === null || v <= 0) return fehler("#msg", `Ungültige Kilometer: „${el.value}“ (Beispiel: 8,4).`);
      neueKm[el.dataset.k] = v;
    }
    for (const el of qa(".ort-name")) {
      const o = daten.orte.find((x) => x.id === el.dataset.id);
      if (o && el.value.trim()) o.name = el.value.trim();
    }
    for (const el of qa(".ort-aus")) { const o = daten.orte.find((x) => x.id === el.dataset.id); if (o) o.ausgeblendet = el.checked; }
    daten.strecken = neueKm;
    Object.assign(e, { fahrtZuhauseStrasse: q("#zhStrasse").value.trim(), fahrtZuhausePlzOrt: q("#zhPlzOrt").value.trim(), kennzeichen: q("#kennzeichen").value.trim(), kuerzelZeigen: q("#kuerzelZeigen").checked });
    const eo = q("#eoName").value.trim();
    if (eo) daten.orte.push({ id: uid(), typ: "eigen", schluessel: null, name: eo, strasse: q("#eoStrasse").value.trim(), plzOrt: q("#eoPlzOrt").value.trim(), ausgeblendet: false, erstellt: Date.now() });
    await speichern();
    meldung("Gespeichert.");
    render();
  };
}

// ---------- Offline (Service Worker) und Update-Hinweis ----------
let swReg = null;
let updateBereit = false;
let neuLadenGewollt = false;

function updateHinweisZeigen() {
  if (!updateBereit || document.getElementById("updateBanner")) return;
  const b = document.createElement("div");
  b.id = "updateBanner";
  b.className = "update-banner";
  b.innerHTML = `<span>Neue Version verfügbar</span><button type="button">neu laden</button>`;
  b.querySelector("button").onclick = () => {
    neuLadenGewollt = true;
    if (swReg && swReg.waiting) swReg.waiting.postMessage("skipWaiting");
    setTimeout(() => location.reload(), 3000); // falls controllerchange ausbleibt
  };
  document.body.appendChild(b);
}

function offlineStatusZeigen() {
  const el = document.getElementById("offlineStatus");
  if (!el) return;
  const setze = (ok, text) => { el.className = ok ? "ok-text" : "muted"; el.textContent = text; };
  if (!("serviceWorker" in navigator)) return setze(false, "Offline-Betrieb wird von diesem Browser nicht unterstützt.");
  const ctrl = navigator.serviceWorker.controller;
  if (!ctrl) return setze(false, "Noch nicht offline bereit. Bitte die App einmal im WLAN neu laden.");
  const kanal = new MessageChannel();
  const zeit = setTimeout(() => setze(false, "Offline-Status unbekannt. Bitte die App einmal im WLAN neu laden."), 3000);
  kanal.port1.onmessage = (ev) => {
    clearTimeout(zeit);
    const st = ev.data || {};
    if (st.fehlend === 0) setze(true, `✓ Offline bereit (${st.anzahl} Dateien gespeichert, ${st.version}).`);
    else setze(false, `Noch nicht vollständig offline bereit (${st.fehlend} Dateien fehlen). Bitte im WLAN neu laden.`);
    if (updateBereit) el.textContent += " Eine neue Version wartet – oben „neu laden“ tippen.";
  };
  ctrl.postMessage({ typ: "status" }, [kanal.port2]);
}

if ("serviceWorker" in navigator && (location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    swReg = reg;
    const meldeWartend = () => {
      if (reg.waiting && navigator.serviceWorker.controller) { updateBereit = true; updateHinweisZeigen(); }
    };
    meldeWartend();
    reg.addEventListener("updatefound", () => {
      const neu = reg.installing;
      if (neu) neu.addEventListener("statechange", () => { if (neu.state === "installed") meldeWartend(); });
    });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (neuLadenGewollt) { neuLadenGewollt = false; location.reload(); }
  });
  // Beim Zurückkehren in die App (im WLAN) nach Updates schauen – ohne zu unterbrechen.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && swReg && navigator.onLine) swReg.update().catch(() => {});
  });
}

start();
