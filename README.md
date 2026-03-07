# 💰 FestgeldOptimizer

**Beste Festgeld-Strategie in Sekunden finden** – kostenlose React-App zur Optimierung von Festgeldanlagen mit Steuerberechnung, Zinseszins-Simulation und Liquiditätsplanung.

![React](https://img.shields.io/badge/React-18-61DAFB?logo=react) ![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite) ![License](https://img.shields.io/badge/License-MIT-green) ![No dependencies](https://img.shields.io/badge/Chart-kein%20Plotly%2C%20natives%20SVG-lightgrey)

---

## 📸 Impressionen

| Startseite | Ergebnisse |
|:---:|:---:|
| ![Startseite](pics/start.jpg) | ![Ergebnisse](pics/compare.jpg) |

| Graph | Hilfestellung |
|:---:|:---:|
| ![Graph](pics/graph.jpg) | ![Hilfestellung](pics/help.jpg) |



## Features

- **5 Strategien im Vergleich** – 1J-Rollen, Treppenstrategie (1-2-3J, 2-4-6J), Gesamtlaufzeit-Festgeld und dynamisches Optimum
- **Liquiditäts-Optimum** – findet automatisch die beste asymmetrische 3-Tranchen-Sequenz, die jedes Jahr mindestens eine Auszahlung garantiert
- **Freie Stückelung** – eigene Tranchen und Laufzeit-Sequenzen selbst definieren, App rechnet Endkapital und zeigt Auszahlungskalender
- **Korrekte Steuerberechnung** – Abgeltungsteuer 26,375% mit individuellem Sparerpauschbetrag, Freibetrag wird jahresübergreifend verfolgt
- **Inflationsbereinigung** – realer Ertrag nach Kaufkraftverlust
- **Break-Even-Analyse** – zeigt für jede Laufzeit ob sich die längere Bindung lohnt, mit Handlungsempfehlung
- **EZB-Marktdurchschnitt** – lädt aktuelle Ø-Zinssätze deutscher Banken direkt von der EZB MIR-Statistik (live API)
- **Interaktiver SVG-Chart** – Vermögensentwicklung aller Strategien mit Hover-Tooltip, keine externen Abhängigkeiten
- **CSV-Export** – alle Ergebnisse als Excel-kompatible CSV-Datei

---

## Screenshots

> App lädt beim ersten Aufruf mit Demo-Button, danach bleiben Eingaben persistent per localStorage.

---

## Rechenlogik

Die App unterscheidet korrekt zwischen zwei Zinsmodellen:

| Modell | Beschreibung |
|---|---|
| **Mehrjähriges Festgeld** | Einfacher Zins: `Kapital × Zinssatz × Jahre`, Zins einmalig am Laufzeitende |
| **Rollen (1J, 2J, …)** | Nach jeder Periode wird Kapital + Nettozins neu angelegt → echter Zinseszins nach Steuer |

Die Steuer wird **pro Periode** berechnet, der Freibetrag nur einmal im gesamten Anlagezeitraum verbraucht.

---

## Installation

```bash
# 1. Vite-Projekt erstellen
npm create vite@latest festgeld-optimizer -- --template react
cd festgeld-optimizer

# 2. Abhängigkeiten installieren
npm install

# 3. App-Datei ersetzen
cp festgeld-optimizer.jsx src/App.jsx

# 4. Starten
npm run dev
```

Öffne [http://localhost:5173](http://localhost:5173) im Browser.

---

## Deployment (Vercel)

```bash
git init
git add .
git commit -m "init"
git remote add origin https://github.com/DEIN-USER/festgeld-optimizer.git
git push -u origin main
```

Danach auf [vercel.com](https://vercel.com) das Repository importieren – Vite wird automatisch erkannt, keine weitere Konfiguration nötig. Kostenlos im Hobby-Plan.

---

## Projektstruktur

```
src/
└── App.jsx          # Gesamte App (Berechnungs-Engine + UI in einer Datei)
```

Die App ist bewusst als Single-File-Komponente gehalten und hat **keine externen UI- oder Chart-Abhängigkeiten** – nur React.

---

## Strategien im Detail

| ID | Name | Beschreibung |
|---|---|---|
| S1 | 1J-Rollen | Kapital jährlich neu anlegen, maximale Flexibilität |
| S2 | 1-2-3J Treppe | Kapital gleichmäßig auf 1, 2 und 3 Jahre aufteilen |
| S3 | NJ Festgeld | Gesamtes Kapital für die volle Anlagedauer festlegen |
| S4 | 2-4-6J Treppe | Kapital auf längere Laufzeiten aufteilen |
| S5 | Dynamisches Optimum | Testet alle Einzellaufzeiten und 50/50-Kombinationen |
| S6 | Liquiditäts-Optimum | Beste asymmetrische 3-Tranchen-Sequenz mit jährlicher Auszahlung |

---

## EZB-Datenquelle

Beim Klick auf „Ø Marktdurchschnitt laden" werden aktuelle Daten von der offiziellen EZB MIR-Statistik geladen:

```
https://data-api.ecb.europa.eu/service/data/MIR/
MIR.M.DE.B.L22.[F|G|H].R.A.2250.EUR.N
```

- `F` = Laufzeit bis 1 Jahr
- `G` = Laufzeit 1–2 Jahre  
- `H` = Laufzeit über 2 Jahre

Bei Nicht-Erreichbarkeit greift ein Fallback auf zuletzt bekannte Werte.

---

## Hinweise

- Alle Berechnungen ohne Gewähr
- Abgeltungsteuer 26,375% (inkl. Solidaritätszuschlag), **ohne** Kirchensteuer
- Mehrjährige Festgelder: einfacher Zins, Auszahlung am Laufzeitende
- Keine Anlageberatung – die App dient ausschließlich zur Orientierung

---

## Lizenz

MIT
