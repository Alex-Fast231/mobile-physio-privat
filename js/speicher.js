// Mobile Physio Privat – IndexedDB. Zwei Einträge im Store "kv":
//   "tresor" = verschlüsselter Datenstand (Umschlag aus krypto.js)
//   "meta"   = unkritische Angaben (Fehlversuche, Sperrzeit), keine Patientendaten

const DB_NAME = "mobile-physio-privat";
const STORE = "kv";
let dbPromise = null;

function oeffnen() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export async function lesen(schluessel) {
  const db = await oeffnen();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get(schluessel);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function schreiben(schluessel, wert) {
  const db = await oeffnen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(wert, schluessel);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function dauerhaftAnfordern() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch (e) { /* egal */ }
}
