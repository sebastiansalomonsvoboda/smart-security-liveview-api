# ✦ SMART SECURITY LIVE VIEW API

Cloudflare Worker für die geografische Suche nach öffentlichen Webcams. Der Entwicklungsstand V134 baut auf [PR #1](https://github.com/sebastiansalomonsvoboda/smart-security-liveview-api/pull/1) auf. Das Frontend liegt in [smart-security-web](https://github.com/sebastiansalomonsvoboda/smart-security-web/tree/v134-multi-camera).

## HTTP-Schnittstelle

- `GET /providers` liefert Kennung, Name und Status der Anbieter (`configured`, `not_configured` oder `pending_integration`).
- `GET /cameras?lat=47.5&lon=8.73&radius=25` sucht in einem Radius von 1, 5, 10, 25, 50, 100 oder 250 km. Es gelten Breitengrade von −90 bis 90 und Längengrade von −180 bis 180.
- `providers=windy` beschränkt die Suche auf Windy. Eine kommagetrennte Liste wählt mehrere Anbieter. Ohne Filter oder mit `providers=all` sucht der Worker über die implementierten Adapter.
- `nextCursor` beim nächsten Abruf mit gleichbleibendem Radius, Standort und Filter unverändert als `cursor` senden. Bei einem Teilausfall behält der Cursor den Offset des betroffenen Anbieters für einen Wiederholungsversuch. `cursor` und `offset` sind alternativ. Der bisherige Einzelanbieter-Vertrag mit `webcams`, `total`, `diagnostics` und `nextOffset` bleibt verfügbar.
- Pro Kamera gibt es eine anbieterbezogene `sourceId`, eine Quellenliste und Schlüssel zur Duplikaterkennung. Identische Anbieter-IDs oder dieselbe kanonische Kamera-Detail-URL werden zusammengeführt. Verschiedene Kameras mit identischem Titel oder Standort bleiben eigenständig. Das Frontend wendet die Schlüssel auch über Seiten hinweg an.
- `providerResults` weist die Ergebnisse je Adapter aus. Ein Adapterausfall lässt erfolgreiche Ergebnisse verfügbar. Ein vollständiger Upstream-Ausfall liefert HTTP 502, fehlende Konfiguration HTTP 503. Anbieterstatus enthalten weder Schlüssel noch rohe Upstream-Fehler.

## Anbieter

Windy nutzt die offizielle Webcams API v3 mit `nearby`, Offset-Paginierung und dem Header `x-windy-api-key`. Windy dokumentiert für `nearby` maximal 250 km. Für 1 und 5 km fragt der Adapter den bestehenden 10-km-Radius ab und filtert anhand der Haversine-Entfernung. Treffer ohne gültige Koordinaten werden bei diesen beiden Radien ausgelassen. Die Paginierung zählt die Upstream-Kandidaten. Bei lokalem Filter ist `total` unbekannt und `null`. Die Suche übernimmt aktive Kameras sowie verfügbare Bilder, Ortsdaten, Detail- und Player-Links. Bild-URLs können ablaufen. Der Worker liefert deshalb `Cache-Control: no-store`. Der Browser lädt beim Aktualisieren neue URLs. [Windy-Dokumentation](https://api.windy.com/webcams/docs) · [Windy-Nutzungsbedingungen](https://api.windy.com/webcams/terms)

Feratel, SkylineWebcams, EarthCam, Roundshot und PANOMAX besitzen Registereinträge mit Status `pending_integration`. Für jeden Anbieter sind vor der Aktivierung die offizielle Freigabe, dokumentierte API oder Einbettung, erlaubte Nutzungs- und Darstellungsformen, Branding-Vorgaben und Zugriffslimits zu klären. Danach kann ein Adapter mit `configured(env)` und `search(region, env, request, signal)` ergänzt werden. Adapter liefern `{ webcams, total, nextOffset, diagnostics }` und benutzen das übergebene Abbruchsignal. `urls.detail` muss eine kamera-spezifische URL sein, damit die Duplikaterkennung keine verschiedenen Kameras derselben Website zusammenführt.

## Prüfung und offene Punkte

- `node --test` (Node.js 22 oder neuer) prüft den Worker für Winterthur, Dubai und New York mit simulierten Windy-Antworten. Weitere Fälle decken Eingabevalidierung, Quellen, Duplikate, inaktive Anbieter und Fehlerisolation ab.
- `node scripts/smoke-windy.mjs` prüft dieselben Städte gegen Windy, wenn ein autorisierter `WINDY_API_KEY` über die Umgebung injiziert wird. In der Entwicklungsumgebung fehlte der Schlüssel und der Netzwerkproxy blockierte Windy-Direktzugriffe. Die reale Trefferzahl, Bildabrufe und Player-Aufrufe müssen in einer autorisierten Testumgebung geprüft werden.
- Für den Worker den Schlüssel als Cloudflare Secret `WINDY_API_KEY` setzen. `LIVEVIEW_WEB_ORIGIN` kann den erlaubten Browser-Origin für eine separate Testumgebung setzen. Der Standard ist `https://app.smart-security.workers.dev`.
- Vor einer Freigabe beide Entwicklungsstände gemeinsam prüfen und die Cloudflare-Produktionsbranche kontrollieren. PR #1 bleibt ein Entwurf.

## V134.1 · Ursache und Staging

`diagnostic-1` verwendete den Windy-v3-Endpunkt mit dem normalen Fetch-Verhalten. V134 setzte `redirect: 'error'`. In workerd führt dieser Modus zu einem `TypeError`, bevor eine HTTP-Anfrage den Worker verlässt. Der Adapterfehler wurde als `unavailable` und HTTP 502 ausgegeben. Der Vergleich mit den historischen Git-Ständen reproduziert dies auch bei einem Testrückgabewert von HTTP 200 ohne Redirect. Der geografische Filter läuft erst nach einer erfolgreichen Windy-Antwort.

Der korrigierte Adapter verwendet denselben Windy-v3-Endpunkt, dieselben Abfrageparameter und dieselbe Secret-Bindung wie `diagnostic-1`. Er verwendet das von Workers unterstützte `redirect: 'manual'` und folgt beschränkt Weiterleitungen auf demselben HTTPS-Ursprung unter Beibehaltung der Abfrageparameter. Fehler enthalten einen festen `code` und gegebenenfalls `upstreamStatus`. Antwortkörper, Schlüssel und Weiterleitungsziele werden bei Fehlern ausgelassen.

10 und 25 km werden direkt an Windy übergeben. 1 und 5 km nutzen den 10-km-Abruf mit Distanzfilter. Der bisherige Offset-Vertrag und die Meldung `Windy API: <HTTP-Status>` bleiben für Einzelanbieter-Anfragen verfügbar.

### Isolierte Workers-Prüfung

Mit Node.js 22 oder neuer ausführen. Miniflare startet workerd auf der Loopback-Adresse. Die automatisierten Staging-Tests verwenden ausschliesslich simulierte Windy-Antworten und eine Testbindung. Die historische Prüfung lädt den bestätigten Stand `aff7384` und das ausgefallene V134 `7737b52`.

```sh
npm install --no-save --no-package-lock miniflare@4.20260730.0
node --test
history_dir=$(mktemp -d)
mkdir -p "$history_dir/diagnostic-1" "$history_dir/v134"
git archive aff7384 | tar -x -C "$history_dir/diagnostic-1"
git archive 7737b52 | tar -x -C "$history_dir/v134"
DIAGNOSTIC_WORKER="$history_dir/diagnostic-1/worker.mjs" V134_WORKER="$history_dir/v134/worker.mjs" node --test scripts/verify-staging.cjs
```

Die verfügbare workerd-Version unterstützt lokal das Kompatibilitätsdatum 2026-08-06. Für einen neueren Runtime-Build kann `STAGING_COMPATIBILITY_DATE=2026-12-01` gesetzt werden. Die produktive `wrangler.jsonc` bleibt unverändert.

Für einen echten Windy-Test startet `node scripts/start-staging.cjs` einen separaten Worker auf `127.0.0.1:8789`. Er liest einen autorisierten Testschlüssel ausschliesslich aus der Umgebungsvariable `WINDY_STAGING_API_KEY`. Mit diesem lokalen Endpoint Winterthur bei 1, 5, 10 und 25 km sowie den Offset der zweiten 25-km-Seite prüfen. Diese Entwicklungsumgebung hat weder eine Testbindung noch direkten Netzwerkzugriff auf Windy. Der Live-Test und ein gehostetes Cloudflare-Staging-Deployment sind daher noch offen.

Die Produktion bleibt beim bestätigten Rollback. Erst nach erfolgreichem Windy-Livetest im Staging und ausdrücklicher Produktionsfreigabe kann dieser Entwurf übernommen werden. Anschliessend prüft `node scripts/smoke-production.mjs` die vier Radien auf dem öffentlichen Worker. Der Web-PR bleibt bis zu erfolgreichen Produktionsprüfungen ein Entwurf.

### Cloudflare-Staging mit echten Windy-Daten

Im Branch `v134-windy-staging` im richtigen Cloudflare-Konto anmelden. Jeder ändernde Wrangler-Aufruf verwendet ausdrücklich `wrangler.staging.jsonc`. Diese Datei adressiert nur `liveview-v134-staging` und enthält keine Produktionsroute.

```sh
npx wrangler login
npx wrangler whoami
npx wrangler deploy --config wrangler.staging.jsonc
npx wrangler secret put WINDY_API_KEY --config wrangler.staging.jsonc
```

Den bestehenden Windy-Schlüssel aus dem autorisierten Schlüsselspeicher nur in die interaktive Wrangler-Eingabe einfügen. Wrangler speichert ihn als Cloudflare-Secret am Staging-Worker. Ist der Schlüssel ausschliesslich als bestehendes Worker-Secret hinterlegt, muss der berechtigte Inhaber den Originalwert aus seinem Schlüsselspeicher bereitstellen. Das Klartext-Secret lässt sich aus Cloudflare nicht auslesen.

Die von Wrangler ausgegebene Staging-URL einsetzen, falls die Subdomain abweicht.

```sh
node scripts/smoke-cloudflare-staging.mjs https://liveview-v134-staging.smart-security.workers.dev
```

Das Skript prüft Winterthur bei 1, 5, 10 und 25 km sowie aktive Kameras, Distanzfilter, CORS, Cache-Verhalten und Folgeseiten per bisherigem `offset`. Leere 1- oder 5-km-Ergebnisse können gültig sein. Vergleichswerte von `diagnostic-1` waren neun aktive Kameras bei 10 km und 54 Upstream-Kameras bei 25 km, davon 50 aktive auf der ersten Seite. Diese Bestandszahlen können sich ändern.

Ein Treffer zum Roten Turm anhand des Titels ist ein Kandidat. Windy-ID und Kameraansicht anhand der [offiziellen Roundshot-Ansicht](https://winterthur.roundshot.com/) bestätigen. Eine bereits verifizierte Windy-ID kann als zweites Argument mitgegeben werden und ersetzt dann die Titelsuche. Fehlt der Rote Turm in Windy, den Roundshot-Link separat prüfen und den fehlenden Windy-Nachweis dokumentieren. Auch ein erfolgreicher Staging-Test ändert die Produktion nicht.


#### GitHub-Preview mit Previews Base

Für die Cloudflare-GitHub-Integration muss Workers Builds Vorschau-Builds für Nicht-Produktionsbranches ausführen. Als Preview-Befehl `npx wrangler preview` verwenden. Der Preview-Build verwendet den Worker `liveview` und übernimmt `WINDY_API_KEY` aus Previews Base. Die separate Konfiguration `wrangler.staging.jsonc` dient ausschliesslich dem alternativen, eigenständigen Staging-Worker.

Mit der ladbaren workers.dev-Branch-URL aus Cloudflare ausführen:

```sh
node scripts/smoke-cloudflare-staging.mjs https://v134-windy-staging-liveview.smart-security.workers.dev
```
