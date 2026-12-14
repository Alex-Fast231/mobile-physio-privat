// Mobile Physio Privat – Preisliste und Berechnung.
// Quelle: GKV-Preisliste Physiotherapie ab 01.01.2026 (Vergütung für 1 Einheit).
// Positionsnummern werden seit 1.5.0 nicht mehr geführt oder gedruckt.
// Beträge in Cent. Faktor in Zehnteln (10 = 1,0 … 20 = 2,0).

export const STANDARD_PREISE = [
  { id: "kg",      name: "Allgemeine Krankengymnastik (KG), Einzelbehandlung", gkv: 2963 },
  { id: "zns_bob", name: "KG-ZNS Erwachsene nach Bobath", gkv: 4706 },
  { id: "zns_voj", name: "KG-ZNS Erwachsene nach Vojta", gkv: 4706 },
  { id: "zns_pnf", name: "KG-ZNS Erwachsene, PNF", gkv: 4706 },
  { id: "mt",      name: "Manuelle Therapie (MT)", gkv: 3559 },
  // Seit 1.5.0: MLD in 15-Minuten-Schritten, je 15 Minuten der KG-Satz
  { id: "mld_15",  name: "Manuelle Lymphdrainage 15 Min.", gkv: 0, wieKg: true, kgMal: 1 },
  { id: "mld_30",  name: "Manuelle Lymphdrainage 30 Min.", gkv: 0, wieKg: true, kgMal: 2 },
  { id: "mld_45",  name: "Manuelle Lymphdrainage 45 Min.", gkv: 0, wieKg: true, kgMal: 3 },
  { id: "mld_60",  name: "Manuelle Lymphdrainage 60 Min.", gkv: 0, wieKg: true, kgMal: 4 },
  { id: "kompr",   name: "Kompressionsbandagierung einer Extremität", gkv: 2292 },
  { id: "fango",   name: "Warmpackung (Fango)", gkv: 1616 },
  { id: "rolle",   name: "Heiße Rolle", gkv: 1347 },
  { id: "kaelte",  name: "Kältetherapie", gkv: 1195 },
  { id: "hb",      name: "Hausbesuch inkl. Wegegeld (Einsatzpauschale)", gkv: 2278, hausbesuch: true },
  { id: "hbse",    name: "Hausbesuch in sozialer Einrichtung inkl. Wegegeld, je Patient", gkv: 1309, hausbesuch: true },
];

// Nicht mehr auswählbar. Bleiben in vorhandenen Daten erhalten (alte Rezepte).
// 1.4.0: Kinder-ZNS, KMT, Heißluft. 1.5.0: alte MLD 30/45/60 (je Termin einfacher KG-Satz).
export const ENTFERNTE_POSITIONEN = ["znsk_bob", "znsk_voj", "kmt", "luft", "mld30", "mld45", "mld60"];
// Umstellung alter MLD-Positionen auf die neuen 15-Minuten-Schritte (nur ohne gültige Unterschrift)
export const MLD_NEU = { mld30: "mld_30", mld45: "mld_45", mld60: "mld_60" };

export const FAKTOREN = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

export function euro(cent) {
  return (cent / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
}

// Text zum Hausbesuchs-Faktor für Kostenvoranschlag und Rechnung.
// k: { faktor, hbFaktor?, faktorHausbesuch? } (ältere Momentaufnahmen haben nur faktorHausbesuch)
export function hbFaktorHinweis(k) {
  const hbF = k.hbFaktor || (k.faktorHausbesuch ? k.faktor : 10);
  if (hbF === k.faktor) return "auch für den Hausbesuch";
  if (hbF === 10) return "Hausbesuch mit Faktor 1,0";
  return `Hausbesuch mit Faktor ${faktorText(hbF)}`;
}

export function faktorText(f) {
  return (f / 10).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

// "29,63" / "29.63" / "29" -> 2963; ungültig -> null
export function centAusText(text) {
  const t = String(text || "").trim().replace(/\s|€/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(parseFloat(t) * 100);
}

export function centAlsText(cent) {
  return (cent / 100).toFixed(2).replace(".", ",");
}

export function preisPosition(preise, id) {
  return preise.find((p) => p.id === id) || null;
}

// GKV-Basis einer Position. MLD = KG-Satz je 15 Minuten (kgMal = Anzahl 15-Minuten-Schritte).
export function gkvBasis(preise, id) {
  const p = preisPosition(preise, id);
  if (!p) return 0;
  if (p.wieKg) {
    const kg = preisPosition(preise, "kg");
    return kg ? kg.gkv * (p.kgMal || 1) : 0;
  }
  return p.gkv;
}

export function malFaktor(cent, faktor) {
  return Math.round((cent * faktor) / 10);
}

// Aktuelle Preise eines Rezepts (ohne eingefrorene Werte).
// Rückgabe: { zeilen:[{lineId, preisId, pos, name, einheiten, anzahl, einzelpreis, menge, betrag}],
//             hb:{preisId,pos,name,einzelpreis,menge,betrag}|null, proTermin, gesamt }
export function rezeptKalkulation(rezept, einstellungen) {
  const preise = einstellungen.preise;
  const f = rezept.faktor || 10;
  // Faktor Hausbesuch je Rezept (seit 1.4.0); ältere Rezepte: Einstellung „Faktor auch auf Hausbesuch“
  const hbF = rezept.hbFaktor || (einstellungen.faktorHausbesuch ? f : 10);
  const zeilen = (rezept.zeilen || []).filter((z) => preisPosition(preise, z.preisId)).map((z) => {
    const p = preisPosition(preise, z.preisId);
    const einzelpreis = malFaktor(gkvBasis(preise, z.preisId), f);
    const einheiten = Number(z.einheiten) || 0;
    const anzahl = Number(z.anzahl) || 0;
    const menge = einheiten * anzahl;
    return { lineId: z.lineId, preisId: z.preisId, name: p.name, einheiten, anzahl, einzelpreis, menge, betrag: einzelpreis * menge };
  });
  let hb = null;
  if (rezept.hausbesuch && rezept.hausbesuch !== "kein") {
    const p = preisPosition(preise, rezept.hausbesuch);
    if (p) {
      const einzelpreis = malFaktor(p.gkv, hbF);
      const menge = Number(rezept.termine) || 0;
      hb = { preisId: p.id, name: p.name, einzelpreis, menge, betrag: einzelpreis * menge };
    }
  }
  const proTermin = zeilen.reduce((s, z) => s + z.einzelpreis * z.einheiten, 0) + (hb ? hb.einzelpreis : 0);
  const gesamt = zeilen.reduce((s, z) => s + z.betrag, 0) + (hb ? hb.betrag : 0);
  return { faktor: f, hbFaktor: hbF, faktorHausbesuch: hbF === f, zeilen, hb, proTermin, gesamt };
}

// Fingerabdruck der preisrelevanten Rezeptangaben. Ändert er sich nach der
// Unterschrift, muss der Kostenvoranschlag neu unterschrieben werden.
export function preisFingerabdruck(rezept) {
  return JSON.stringify({
    f: rezept.faktor || 10,
    hb: rezept.hausbesuch || "kein",
    ...(rezept.hbFaktor ? { hf: rezept.hbFaktor } : {}),
    t: Number(rezept.termine) || 0,
    z: (rezept.zeilen || []).map((z) => [z.preisId, Number(z.einheiten) || 0, Number(z.anzahl) || 0]),
  });
}

// Rechnungspositionen aus Behandlungstagen mit eingefrorenen Preisen.
// eingefroren = Ergebnis von rezeptKalkulation zum Zeitpunkt der Unterschrift.
export function rechnungsPositionen(eingefroren, behandlungen) {
  const mengen = new Map();
  let hbMenge = 0;
  for (const b of behandlungen) {
    for (const lineId of b.erbracht || []) {
      const z = eingefroren.zeilen.find((x) => x.lineId === lineId);
      if (!z) continue;
      mengen.set(lineId, (mengen.get(lineId) || 0) + z.einheiten);
    }
    if (b.hausbesuch && eingefroren.hb) hbMenge += 1;
  }
  const zeilen = [];
  for (const z of eingefroren.zeilen) {
    const menge = mengen.get(z.lineId) || 0;
    if (menge > 0) zeilen.push({ name: z.name, menge, einzelpreis: z.einzelpreis, betrag: menge * z.einzelpreis });
  }
  if (hbMenge > 0) {
    const h = eingefroren.hb;
    zeilen.push({ hb: true, name: h.name, menge: hbMenge, einzelpreis: h.einzelpreis, betrag: hbMenge * h.einzelpreis });
  }
  return { zeilen, summe: zeilen.reduce((s, z) => s + z.betrag, 0) };
}
