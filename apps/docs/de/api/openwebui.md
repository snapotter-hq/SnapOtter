---
description: "Verbinde OpenWebUI oder einen anderen OpenAPI-Tool-Server mit SnapOtter und erfahre, welche Endpunkte aus einem Chat-Client funktionieren."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: eb334f7f89b5
i18n_hash_version: 2
---

# OpenWebUI und OpenAPI-Tool-Server {#openwebui-and-openapi-tool-servers}

SnapOtter veröffentlicht sein vollständiges OpenAPI-3.1-Dokument unter zwei öffentlichen URLs:

| Format | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Beide beschreiben dieselbe API. OpenWebUI und die meisten OpenAPI-Tool-Server laden die JSON-Variante.

## OpenWebUI verbinden {#connect-openwebui}

1. Öffne in SnapOtter die Einstellungen und erstelle unter API-Schlüssel einen API-Schlüssel. Der Schlüssel beginnt mit `si_` und wird nur einmal angezeigt.
2. Öffne in OpenWebUI die Einstellungen > Integrationen (der Admin-Bereich) und dann Tools. Klicke auf das Plus neben Connectors (oder External Tool Servers) und füge einen OpenAPI-Connector hinzu.
3. Setze die Basis-URL auf `http://<snapotter-host>:1349`. Stelle im Bereich Erweitert die openapi.json-URL oder den Pfad auf /api/v1/openapi.json.
4. Stelle die Authentifizierung auf Bearer und füge den Schlüssel `si_...` ein.
5. Speichere, prüfe die Verbindung, aktiviere die Tools und starte einen Chat.

Wenn SnapOtter unter einem `BASE_PATH` wie `/snapotter` läuft, setze das Präfix in die Basis-URL (`http://host/snapotter`) und lasse den openapi.json-Pfad auf /api/v1/openapi.json. Der `servers`-Eintrag der Spec folgt `BASE_PATH`, damit die Anfragen des Tool-Servers unter dem Präfix bleiben.

Wenn OpenWebUI und SnapOtter in getrennten Containern laufen, zeigt `localhost` auf den OpenWebUI-Container. Verwende einen Hostnamen, den beide Container auflösen, etwa den Compose-Dienstnamen (`http://snapotter:1349`) oder deine LAN-Adresse. Wenn die API im Browser des Hosts erreichbar ist, aus OpenWebUI aber nicht, ist das meist der Grund.

## Was aus einem Chat-Client funktioniert {#what-works-from-a-chat-client}

Nur-Lese- und JSON-Routen funktionieren über OpenAPI, ebenso die Admin- und Metadaten-Endpunkte, die der API-Schlüssel aufrufen darf. Beispiele sind `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` und `GET /api/v1/meme-templates/list`. Benutzer und Rolle des Schlüssels entscheiden, welche davon gelingen.

## Was über reines OpenAPI nicht funktioniert {#what-does-not-work-over-raw-openapi}

Fast jede Tool-Route erwartet `multipart/form-data` mit einem binären `file`-Teil. Generische OpenAPI-Tool-Runner bauen JSON-Argumente aus der Antwort des Modells und können keinen binären Datei-Upload erzeugen, daher hat ein Prompt wie "resize this image" nichts zu senden. Batch- und Pipeline-Schritte, die eine Datei brauchen, stoßen an dieselbe Grenze, und lang laufende Tools antworten mit `202 Accepted` und einem Job, der später endet. Siehe [Progress Tracking](/de/api/rest#progress-tracking) für den Async-Vertrag.

Eine Datei zuerst in die Bibliothek hochzuladen hebt die Grenze nicht auf. Das Formularfeld `fileId` wählt ein vorhandenes Bibliothekselement für einen Tool-Aufruf, aber die Tool-Route verlangt weiterhin eine Multipart-Anfrage mit einem Datei-Teil.

Für Datei-Workflows nutze stattdessen einen dieser Wege:

- **Ein eigener MCP-Server.** Er akzeptiert lokale Pfade, Bibliotheks-`fileId`s oder URLs und übernimmt Upload, Async-Warten und Download im Hintergrund. Angefragt in [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Ein eigenes Tool oder Skript.** Sende die Multipart-Anfrage mit einem API-Schlüssel und hole dann `downloadUrl`, wenn der Job fertig ist. Die [REST API Reference](/de/api/rest#using-tools) zeigt die Anfrageform.

## Fehlerbehebung {#troubleshooting}

- Ein `401` bei jedem Aufruf bedeutet, dass der Schlüssel fehlt, abgelaufen ist oder keine Berechtigung für diese Route hat.
- Ein `404` auf der Spec-URL bedeutet meist den falschen Host oder Port oder ein fehlendes `BASE_PATH`-Präfix.
- Eine leere Tool-Liste nach erfolgreichem Laden bedeutet meist, dass der Tool-Server den API-Host nicht erreicht, nicht dass die Spec unvollständig ist. Die Spec listet jede Route.

Die interaktive Referenz unter `/api/docs` nutzt dasselbe Quelldokument, was dort fehlt, fehlt auch in der ausgelieferten Spec.
