# Abi-Shop

Kleiner, sicherer Online-Shop für einen Abiturjahrgang. Der Ablauf ist bewusst genau einer:

```
Bestellen  →  Bezahlen  →  Sammelbestellung  →  Ausgabe in der Schule
```

Schüler bestellen Abipullis, Shirts, Zeitungen und Ähnliches, zahlen sofort online, und
nach Lieferung werden die Artikel an einem zentralen Ausgabepunkt verteilt. Es gibt keinen
Versand an Einzelpersonen und keine Schüler-Accounts.

Ausgelegt auf etwa 160–300 Bestellungen. Das läuft in einem einzigen Container.

---

## Inhalt

- [Was drin ist](#was-drin-ist)
- [Technik](#technik)
- [Schnellstart mit Docker](#schnellstart-mit-docker)
- [Lokale Entwicklung](#lokale-entwicklung)
- [Environment Variables](#environment-variables)
- [Datenbank und Migrationen](#datenbank-und-migrationen)
- [Stripe einrichten](#stripe-einrichten)
- [Stripe-Webhooks](#stripe-webhooks)
- [E-Mail einrichten](#e-mail-einrichten)
- [Admin anlegen](#admin-anlegen)
- [Ausgabe am iPad](#ausgabe-am-ipad)
- [Tanzkurs](#tanzkurs)
- [Tests](#tests)
- [Deployment](#deployment)
- [Fehlersuche](#fehlersuche)
- [Backups](#backups)
- [Monitoring und Logs](#monitoring-und-logs)
- [Vor dem Livegang](#vor-dem-livegang)

---

## Was drin ist

**Shop** – Produktübersicht, Produktdetails mit beliebigen Varianten (Farbe, Größe,
freie Bezeichnung), Warenkorb, Kasse, Bestellseite mit Statusanzeige, mobil optimiert.

**Zahlung** – Stripe Checkout. PayPal und weitere Zahlarten kommen automatisch dazu, sobald
sie im Stripe-Dashboard für das Konto freigeschaltet sind. Es werden keinerlei Zahlungsdaten
in dieser Anwendung gespeichert.

**Admin** – Bestellübersicht mit Suche und Filtern, Bestelldetails, Produkt- und
Variantenpflege inklusive Bild-Upload, Statistiken, Benutzerverwaltung, Protokoll,
Bestellzeitraum und Rechtstexte.

**Sammelbestellung** – automatische Aggregation aller bezahlten Positionen je Variante,
Export als CSV und XLSX, zusätzlich ein Detailexport je Bestellposition.

**Ausgabe** – eigene, für Touch ausgelegte Ansicht unter `/admin/distribution` mit
Namenssuche, Einzelausgabe, Teilausgabe und „Alles ausgeben“.

---

## Technik

| Bereich | Wahl |
|---|---|
| Framework | Next.js 16, App Router, React 19 |
| Sprache | TypeScript im `strict`-Modus |
| Datenbank | MySQL 8 über Prisma 7 |
| Styling | Tailwind CSS 4 |
| Validierung | Zod 4, ausnahmslos serverseitig |
| Zahlung | Stripe Checkout + Webhooks |
| Passwörter | Argon2id |
| Zweiter Faktor | TOTP (RFC 6238) |
| Tests | Vitest 5 |

Die Begründungen für die Architekturentscheidungen – auch für die Abweichungen vom
ursprünglichen Auftrag – stehen in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
Die Sicherheitsmaßnahmen stehen in [`SECURITY.md`](SECURITY.md).

---

## Schnellstart mit Docker

Voraussetzung: Docker mit Compose-Plugin.

```bash
cp .env.example .env
$EDITOR .env                  # mindestens AUTH_SECRET, MYSQL_PASSWORD, APP_URL setzen
docker compose up -d --build
```

`docker compose up` startet drei Dinge in dieser Reihenfolge: die Datenbank, einen
einmaligen Migrationsschritt, und danach die App. Die App startet erst, wenn die
Migrationen erfolgreich durch sind.

Danach:

```bash
docker compose run --rm tools npm run db:seed        # optional: Beispielprodukte
docker compose run --rm -it tools npm run admin:create
```

Der Dienst `tools` nutzt das Builder-Stage des Images, in dem die Entwicklungswerkzeuge
liegen. Das Laufzeit-Image bleibt dadurch schlank, und `docker compose up` startet ihn
nicht mit.

Der Shop läuft dann auf `http://localhost:3000`, die Datenbank ist nur im Compose-Netz
erreichbar.

`AUTH_SECRET` erzeugen:

```bash
openssl rand -base64 48
```

> **HTTPS:** Der Container spricht selbst nur HTTP und bindet auf `127.0.0.1`. Davor gehört
> ein Reverse Proxy (Caddy, Traefik, nginx), der das Zertifikat verwaltet. Siehe
> [Deployment](#deployment).

---

## Lokale Entwicklung

```bash
npm install
cp .env.example .env          # DATABASE_URL und AUTH_SECRET ausfüllen
npm run db:migrate            # Schema anlegen
npm run db:seed               # Beispielprodukte
npm run admin:create          # ersten Admin anlegen
npm run dev
```

Eine Datenbank für die Entwicklung genügt über Docker:

```bash
docker compose up -d db
```

Nützliche Befehle:

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver |
| `npm run build` | Produktionsbuild (erzeugt vorher den Prisma-Client) |
| `npm run typecheck` | TypeScript prüfen |
| `npm run lint` | ESLint |
| `npm test` | alle Tests |
| `npm run test:unit` | nur Tests ohne Datenbank |
| `npm run db:migrate` | Migration erzeugen und anwenden |
| `npm run db:deploy` | Migrationen anwenden (Produktion) |
| `npm run admin:create` | Admin- oder Ausgabe-Konto anlegen |

---

## Environment Variables

Alle Werte stehen mit Erklärung in [`.env.example`](.env.example). Sie werden beim ersten
Zugriff mit Zod geprüft; fehlt etwas, nennt die Fehlermeldung den betroffenen Namen – nie
den Wert.

Die wichtigsten:

| Variable | Pflicht | Bedeutung |
|---|---|---|
| `DATABASE_URL` | immer | MySQL-Verbindung |
| `AUTH_SECRET` | immer | mind. 32 Zeichen, Basis für Sessions und 2FA-Verschlüsselung |
| `APP_URL` | immer | öffentliche Adresse, in Produktion mit `https://` |
| `STRIPE_SECRET_KEY` | Produktion | Stripe Secret Key |
| `STRIPE_WEBHOOK_SECRET` | Produktion | Signing Secret des Webhook-Endpunkts |
| `EMAIL_DRIVER` | Produktion | `resend` oder `smtp` (`console` ist in Produktion unzulässig) |
| `EMAIL_FROM` | bei echtem Versand | Absenderadresse |
| `TRUST_PROXY_HEADERS` | hinter Proxy | nur `true`, wenn ein vertrauenswürdiger Proxy davorsteht |

**Secrets gehören nie in den Code und nie ins Repository.** `.env*` ist in `.gitignore`.
Im Browser landet ausschließlich, was mit `NEXT_PUBLIC_` beginnt – solche Variablen gibt es
in diesem Projekt bewusst keine.

---

## Datenbank und Migrationen

Das Schema steht in [`prisma/schema.prisma`](prisma/schema.prisma). Alle Konsistenzregeln
liegen in der Datenbank, nicht nur im Anwendungscode: Fremdschlüssel, Unique-Constraints,
Indizes und passende Delete-Regeln.

```bash
npm run db:migrate            # Entwicklung: Migration erzeugen und anwenden
npm run db:deploy             # Produktion: vorhandene Migrationen anwenden
npm run db:generate           # Prisma-Client neu erzeugen
```

Zwei Eigenheiten, die bewusst so sind:

* `OrderItem.variantId` hat `onDelete: Restrict`. Eine Variante mit Bestellungen lässt sich
  nicht löschen, nur deaktivieren. Dadurch bleibt die Sammelbestellung dauerhaft auswertbar.
* `color` und `size` sind `NOT NULL DEFAULT ''`. MySQL behandelt `NULL` in Unique-Indizes als
  verschieden; mit Leerstring greift die Eindeutigkeit der Variantenkombination tatsächlich.

**Ziel-Datenbank ist MySQL 8.4** – in CI und auf dem Server. Wer lokal mit MariaDB arbeitet,
merkt manche Unterschiede nicht: MariaDB erlaubt zum Beispiel einen Standardwert an
`TEXT`-Spalten, MySQL lehnt ihn ab (Fehler 1101). Für Freitextfelder mit Standardwert deshalb
`@db.VarChar(n)` statt `@db.Text` nehmen. Ob eine Migration unter MySQL durchläuft, zeigt
verlässlich erst CI – dort läuft der Integrationstest gegen einen echten MySQL-8.4-Container.

---

## Stripe einrichten

1. Konto auf [stripe.com](https://stripe.com) anlegen und verifizieren.
2. **Zahlarten** aktivieren: Dashboard → *Einstellungen → Zahlungsmethoden*. Karte ist
   üblicherweise aktiv; **PayPal** dort zusätzlich aktivieren, sofern für Land und Konto
   verfügbar. Der Shop übergibt bewusst keine feste Liste, damit genau die Methoden
   erscheinen, die freigeschaltet sind.
3. **API-Schlüssel** kopieren: Dashboard → *Entwickler → API-Schlüssel*.
   `STRIPE_SECRET_KEY` setzen. Testschlüssel beginnen mit `sk_test_`, Live mit `sk_live_`.
4. Vor dem Livegang mit Testschlüsseln durchspielen. Stripe stellt Testkarten bereit,
   z. B. `4242 4242 4242 4242` mit beliebigem zukünftigen Datum.

Der Betrag, der bei Stripe belastet wird, stammt immer aus der Datenbank – nie aus dem
Browser. Der Server lädt die Variante, nimmt ihren Preis, rechnet die Summe selbst und legt
den Preis als Snapshot in der Bestellposition ab.

---

## Stripe-Webhooks

Der Webhook ist der Normalweg, auf dem eine Bestellung als bezahlt markiert wird. Die
Rückleitung aus dem Browser zeigt nur an, sie entscheidet nichts. Bleibt ein Webhook aus,
fragt der Server Stripe selbst – siehe [Zahlung oder Bestätigungsmail fehlt](#zahlung-oder-bestätigungsmail-fehlt).

### Produktion

Dashboard → *Entwickler → Webhooks → Endpunkt hinzufügen*:

* URL: `https://DEINE-DOMAIN/api/stripe/webhook`
* Events:
  * `checkout.session.completed`
  * `checkout.session.async_payment_succeeded`
  * `checkout.session.async_payment_failed`
  * `checkout.session.expired`
  * `payment_intent.payment_failed`
  * `charge.refunded`

Anschließend das **Signing Secret** (`whsec_…`) als `STRIPE_WEBHOOK_SECRET` eintragen.
Test- und Live-Modus haben unterschiedliche Secrets.

### Lokal testen

```bash
stripe login
stripe listen --forward-to localhost:3000/api/stripe/webhook
```

`stripe listen` gibt ein eigenes `whsec_…` aus, das lokal in die `.env` gehört.

### Was der Endpunkt garantiert

* Die Signatur wird geprüft, bevor irgendetwas passiert. Ohne gültige Signatur: `400`.
* Stripe stellt Events mindestens einmal zu, also durchaus mehrfach. Jede Event-ID wird als
  Primärschlüssel gespeichert – ein zweiter Zustellversuch läuft in den Unique-Constraint
  und bleibt wirkungslos.
* Statusübergänge sind als bedingte Updates formuliert (z. B. nur aus unbezahlt nach `PAID`). Zwei gleichzeitig
  eintreffende Events können sich nicht überholen.
* Betrag und Währung müssen zur gespeicherten Bestellung passen. Weichen sie ab, wird nichts
  gebucht und der Vorgang laut geloggt.

---

## E-Mail einrichten

Nach bestätigter Zahlung geht automatisch eine Bestellbestätigung raus: Bestellnummer, Name,
Artikel mit Varianten und Mengen, Preise, Gesamtbetrag, Zahlungsstatus und der Hinweis zur
Ausgabe.

Drei Treiber stehen zur Wahl:

| `EMAIL_DRIVER` | Wofür |
|---|---|
| `console` | Entwicklung – die Mail landet nur im Serverlog. In Produktion abgelehnt. |
| `resend` | [Resend](https://resend.com), nur `RESEND_API_KEY` nötig |
| `smtp` | eigener Mailserver, etwa der der Schule |

In beiden echten Fällen muss die Absenderdomain beim Dienst verifiziert sein (SPF, DKIM),
sonst landen die Mails im Spam.

Ein fehlgeschlagener Mailversand rollt niemals eine Zahlung zurück – er wird geloggt, und
`confirmationEmailSentAt` verhindert doppelte Mails bei erneut zugestellten Webhooks.

---

## Admin anlegen

```bash
npm run admin:create
# oder mit Docker:
docker compose run --rm -it tools npm run admin:create
```

Das Skript fragt E-Mail, Name, Rolle und Passwort ab. Das Passwort wird nie als
Kommandozeilenargument entgegengenommen – es stünde sonst in der Shell-History und in der
Prozessliste.

Zwei Rollen:

* **ADMIN** – voller Zugriff. Beim ersten Login ist die Einrichtung eines zweiten Faktors
  Pflicht. Dabei werden acht einmalig nutzbare Notfallcodes angezeigt; sie lassen sich
  danach nicht erneut anzeigen.
* **DISTRIBUTION** – erreicht ausschließlich die Ausgabeansicht. Gedacht für Helfer, die am
  Ausgabetag das iPad bedienen. Ein zweiter Faktor ist hier möglich, aber nicht erzwungen.

---

## Zugangscode fuer den Shop

Der Bestellbereich kann hinter einem Zugangscode liegen, den ihr im Abichat verteilt:

```bash
npm run access:code -- ABI27       # Code setzen
npm run access:code -- --aus       # Schranke wieder aufheben
```

Im laufenden Betrieb geht das auch unter *Admin → Einstellungen → Zugangscode*, samt
Hinweistext fuer die Zugangsseite ("Den Code findet ihr im Abichat.").

Gespeichert wird nur ein Argon2id-Hash. Der Code laesst sich danach **nirgends mehr
anzeigen** – auch nicht im Adminbereich. Wer ihn vergisst, setzt einfach einen neuen; ein
neuer Code meldet zugleich alle bisher Freigeschalteten ab.

Nicht hinter der Schranke liegen Impressum, Datenschutzerklaerung, Widerruf und AGB
(Rechtstexte muessen ohne Huerde erreichbar sein) sowie `/bestellung/<token>`, damit der
Link aus der Bestaetigungsmail immer funktioniert.

Was der Code leistet und was nicht, steht in [SECURITY.md](SECURITY.md), Abschnitt 10a.

## Kollektion und Produktbilder

Der Shop ist auf zwei Artikel mit demselben Design ausgelegt: den Hoodie und das Shirt.
Beide stehen vollstaendig auf der Startseite, jeweils mit Galerie und Groessenauswahl.
Bestellt und bedruckt wird bei Shirtival; Name und Link stehen zentral in
`src/lib/print-partner.ts`.

Unter *Admin → Produkte* hat jeder Artikel:

* **Modell beim Textildrucker**, z. B. "Basic Oversize Hoodie" oder "Premium Oversize
  Shirt". Erscheint beim Artikel und im Abschnitt "Gedruckt von Shirtival".
* **Bilder**: bis zu acht pro Artikel, mit Beschriftung ("Vorne", "Hinten" …). Mit den
  Pfeilen laesst sich die Reihenfolge aendern; das erste Bild ist das Titelbild und steht
  auch im Hero der Startseite. Hochformat (4:5) passt am besten.

Solange noch kein Artikel ein Bild hat, zeigt der Hero das Mockup aus `public/img`. Der
Entwicklungs-Seed (`npm run db:seed`) haengt die Hoodie-Mockups als Galerie an.

Das Lorbeer-Emblem in Kopfzeile, Fusszeile und auf der Zugangsseite ist kein Bild, sondern
gezeichnet (`src/components/shop/abi-emblem.tsx`) und deshalb bei jeder Groesse scharf.

## Hinweis zum Anprobieren

Unter *Admin → Einstellungen → Hinweis zum Anprobieren* steht ein Freitext, der direkt bei
der Groessenauswahl erscheint und im FAQ auftaucht. Dort gehoeren die Namen der Q-Sprecher
hinein – sie wechseln, und dafuer soll niemand den Code anfassen muessen.

Der Standardtext weist darauf hin, dass es Musterteile in der Schule gibt und ein Umtausch
bei einer Sammelbestellung nicht moeglich ist.

## Rundmail an die Besteller

Unter *Admin → Rundmail* laesst sich eine Nachricht an alle Besteller schicken – typischer
Fall: "Am Freitag koennt ihr eure Hoodies und Shirts abholen". Der Text ist Freitext; Anrede mit
Vornamen, Bestellnummer und der persoenliche Link werden automatisch ergaenzt. Eine Vorschau
daneben zeigt, was ankommt.

Empfaenger sind wahlweise alle bezahlten Bestellungen oder nur die, die noch nicht abgeholt
wurden. Unbezahlte Bestellungen bekommen nie eine Abholmail.

Zum Absenden muss `SENDEN` eingetippt werden – eine Rundmail laesst sich nicht zurueckholen.
Jede Zustellung wird einzeln protokolliert; schlaegt eine fehl, schreibt
*Fehlende erneut anschreiben* genau diese Empfaenger noch einmal an und sonst niemanden.

## Ausgabe am iPad

`/admin/distribution` ist eine eigene, reduzierte Ansicht ohne Admin-Navigation.

1. Namen eintippen – Autocomplete ab zwei Zeichen, sucht in Vor- und Nachname sowie in der
   Bestellnummer.
2. Person antippen.
3. Artikel aushändigen und einzeln als ausgegeben markieren – oder alles auf einmal über
   **ALLES AUSGEBEN** mit vorheriger Rückfrage.
4. Nach vollständiger Ausgabe springt die Ansicht von selbst zurück zur Suche.

Gefunden werden ausschließlich **bezahlte** Bestellungen. Jede Position hat ihren eigenen
Status samt Zeitpunkt und ausgebender Person; Teilausgaben sind ausdrücklich vorgesehen.

Mehrere iPads gleichzeitig sind kein Problem: Die Ausgabe läuft über bedingte Updates. Wer
als Zweiter auf denselben Artikel tippt, bekommt den Hinweis „war bereits ausgegeben“ statt
einer zweiten Ausgabe.

---

## Tests

```bash
npm test                # alles
npm run test:unit       # nur ohne Datenbank
npm run test:integration
```

Zwei Projekte:

* **unit** – reine Logik: Preisberechnung, Mengengrenzen, Aggregation der Sammelbestellung,
  CSV-Escaping, Statusableitung, Tokens und Verschlüsselung, Rate Limiting, Origin-Prüfung.
* **integration** – gegen eine echte Datenbank: Bestellanlage mit Preis-Snapshot,
  Bestellzeitraum, Stripe-Webhook inklusive Signaturprüfung und Wiederholungen,
  Berechtigungen und die Ausgabe samt gleichzeitiger Zugriffe.

Die Integrationstests brauchen `TEST_DATABASE_URL` und weigern sich zu laufen, wenn der
Datenbankname nicht „test“ enthält – sie leeren diese Datenbank bei jedem Testfall.

---

## Deployment

> **Produktivbetrieb auf einem eigenen Server:** Für das vollständige Setup mit nginx,
> TLS, GitHub Actions und automatischen Updates gibt es eine eigene Schritt-für-Schritt-
> Anleitung in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Der Abschnitt hier beschreibt
> die Grundlagen.

**HTTPS** terminiert ein Reverse Proxy. Die App setzt HSTS und erwartet in Produktion, dass
`APP_URL` mit `https://` beginnt. Beispiel mit Caddy:

```caddyfile
abishop.example.de {
    reverse_proxy 127.0.0.1:3000
}
```

Mit einem Proxy davor gehört `TRUST_PROXY_HEADERS="true"` in die `.env`, damit das Rate
Limiting die echte Client-IP sieht. **Ohne** Proxy muss der Wert `false` bleiben – sonst
könnte jeder Client sein Limit über einen gefälschten Header umgehen.

Weitere Punkte:

* `docker compose up -d --build` nach jeder Änderung. Der Dienst `migrate` wendet
  ausstehende Migrationen an, bevor die App startet, und beendet sich dann wieder.
  `migrate deploy` ist idempotent – ist alles aktuell, passiert nichts.
* Der Container läuft als Nicht-Root und hat einen Healthcheck, der auch die Datenbank prüft.
* Produktbilder liegen im Volume `uploads`, die Datenbank in `db-data`.
* Nach dem Umschalten von Test- auf Live-Schlüssel den Webhook im Live-Modus neu anlegen –
  das Signing Secret ist ein anderes.

---

## Ausgabestatus korrigieren

An der Ausgabetheke geht es bewusst nur nach vorne: Dort steht eine Schlange, und niemand
soll versehentlich eine Ausgabe zuruecknehmen. Die Korrektur sitzt unter
*Admin → Bestellungen → [Bestellung]*: je Position und fuer die ganze Bestellung, jeweils in
beide Richtungen. Jede Aenderung landet mit Zeitpunkt und Konto im Protokoll.

## Tanzkurs

Anmeldung, Zahlung und Paarbildung für den Abiball-Tanzkurs, unter `/tanzkurs`. Eigene
Tabellen (`dance_settings`, `dance_registrations`), damit nichts davon in Sammelbestellung,
Export oder Ausgabe der Hoodies auftaucht. Bezahlt wird über dasselbe Stripe-Konto und
denselben Webhook.

**Solange er nicht freigeschaltet ist, sehen ihn nur angemeldete Admins.** Alle anderen
bekommen „Seite nicht gefunden“, auch über Einladungslinks. Admins sehen einen
Vorschau-Hinweis. Zahlungen sind dabei aber echt: Wer in der Vorschau testet, zahlt
wirklich. Testzahlungen im Stripe-Dashboard erstatten; die Stripe-Gebühr kommt dabei nicht
zurück. Zum Testen kann man den Beitrag vorübergehend auf 0,50 € setzen.

*Admin → Tanzkurs:*

* **Einstellungen:** Freischalten, Titel, Beitrag, Anmeldezeitraum, Höchstzahl, Infotext
  (Markdown) und Teilnahmebedingungen. Die Bedingungen müssen bei der Anmeldung bestätigt
  werden.
* **Übersicht:** bezahlt, Paare, ohne Partner, Zahlung offen.
* **Noch ohne Partner:** alle bezahlten Anmeldungen ohne Partner, mit Vermerk, wer in der
  Liste für Teilnehmende steht.
* **Paar von Hand bilden** aus den bezahlten Anmeldungen ohne Partner. Auf Wunsch geht eine
  Mail an beide.
* **Einzelne Anmeldung:** Zahlung bei Stripe prüfen, Bestätigung (erneut) senden, Paar
  auflösen, abmelden. Abmelden erstattet nicht automatisch – das geht im Stripe-Dashboard;
  der Webhook setzt die Anmeldung dann auf „erstattet“ und gibt die Partnerin bzw. den
  Partner frei.
* **Paarliste** als Excel oder CSV für die Tanzschule, ohne E-Mail-Adressen.

*So läuft es für die Teilnehmenden:*

1. Auf `/tanzkurs` (hinter dem Zugangscode) anmelden und den Beitrag bezahlen.
2. Danach gibt es einen **Partnercode** und einen **Einladungslink**. Beides gibt man der
   Tanzpartnerin bzw. dem Tanzpartner.
3. Wer sich mit dem Code oder über den Link anmeldet und bezahlt, ist automatisch als Paar
   eingetragen. Über den Link geht das auch ohne Zugangscode, also für Partner von
   außerhalb der Q13.
4. Wer schon angemeldet ist, kann den Code der anderen Person jederzeit später auf seiner
   Anmeldeseite eingeben. Den Link dorthin gibt es in der Bestätigungsmail oder über
   „Schon angemeldet?“ auf `/tanzkurs`.
5. Wer niemanden hat, sieht auf seiner Anmeldeseite, wer auch noch frei ist – sofern diese
   Personen zugestimmt haben (freiwillig, nur Vor- und Nachname). Wer übrig bleibt, wird
   von einem Admin zugeordnet.

Ein Paar löst nur ein Admin auf. Mit derselben E-Mail-Adresse gibt es nur eine laufende
Anmeldung; wer sich doppelt anmeldet, bekommt den Link zur bestehenden per Mail.

## Größe nachträglich ändern

*Admin → Bestellungen → Bestellung → Position → Größe / Variante ändern.* Gewählt werden kann
jede Variante desselben Artikels, auch eine im Shop deaktivierte. Bei Menge 2 oder mehr lässt
sich auch nur ein Teil umstellen (2 × M → 1 × M und 1 × L).

* Die Position wird selbst umgeschrieben. Danach stimmen Sammelbestellung, Export, Statistik,
  Ausgabe, Bestellseite und Mail ohne weiteres Zutun.
* Der bezahlte Preis bleibt, die Summe der Bestellung ändert sich nie. Kostet die neue Größe
  im Shop etwas anderes, weist die Meldung darauf hin; ausgleichen muss man das separat.
* Ausgegebene Positionen sind gesperrt: erst die Ausgabe zurücknehmen.
* Ist die Sammelbestellung schon beim Hersteller, warnt das Formular: dort nachmelden.
* Auf Wunsch bekommt der Besteller eine aktualisierte Bestätigung. Jede Änderung steht im
  Protokoll.

## Zahlung nachholen

Bricht jemand die Zahlung ab oder verfaellt die Stripe-Session nach 30 Minuten, bleibt die
Bestellung als unbezahlt bestehen. Auf der Bestellseite (dem Link aus der E-Mail, oder dem
Link im Adminbereich) gibt es dann *Jetzt bezahlen* – es muss nichts neu ausgewaehlt werden.
Berechnet wird der Preis, der beim Bestellen galt. Nach dem Bestellschluss ist Schluss: Die
Sammelbestellung ist dann raus.

## Fehlersuche

### `Cannot find module` beim Migrieren

Tritt auf, wenn die Prisma-CLI aus einem unvollständigen Abhängigkeitsbaum gestartet wird.
Migrationen laufen deshalb über den Dienst `migrate`, der das Builder-Image benutzt. Von
Hand anstoßen:

```bash
docker compose run --rm migrate
```

### Migrationen ohne Compose anwenden

Wer das Laufzeit-Image einzeln betreibt – etwa auf einer PaaS – muss die Migrationen als
eigenen Schritt fahren, weil die Prisma-CLI absichtlich nicht im Laufzeit-Image liegt:

```bash
docker build --target builder -t abishop-tools .
docker run --rm -e DATABASE_URL="mysql://..." abishop-tools npx prisma migrate deploy
```

Auf Plattformen mit Release-Phase (Fly `release_command`, Heroku Release Phase, Kubernetes
Init-Container) gehört genau dieser Befehl dorthin.

### Zeilenenden unter Windows

Das Image enthält bewusst kein Shell-Skript, damit CRLF-Zeilenenden erst gar kein Thema
sind. `.gitattributes` erzwingt zusätzlich LF für Skripte, Dockerfile und Compose-Dateien.
Falls doch einmal etwas seltsam scheitert:

```bash
file docker-compose.yml
# schlecht: ... with CRLF line terminators
```

Erzwungenes Neu-Auschecken:

```bash
git rm --cached -r .
git reset --hard
```

### Zahlung oder Bestätigungsmail fehlt

Drei Wege, von automatisch bis Handarbeit:

1. **Bestellseite:** Steht eine Bestellung noch auf „Zahlung ausstehend“, fragt der Server
   beim Aufruf der Bestellseite selbst bei Stripe nach (höchstens sechsmal in zehn Minuten
   je Bestellung). Ist bezahlt, wird gebucht und die Mail verschickt.
2. **Admin → Bestellungen → „Jetzt nachholen“:** gleicht alle offenen Bestellungen mit
   Stripe ab und schickt allen bezahlten Bestellungen ohne Bestätigung die Mail nach. Der
   Kasten zeigt vorher, wie viele es betrifft.
3. **Admin → einzelne Bestellung → „Zahlung und Bestätigungsmail“:** *Zahlung bei Stripe
   prüfen* für eine offene Bestellung, *Bestätigungsmail jetzt senden* bzw. *erneut senden*
   für eine bezahlte – auch wenn die Mail schon rausging, aber im Spam gelandet ist.

Gebucht wird in allen Fällen nur, was Stripe als bezahlt meldet und betragsmäßig passt.
Alles landet im Protokoll.

Kommen Webhooks dauerhaft nicht an, im Stripe-Dashboard unter *Entwickler → Webhooks* die
Zustellversuche ansehen. Häufigste Ursachen: falsche URL, das Signing Secret stammt aus dem
anderen Modus (Test statt Live), oder der Endpunkt ist von außen nicht erreichbar. Ob die
Mail selbst scheitert, steht im Log (`docker compose logs app | grep Bestätigungsmail`).

### `Konfiguration unvollständig oder ungültig`

Die Anwendung nennt beim Start die Namen der fehlenden oder ungültigen Variablen – niemals
deren Werte. Abgleichen mit [`.env.example`](.env.example).

---

## Backups

Ohne getestete Rücksicherung gibt es kein Backup. **Vor dem Livegang einmal
vollständig durchspielen.**

Sicherung:

```bash
docker compose exec -T db mysqldump \
  -u root -p"$MYSQL_ROOT_PASSWORD" \
  --single-transaction --quick --default-character-set=utf8mb4 \
  abishop | gzip > backup-$(date +%F-%H%M).sql.gz
```

Rücksicherung:

```bash
gunzip -c backup-2026-10-04-2359.sql.gz | \
  docker compose exec -T db mysql -u root -p"$MYSQL_ROOT_PASSWORD" abishop
```

Produktbilder gehören mit gesichert:

```bash
docker run --rm -v abi-shop_uploads:/data -v "$PWD":/backup busybox \
  tar czf /backup/uploads-$(date +%F).tar.gz -C /data .
```

Empfehlung: täglich per Cron während der Bestellphase, Ablage auf einem **anderen** Rechner,
und die Dateien enthalten personenbezogene Daten – entsprechend geschützt aufbewahren und
nach der Ausgabe wieder löschen.

---

## Monitoring und Logs

Die Anwendung loggt strukturiert als JSON auf stdout. Feldnamen, die nach Geheimnis klingen
(Passwort, Token, Secret, Signatur, Cookie …), werden automatisch durch `[redacted]` ersetzt.

```bash
docker compose logs -f app
```

Nach außen bekommen Benutzer nie interne Details, sondern eine verständliche Meldung und
eine kurze Fehlerkennung. Mit dieser Kennung findet man den vollständigen Eintrag im Log.

Im Blick behalten:

* Healthcheck des Containers (`docker compose ps`)
* Zustellquote der Webhooks im Stripe-Dashboard
* Zustellquote der Mails beim Mailanbieter
* Bestellungen, die dauerhaft auf `PENDING` stehen – typisches Zeichen für einen Webhook,
  der nicht ankommt
* Einträge mit `"status":"mismatch"` – Betrag oder Session passten nicht zur Bestellung

---

## Vor dem Livegang

Die technische Checkliste steht in [`SECURITY.md`](SECURITY.md), die rechtliche in
[`LEGAL_CHECKLIST.md`](LEGAL_CHECKLIST.md). Beide gehören abgearbeitet, bevor der Shop
für den Jahrgang freigegeben wird.
