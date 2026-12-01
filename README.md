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

## V134.1 · Windy-Störung

Die vor V134 produktive Version folgte HTTP-Weiterleitungen mit dem Standardverhalten von Fetch. V134 wechselte auf `redirect: 'error'` und verschluckte den Windy-HTTP-Status. Die Korrektur folgt begrenzt Weiterleitungen auf demselben HTTPS-Ursprung und behält die Suchparameter bei. Der API-Schlüssel wird nur an den festen Windy-Ursprung gesendet. Der Worker veröffentlicht bei Fehlern einen festen `code` und, soweit vorhanden, `upstreamStatus`. Schlüssel, Antwortkörper, Weiterleitungsziele und Exception-Texte werden dabei ausgelassen.

Windy erhält für 1, 5 und 10 km dieselbe Radiusangabe von 10 km. 25 km wird direkt abgefragt. Der geografische Filter für 1 und 5 km läuft nach einer erfolgreichen Windy-Antwort. Ein Ausfall bei 10 km weist auf einen Fehler vor dem lokalen Filter hin. Ob eine Weiterleitung, eine Windy-HTTP-Antwort oder ein Transportfehler den Produktionsausfall verursacht, muss anhand der Produktionsdiagnose bestätigt werden.

`node scripts/smoke-production.mjs` prüft den öffentlichen Worker in Winterthur für 1, 5, 10 und 25 km ohne lokalen Schlüssel. Der Netzwerkproxy dieser Umgebung blockierte die Produktionsanfragen. Der Web-PR bleibt bis zu erfolgreichen Produktionsprüfungen ein Entwurf.
