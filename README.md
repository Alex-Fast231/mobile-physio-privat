# Mobile Physio Privat

Web-App für die mobile Privatpraxis: Patient → Rezept → Kostenvoranschlag (Unterschrift am Handy) → Doku → Rechnung.

- Reines HTML/CSS/JavaScript, keine Bibliotheken, kein Server.
- Daten nur auf dem Gerät (IndexedDB), verschlüsselt mit PIN (PBKDF2-SHA256, 600.000 Runden + AES-GCM 256).
- Sperre nach 10 Minuten im Hintergrund, nach 5 Fehlversuchen Wartezeit.
- Läuft nach dem ersten Öffnen komplett offline (Service Worker, Cache `mpp-v10`). Neue Version: Hinweis „neu laden“.
- Backup als verschlüsselte Datei (`.mpp`), lässt sich nur mit der PIN öffnen, die beim Speichern galt.
- Preise: GKV-Preisliste Physiotherapie ab 01.01.2026, in den Einstellungen änderbar.

## Dateien

| Datei | Zweck |
| --- | --- |
| `index.html` | Einstieg |
| `js/app.js` | Ansichten und Ablauf |
| `js/krypto.js` | Verschlüsselung |
| `js/speicher.js` | IndexedDB |
| `js/preise.js` | Preisliste, Faktor, Berechnung |
| `js/dokumente.js` | Kostenvoranschlag und Rechnung (A4) |
| `js/unterschrift.js` | Unterschriftsfeld |
| `js/fahrten.js` | Fahrten: Orte, gemerkte Strecken, Fahrtenliste (PDF/CSV) |
| `js/steuer.js` | Steuervorbereitung (Einnahmen/Ausgaben, CSV, Jahresübersicht) |
| `css/app.css`, `css/druck.css` | Bildschirm und Druck |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline-Betrieb, App-Symbol |

## Veröffentlichen mit GitHub Pages

1. Auf github.com ein neues Repository anlegen (z. B. `mobile-physio-privat`), "Public" (für kostenloses GitHub Pages nötig; es liegen keine Patientendaten im Repo).
2. "uploading an existing file" anklicken, den **Inhalt** der ZIP (nicht den Ordner) hineinziehen, "Commit changes".
3. Settings → Pages → Source "Deploy from a branch", Branch `main`, Ordner `/ (root)`, Save.
4. Nach 1–2 Minuten ist die App unter `https://<benutzername>.github.io/mobile-physio-privat/` erreichbar.
5. Am Handy in Chrome öffnen → Menü ⋮ → "Zum Startbildschirm hinzufügen".

## Update einspielen

1. Im Repo alle Dateien durch die aus der neuen ZIP ersetzen (Upload überschreibt gleichnamige Dateien).
2. Tablet einmal **im WLAN** öffnen, kurz warten: Oben erscheint „Neue Version verfügbar – neu laden“. Antippen, PIN eingeben.
3. In den Einstellungen unter „App“ prüfen: Version und „Offline bereit“.

Für Entwickler: Bei jeder neuen Version in `sw.js` `VERSION` und `CACHE` hochzählen und neue Dateien in `DATEIEN` eintragen.
