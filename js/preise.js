// Mobile Physio Privat – Preisliste und Berechnung.
// Quelle: GKV-Preisliste Physiotherapie ab 01.01.2026 (Vergütung für 1 Einheit).
// Beträge in Cent. Faktor in Zehnteln (10 = 1,0 … 20 = 2,0).

export const STANDARD_PREISE = [
  { id: "kg",      pos: "X0501", name: "Allgemeine Krankengymnastik (KG), Einzelbehandlung", gkv: 2963 },
  { id: "zns_bob", pos: "X0710", name: "KG-ZNS Erwachsene nach Bobath", gkv: 4706 },
  { id: "zns_voj", pos: "X0711", name: "KG-ZNS Erwachsene nach Vojta", gkv: 4706 },
  { id: "zns_pnf", pos: "X0712", name: "KG-ZNS Erwachsene, PNF", gkv: 4706 },
  { id: "znsk_bob", pos: "X0708", name: "KG-ZNS Kinder nach Bobath", gkv: 5883 },
  { id: "znsk_voj", pos: "X0709", name: "KG-ZNS Kinder nach Vojta", gkv: 5883 },
  { id: "mt",      pos: "X1201", name: "Manuelle Therapie (MT)", gkv: 3559 },
  { id: "mld30",   pos: "X0205", name: "Manuelle Lymphdrainage 30 Min.", gkv: 3597, wieKg: true },
  { id: "mld45",   pos: "X0201", name: "Manuelle Lymphdrainage 45 Min.", gkv: 5394, wieKg: true },
  { id: "mld60",   pos: "X0202", name: "Manuelle Lymphdrainage 60 Min.", gkv: 7194, wieKg: true },
  { id: "kompr",   pos: "X0204", name: "Kompressionsbandagierung einer Extremität", gkv: 2292 },
  { id: "kmt",     pos: "X0106", name: "Klassische Massagetherapie (KMT)", gkv: 2163 },
  { id: "fango",   pos: "X1501", name: "Warmpackung (Fango)", gkv: 1616 },
  { id: "rolle",   pos: "X1530", name: "Heiße Rolle", gkv: 1347 },
  { id: "luft",    pos: "X1517", name: "Wärmetherapie Heißluft", gkv: 743 },
  { id: "kaelte",  pos: "X1534", name: "Kältetherapie", gkv: 1195 },
  { id: "hb",      pos: "X9950", name: "Hausbesuch inkl. Wegegeld (Einsatzpauschale)", gkv: 2278, hausbesuch: true },
  { id: "hbse",    pos: "X9951", name: "Hausbesuch in sozialer Einrichtung inkl. Wegegeld, je Patient", gkv: 1309, hausbesuch: true },
];

export const FAKTOREN = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

export function euro(cent) {
  return (cent / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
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

// GKV-Basis einer Position (MLD = KG).
export function gkvBasis(preise, id) {
  const p = preisPosition(preise, id);
  if (!p) return 0;
  if (p.wieKg) {
    const kg = preisPosition(preise, "kg");
    return kg ? kg.gkv : 0;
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
  const zeilen = (rezept.zeilen || []).filter((z) => preisPosition(preise, z.preisId)).map((z) => {
    const p = preisPosition(preise, z.preisId);
    const einzelpreis = malFaktor(gkvBasis(preise, z.preisId), f);
    const einheiten = Number(z.einheiten) || 0;
    const anzahl = Number(z.anzahl) || 0;
    const menge = einheiten * anzahl;
    return { lineId: z.lineId, preisId: z.preisId, pos: p.pos, name: p.name, einheiten, anzahl, einzelpreis, menge, betrag: einzelpreis * menge };
  });
  let hb = null;
  if (rezept.hausbesuch && rezept.hausbesuch !== "kein") {
    const p = preisPosition(preise, rezept.hausbesuch);
    if (p) {
      const einzelpreis = einstellungen.faktorHausbesuch ? malFaktor(p.gkv, f) : p.gkv;
      const menge = Number(rezept.termine) || 0;
      hb = { preisId: p.id, pos: p.pos, name: p.name, einzelpreis, menge, betrag: einzelpreis * menge };
    }
  }
  const proTermin = zeilen.reduce((s, z) => s + z.einzelpreis * z.einheiten, 0) + (hb ? hb.einzelpreis : 0);
  const gesamt = zeilen.reduce((s, z) => s + z.betrag, 0) + (hb ? hb.betrag : 0);
  return { faktor: f, faktorHausbesuch: !!einstellungen.faktorHausbesuch, zeilen, hb, proTermin, gesamt };
}

// Fingerabdruck der preisrelevanten Rezeptangaben. Ändert er sich nach der
// Unterschrift, muss der Kostenvoranschlag neu unterschrieben werden.
export function preisFingerabdruck(rezept) {
  return JSON.stringify({
    f: rezept.faktor || 10,
    hb: rezept.hausbesuch || "kein",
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
    if (menge > 0) zeilen.push({ pos: z.pos, name: z.name, menge, einzelpreis: z.einzelpreis, betrag: menge * z.einzelpreis });
  }
  if (hbMenge > 0) {
    const h = eingefroren.hb;
    zeilen.push({ pos: h.pos, name: h.name, menge: hbMenge, einzelpreis: h.einzelpreis, betrag: hbMenge * h.einzelpreis });
  }
  return { zeilen, summe: zeilen.reduce((s, z) => s + z.betrag, 0) };
}
