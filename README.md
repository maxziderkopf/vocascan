# VocaScan

**Vokabelliste fotografieren → automatisch erkennen → prüfen → sofort lernen.**

Kein manuelles Abtippen mehr. Die App macht aus einem Foto deiner Vokabelliste in
unter einer Minute ein fertiges Lernset mit Spaced-Repetition-Training.

---

## 1. Schnellstart auf dem Handy

Der schnellste Weg zu einer echten, installierbaren App auf dem Smartphone —
kostenlos, ohne Store, ohne Konto.

```bash
npm install
npm run build
```

Danach liegt die fertige App im Ordner `dist/`.

**Auf dem Handy installieren (empfohlen, ~2 Minuten):**

1. Öffne <https://app.netlify.com/drop> am PC.
2. Ziehe den kompletten Ordner `dist` in das Browserfenster.
3. Du bekommst sofort eine HTTPS-Adresse wie `https://zufallsname.netlify.app`.
4. Diese Adresse auf dem Handy öffnen.
5. **Android/Chrome:** Menü (⋮) → *App installieren*.
   **iPhone/Safari:** Teilen-Symbol → *Zum Home-Bildschirm*.

Danach liegt VocaScan als Icon auf dem Homescreen, startet im Vollbild ohne
Browserleiste und funktioniert offline.

> **Warum Hosting statt direkt vom PC?** Kamera-Zugriff über den Datei-Dialog
> geht auch ohne HTTPS – aber Offline-Betrieb und „Zum Homescreen hinzufügen"
> verlangen eine sichere Verbindung. Jede andere kostenlose Variante geht
> genauso: GitHub Pages, Cloudflare Pages, Vercel.
> Bei Unterordner-Hosting (z. B. `user.github.io/vocascan/`) zusätzlich
> `base: '/vocascan/'` in `vite.config.ts` setzen.

**Nur schnell testen (ohne Installation):**

```bash
npm run dev
```

Vite zeigt eine Netzwerkadresse wie `http://192.168.1.42:5173`. Handy ins
gleiche WLAN, Adresse im Browser öffnen. Scannen und Lernen funktionieren –
Offline-Modus und Homescreen-Installation aber nicht (kein HTTPS).

---

## 2. Tech-Stack und warum

| Baustein | Wahl | Begründung |
|---|---|---|
| App-Typ | **PWA** (installierbare Web-App) | Läuft mit *einem* Codestand auf Android **und** iOS, ohne Store, ohne Signaturzertifikat, ohne Xcode/Android Studio. Du kannst sie heute installieren. |
| UI | React 19 + TypeScript + Vite | Schnell, typsicher, winziges Bundle (84 KB gzip). |
| OCR | **Tesseract.js 6** (WebAssembly) | Läuft komplett auf dem Gerät, kostenlos, ohne Serverkosten, ohne Datenweitergabe. |
| Struktur­erkennung | Eigener Layout-Parser | Nutzt die Wortkoordinaten des OCR, erkennt Spalten/Trennzeichen/Wechselzeilen. |
| KI (optional) | Claude API | Nur zuschaltbar, für schwierige Layouts. Standard ist **aus**. |
| Speicher | IndexedDB | Lokal, offline, unbegrenzt genug für zehntausende Vokabeln, kostenlos. |
| Lernalgorithmus | Eigene SM-2-Variante | Siehe Abschnitt 6. |

**Warum nicht Flutter oder React Native?** Beide wären für einen Store-Release
sinnvoll. Für einen testbaren Prototyp sind sie schlechter: Du bräuchtest
Android Studio bzw. einen Mac mit Xcode, Signaturschlüssel und einen
Build-Vorgang von 10+ Minuten pro Änderung — und könntest das Ergebnis nicht
einfach per Link auf dein Handy holen. Die fachliche Logik (`src/ocr/`,
`src/srs/`, `src/lib/db.ts`) ist bewusst UI-frei gehalten und ließe sich später
nach Dart oder React Native portieren.

---

## 3. Architektur

```
src/
├── ocr/                  Die komplette Erkennungs-Pipeline (UI-frei)
│   ├── imagePrep.ts      Skalieren, Graustufen, Entzerren, Binarisieren, Qualitätsmessung
│   ├── recognize.ts      Tesseract-Anbindung, liefert Zeilen mit Wortkoordinaten
│   ├── parser.ts         Layout-Erkennung → Vokabelpaare + Konfidenz
│   ├── languages.ts      Sprachprofile + automatische Spracherkennung
│   └── ai.ts             Optionale Strukturierung über die Claude API
├── srs/scheduler.ts      Spaced Repetition, Warteschlange, Fortschrittsberechnung
├── lib/
│   ├── db.ts             IndexedDB-Zugriff
│   ├── store.ts          Zentraler Zustand + Persistenz
│   └── util.ts           Antwortvergleich, Zeitformate, Zufall
├── screens/              Home, Scan, Review, Sets, SetDetail, Learn, Progress, Settings
├── components/ui.tsx     Wiederverwendete Bausteine
└── dev/selftest.ts       Automatischer Pipeline-Test (nur im Dev-Modus)
```

**Der Datenfluss eines Scans:**

```
Foto (File)
  └─ prepareImage()      Größe normalisieren · Graustufen · Schräglage messen und
     │                   korrigieren · adaptive Schwelle gegen Schatten
     │                   → zusätzlich: Schärfe- und Kontrastwarnungen
  └─ recognize()         Tesseract → Zeilen mit Wort-Bounding-Boxen
  └─ parseVocabulary()   Layout erkennen → Paare + Konfidenz + Warnungen
  └─ [optional] structureWithAi()   Claude korrigiert/strukturiert
  └─ Prüfansicht         Nutzer korrigiert → "Lernset erstellen"
  └─ IndexedDB
```

---

## 4. Wie die Vokabel-Erkennung funktioniert

Die App verlässt sich nicht auf ein einziges Verfahren, sondern probiert vier —
in absteigender Verlässlichkeit. Das erkannte Verfahren wird in der Prüfansicht
angezeigt.

1. **Spalten, gleiche Zeile** — In jeder Textzeile gibt es einen auffällig
   großen Wortabstand, und dieser liegt bei vielen Zeilen an derselben
   x-Position. Das ist die Spaltengrenze.
2. **Spaltenbänder** — Die OCR-Engine hat die Spalten als getrennte Blöcke
   geliefert. Dann sucht die App eine senkrechte „weiße Gasse", die keine Zeile
   berührt, und ordnet linke und rechte Zeilen über ihre Höhe einander zu.
   Ein systematischer Höhenversatz (Restschräglage, Handschrift) wird dabei
   herausgerechnet, und die Zuordnung läuft wie ein Reißverschluss — eine
   überzählige Zeile verschiebt nicht die ganze Liste.
3. **Trennzeichen** — `–`, `-`, `=`, `:`, `|`, `→`, Tabulator oder ein großer
   Abstand. Die App wählt das Zeichen, das in den meisten Zeilen sauber trennt.
4. **Abwechselnde Zeilen** — Begriff oben, Übersetzung darunter. Absätze werden
   über Zeilenabstände erkannt. Dieses Verfahren ist am unsichersten und wird
   deshalb mit einer Warnung versehen.

**Farbige Zeilen überspringen.** Auf vielen Vokabelseiten stehen Beispielsätze
und Merkkästen in einer anderen Farbe – meist blau. Die App misst im
Originalfoto die Schriftfarbe jeder Zeile (Sättigung im HSV-Raum, gemessen nur
an den Schriftpixeln) und entfernt farbige Zeilen **vor** der Paarbildung.
Das ist der entscheidende Punkt: Würde man sie erst danach ausblenden, hätte ein
blauer Beispielsatz die Vokabel darüber schon verunreinigt oder wäre selbst zu
einem Scheinpaar zerlegt worden. Der Schalter sitzt direkt in der Prüfansicht
und in den Einstellungen; beide Varianten werden vorab berechnet, das Umschalten
geht also ohne erneutes Scannen.

**Zwei Durchgänge, wenn nötig.** Der erste Durchgang läuft auf dem
Schwarz-Weiß-Bild. Ist das Ergebnis unsicher, startet automatisch ein zweiter
auf kontrastnormalisierten Graustufen – gut bei dünner oder blasser Schrift –
und das bessere Ergebnis gewinnt. Bei eindeutigen Fotos kostet das keine Zeit.

Zusätzlich:

* Nummerierungen (`1.`, `12)`) und Aufzählungszeichen werden entfernt.
* Grammatikangaben in Klammern (`(f.)`, `(unregelmäßig)`) landen im Feld
  *Notiz* statt im Begriff.
* Eine Kopfzeile mit Sprachnamen (`English | Deutsch`) wird erkannt, entfernt
  und für die Sprachzuordnung genutzt.
* Hochkant-Artefakte am Blattrand (Schatten, Heftrand) werden aussortiert.
* Die Sprache wird über Funktionswörter, sprachtypische Zeichen und
  Wortendungen bestimmt — für beide Spalten getrennt, aber gemeinsam bewertet,
  damit nicht beiden dieselbe Sprache zugewiesen wird.

**Nachvollziehbarkeit statt Vertrauensvorschuss.** Zu jedem erkannten Eintrag
zeigt die Prüfansicht den **echten Bildausschnitt aus deinem Foto** direkt über
den Eingabefeldern. Man sieht also nebeneinander, was auf dem Blatt steht und
was die App daraus gemacht hat – Lesefehler fallen dadurch sofort auf, statt
erst beim Lernen. Dazu steht bei jedem Eintrag, wie sicher die Erkennung war
(z. B. „96 % sicher").

**Umgang mit schlechten Fotos.** Jeder Eintrag bekommt eine Konfidenz aus
OCR-Sicherheit und Verlässlichkeit des Layout-Verfahrens. Alles Unsichere wird
in der Prüfansicht farbig markiert, nach oben sortiert und mit dem Grund
versehen („Texterkennung unsicher", „Verdächtige Zeichen erkannt", „Sehr kurzer
Eintrag"). Bei unscharfen, kontrastarmen oder schrägen Fotos erscheint
zusätzlich ein Hinweis über dem Ergebnis. Es wird **nie** stillschweigend etwas
übernommen.

---

## 5. Testergebnisse

Die App bringt einen automatischen Pipeline-Test mit. Er erzeugt synthetische
„Fotos" mit Schräglage, Schattenverlauf und Sensorrauschen und schickt sie durch
die komplette Kette.

```bash
npm run dev
# Im Browser die Konsole öffnen:
await __vocascanSelfTest(['deu','eng','fra','spa'])
```

Ergebnis des letzten Laufs:

| Testfall | Verfahren | Erkannt | Exakt richtig | Schräglage |
|---|---|---|---|---|
| Zwei Spalten (Tabelle), 2,5° schräg, Schatten | `columns` | 8/8 | 8/8 | 2,5° erkannt |
| Gedankenstrich-Liste mit Nummerierung, −1,5° | `separator` | 6/6 | 6/6 | −1,5° erkannt |
| Zwei Spalten, versetzte Zeilen, −3°, Schatten | `columns` | 6/6 | 6/6 | −3,0° erkannt |
| Abwechselnde Zeilen | `alternating` | 4/4 | 4/4 | — |

**24 von 24 Vokabeln exakt.** Layout und Schräglage in allen Fällen richtig
bestimmt, Spracherkennung ebenfalls (en→de, en→es, fr→de). Weil die Testbilder
zufälliges Sensorrauschen enthalten, schwankt das Ergebnis zwischen Läufen
leicht (typisch 23–24 von 24); ein Ausrutscher sieht dann z. B. so aus, dass an
ein Wort ein Zeichen angehängt wird — genau der Fall, den die Prüfansicht
abfangen soll.

Weitere Testbefehle:

```js
await __vocascanDebug(0)   // Rohdaten eines Testfalls inkl. Zeilenkoordinaten
await __vocascanSeed()     // Beispiel-Lernset anlegen, um Lernmodi zu testen
```

---

## 5b. Ordner und Sprachfilter

Lernsets lassen sich in **benannte Ordner** einsortieren – etwa „Englisch
Klassenarbeit 12.03." oder „Spanisch Unit 4". Der Ordner wird direkt beim
Erstellen eines Lernsets nach dem Scan gewählt (oder dort neu angelegt) und
lässt sich später unter *Set verwalten → Ordner* jederzeit ändern.

In der Lernset-Übersicht sind die Sets nach Ordnern gruppiert; darüber filtert
ein **Sprachfilter** auf einzelne Sprachen. Ordner lassen sich umbenennen und
löschen – beim Löschen bleiben die Lernsets erhalten und rutschen zurück nach
„Nicht einsortiert". Ein Ordner ist eine Schublade, kein Besitzer.

## 6. Spaced Repetition

Angelehnt an die bekannten Prinzipien (Lernschritte in Minuten, danach wachsende
Intervalle mit Leichtigkeitsfaktor), eigenständig implementiert in
`src/srs/scheduler.ts`.

* **Lernschritte:** 1 min → 10 min → 1 Tag → 3 Tage → Intervall × Leichtigkeit
  (gedeckelt bei ~6 Monaten).
* **Leichtigkeitsfaktor** 1,3–2,8. Steigt bei sicheren Antworten, fällt bei
  Fehlern. Schwierige Vokabeln kommen dadurch dauerhaft häufiger.
* **Innerhalb einer Runde:** Falsch beantwortete Vokabeln kommen nach wenigen
  Karten erneut. Dabei gilt eine wichtige Regel — vor der Wiedervorlage müssen
  bis zu drei **noch nicht gezeigte** Karten liegen. Ohne sie würden bei vielen
  Fehlern immer dieselben paar Vokabeln im Kreis laufen und der Rest des
  Lernsets nie drankommen.
* **Statusableitung:** `Neu` → `Am Lernen` → `Gelernt`; `Schwierig` ab drei
  Rückfällen oder unter 50 % Trefferquote.

**Vier Lernmodi:** Schreiben · Multiple Choice · Karteikarten (mit
Selbstbewertung ❌/🤔/✅) · Übersetzung (rückwärts).

Bei der Bewertung von Tippantworten sind wahlweise Groß-/Kleinschreibung,
Akzente, Artikel und ein Tippfehler erlaubt; mehrere gültige Antworten
(`Haus, Gebäude`) werden akzeptiert.

---

## 7. Datenschutz

* **Fotos werden nie gespeichert.** Sie existieren nur im Arbeitsspeicher,
  solange der Scan läuft.
* **Ohne die KI-Option verlässt kein einziges Byte dein Gerät.** Texterkennung
  läuft als WebAssembly im Browser.
* **Lernsets und Fortschritt** liegen ausschließlich in der IndexedDB deines
  Browsers. Kein Server, keine Konten, kein Tracking, keine Werbung.
* **Einzige Netzverbindung im Normalbetrieb:** Beim allerersten Scan lädt
  Tesseract.js die Sprachmodelle (je ca. 2–5 MB) von einem CDN. Danach sind sie
  gecacht und die Erkennung läuft offline. Die App weist im Scan-Bildschirm
  darauf hin.

**Wenn du die KI-Option einschaltest**, gilt zusätzlich:

| Frage | Antwort |
|---|---|
| Welche API? | Anthropic Claude API, `api.anthropic.com` |
| Was wird übertragen? | Das aufbereitete Foto (JPEG, max. 1600 px) und der lokal erkannte Rohtext |
| Warum? | Damit Claude die Vokabelpaare bei schwierigen Layouts korrekt bildet |
| Wo liegt der Schlüssel? | Nur lokal in der IndexedDB deines Geräts |
| Kosten? | Ja — **kein kostenloses Kontingent**, ca. 1–5 Cent pro Scan je nach Modell |
| Speichert Anthropic die Bilder? | Nicht für Training; für Details gilt die Anthropic-Datenschutzerklärung |

Der API-Schlüssel wird direkt aus dem Browser verwendet. Das ist hier
vertretbar, weil es *dein eigener* Schlüssel auf *deinem eigenen* Gerät ist —
gib die App aber nicht mit hinterlegtem Schlüssel an andere weiter.

---

## 8. Kosten

Die Standardkonfiguration ist **dauerhaft kostenlos** — kein Server, keine
Datenbank, kein Konto, keine API.

| Baustein | Gewählt (0 €) | Bezahlte Alternativen zum Vergleich |
|---|---|---|
| **OCR** | Tesseract.js, lokal, unbegrenzt | Google Cloud Vision: 1.000 Bilder/Monat gratis, danach ~1,50 $/1.000 · Azure Read: 5.000/Monat im Gratis-Tarif |
| **KI** | aus | Claude Haiku 4.5 ≈ 1 ct/Scan · Claude Sonnet 5 ≈ 2–3 ct · Claude Opus 5 ≈ 4–5 ct. Google Gemini bietet als einziger Anbieter ein nennenswertes kostenloses Kontingent |
| **Datenbank** | IndexedDB (lokal) | Firebase Firestore / Supabase: Gratis-Tarife reichen für Schulnutzung, brauchen aber ein Konto |
| **Authentifizierung** | keine | Firebase Auth gratis bis 50.000 Nutzer/Monat — für eine reine Einzelgeräte-App unnötig |
| **Hosting** | Netlify Drop / GitHub Pages / Cloudflare Pages | alle mit ausreichendem Gratis-Tarif für statische Seiten |

**Empfehlung für den Schulalltag:** KI aus lassen. Die lokale Erkennung schafft
saubere Vokabellisten zuverlässig. Die KI lohnt sich für schwierige Fälle —
verschachtelte Layouts, Handschrift, mehrere Spalten gleichzeitig.

---

## 9. KI-Option einrichten (optional)

1. API-Schlüssel unter <https://console.anthropic.com> erzeugen (`sk-ant-…`).
2. In der App: **Mehr → KI-Unterstützung → Claude API verwenden** einschalten.
3. Schlüssel einfügen, Modell wählen (Haiku = günstigste Option).

Die App bleibt auch dann voll funktionsfähig, wenn der Aufruf scheitert: Bei
fehlendem Netz, ungültigem Schlüssel oder API-Fehler wird automatisch das lokale
Ergebnis angezeigt, mit einem Hinweis warum. Liefert die KI deutlich weniger
Einträge als die lokale Erkennung, gewinnt ebenfalls das lokale Ergebnis.

---

## 10. Eine neue Sprache hinzufügen

1. Sprachcode in `src/types.ts` bei `LangCode` ergänzen.
2. Profil in `src/ocr/languages.ts` bei `LANGUAGES` eintragen: Tesseract-Code,
   ~12 häufige Funktionswörter, sprachtypische Zeichen, typische Wortendungen.
3. Fertig — Erkennung, Auswahllisten und Anzeige ziehen sich alles daraus.

---

## 11. Grenzen und nächste Schritte

Ehrlich benannt, damit klar ist, was der Prototyp kann und was nicht:

* **Handschrift** erkennt Tesseract nur eingeschränkt. Sauber gedruckte Blätter
  funktionieren sehr gut, Handschrift ist der Fall für die KI-Option.
* **Die Farberkennung braucht echten Farbunterschied.** Dunkelgraue oder sehr
  blasse Schrift wird als „schwarz" gewertet. Kräftiges Blau, Rot oder Grün
  erkennt sie zuverlässig; sehr helles Pastell eher nicht.
* **Mehr als zwei Spalten** werden aktuell auf die deutlichste Trennung
  reduziert. Drei- und mehrspaltige Layouts sind noch nicht abgedeckt.
* **Kein Geräte-Abgleich.** Lernsets liegen nur lokal. Ein Export/Import als
  JSON- oder CSV-Datei wäre der nächste sinnvolle Schritt.
* **Keine Audioausgabe.** Aussprache über die Web-Speech-API wäre leicht
  nachrüstbar.
* **Abgebrochene Lernrunden** zählen nicht in die Gesamtstatistik (die
  Einzelvokabeln werden aber sofort gespeichert).

---

## Befehle

```bash
npm run dev          # Entwicklungsserver, auch im WLAN erreichbar
npm run build        # Produktions-Build nach dist/
npm run preview      # Build lokal testen (inkl. Service Worker)
npm run typecheck    # TypeScript prüfen
npm run icons        # App-Icons neu erzeugen
```
