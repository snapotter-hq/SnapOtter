---
description: "Richten Sie SCIM-2.0-Provisionierung ein, um Benutzer und Gruppen von Ihrem Identitätsanbieter mit SnapOtter zu synchronisieren. Behandelt Okta, Azure AD / Entra ID und benutzerdefinierte Integrationen."
i18n_source_hash: 23d21f09c0e0
i18n_provenance: machine
i18n_output_hash: d1f1e47da3ef
i18n_hash_version: 2
---

# SCIM-Provisionierung {#scim-provisioning}

SnapOtter implementiert SCIM 2.0 (System for Cross-domain Identity Management) für die automatisierte Provisionierung von Benutzern und Gruppen. Ihr Identitätsanbieter kann Benutzerkonten automatisch erstellen, aktualisieren, deaktivieren und reaktivieren sowie Gruppenmitgliedschaften synchronisieren.

::: tip Enterprise-Funktion
Die SCIM-Provisionierung erfordert eine **Enterprise**-Lizenz mit der Funktion `scim`. Sie ist im Team-Plan nicht verfügbar. Ohne diese Funktion geben alle SCIM-Endpunkte (außer Discovery) 403 zurück.
:::

## Voraussetzungen {#prerequisites}

- Eine laufende SnapOtter-Instanz, die unter einer öffentlichen URL erreichbar ist
- Einen Enterprise-Lizenzschlüssel mit der Funktion `scim`
- Ein integriertes SnapOtter `admin`-Konto mit seinem vollständigen effektiven Berechtigungssatz. Eine delegierte benutzerdefinierte Rolle oder ein Administrator-API-Schlüssel, dem jegliche Administratorberechtigung fehlt, kann das globale SCIM-Token nicht generieren oder widerrufen.
- Admin-Zugriff auf die Provisionierungseinstellungen Ihres Identitätsanbieters

## Schnellstart {#quick-start}

1. Erzeugen Sie ein SCIM-Bearer-Token:

```bash
curl -X POST https://photos.example.com/api/v1/enterprise/scim/token \
  -H "Cookie: snapotter-session=YOUR_SESSION" \
  -H "Content-Type: application/json"
```

Die Antwort enthält das Token. Speichern Sie es sofort; es kann nicht erneut abgerufen werden.

```json
{
  "token": "so_scim_v2_a1b2c3d4e5f6...",
  "message": "Save this token - it cannot be retrieved again"
}
```

2. Konfigurieren Sie in Ihrem Identitätsanbieter die SCIM-Provisionierung mit:
   - **Basis-URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Authentifizierung**: Bearer-Token (fügen Sie das Token aus Schritt 1 ein)

## Authentifizierung {#authentication}

SCIM-Endpunkte verwenden ein dediziertes Bearer-Token, getrennt von Benutzersitzungen und API-Schlüsseln.

### Ein Token erzeugen {#generating-a-token}

`POST /api/v1/enterprise/scim/token` generiert ein neues SCIM-Token. Da das Token Benutzer in der gesamten Instanz bereitstellen und ändern kann, erfordert dieser Endpunkt die integrierte `admin`-Rolle mit dem vollständigen effektiven Administratorberechtigungssatz. Es reicht nicht aus, `users:manage` in einer benutzerdefinierten Rolle zu halten.

Das Token wird genau einmal im Klartext zurückgegeben. SnapOtter speichert nur einen scrypt-Hash. Wenn Sie das Token verlieren, widerrufen Sie es und erzeugen ein neues.

Es ist immer nur ein SCIM-Token gleichzeitig aktiv. Das Erzeugen eines neuen Tokens ersetzt das vorherige.

::: warning Neuausstellung des Tokens nach dem Upgrade
Ältere, nicht versionierte SCIM-Token werden abgelehnt. Generieren Sie nach dem Upgrade auf eine Version, die `so_scim_v2_...`-Tokens ausgibt, ein neues Token und aktualisieren Sie Ihren Identitätsanbieter, bevor Sie mit der Bereitstellung fortfahren.
:::

### Ein Token widerrufen {#revoking-a-token}

`DELETE /api/v1/enterprise/scim/token` widerruft das aktuelle SCIM-Token. Es gelten die gleichen vollständigen integrierten Administratoranforderungen wie bei der Token-Generierung.

### Ratenbegrenzung {#rate-limiting}

SCIM-Endpunkte sind auf 1000 Anfragen pro Minute und Token begrenzt. Ein Überschreiten dieses Limits gibt HTTP 429 zurück.

## Unterstützte Ressourcen {#supported-resources}

| SCIM-Ressource | SnapOtter-Konzept | Erstellen | Lesen | Aktualisieren | Löschen |
|---|---|---|---|---|---|
| User | Benutzerkonto | Ja | Ja | Ja | Soft Delete |
| Group | Team | Ja | Ja | Ja | Ja |

::: warning 
SCIM-Groups werden SnapOtter-**Teams** zugeordnet, nicht Rollen. SCIM kann die Rolle eines Benutzers nicht festlegen. Alle über SCIM erstellten Benutzer erhalten die Rolle `user`. Um die Rolle eines Benutzers zu ändern, verwenden Sie die SnapOtter-Admin-UI.
:::

## Benutzeroperationen {#user-operations}

### Benutzer erstellen {#create-user}

`POST /api/v1/scim/v2/Users`

Erstellt ein neues Benutzerkonto mit `authProvider` auf `scim` und der Rolle `user`. Der Benutzer wird dem Default-Team zugewiesen. Wenn `active` gleich `false` ist, wird stattdessen die Rolle auf `disabled` gesetzt.

Erforderliche Attribute: `userName`. Optional: `externalId`, `emails`, `active` (Standard `true`).

### Benutzer auflisten und filtern {#list-and-filter-users}

`GET /api/v1/scim/v2/Users`

Gibt eine paginierte Liste von Benutzern zurück. Unterstützt die Abfrageparameter `startIndex` und `count` (maximal 200 Ergebnisse pro Seite).

Die Filterung unterstützt nur `eq` (gleich), und zwar für diese Attribute:

- `userName eq "jane"`
- `externalId eq "ext-12345"`

Andere Filteroperatoren und Attribute geben HTTP 400 zurück.

### Benutzer abrufen {#get-user}

`GET /api/v1/scim/v2/Users/:id`

Gibt einen einzelnen Benutzer anhand seiner SnapOtter-Benutzer-ID zurück.

### Benutzer ersetzen {#replace-user}

`PUT /api/v1/scim/v2/Users/:id`

Ersetzt die Attribute des Benutzers. Unterstützt `userName`, `externalId`, `emails` und `active`. Sowohl `userName` als auch `externalId` werden auf Konflikte mit anderen SCIM-Benutzern geprüft. Ein Benutzername, den ein anderer Benutzer bereits führt, liefert 409 mit `detail: "userName already taken"`; eine `externalId`, die ein anderer Benutzer bereits führt, liefert 409 mit `detail: "externalId already assigned to another user"`. Beide tragen `scimType: "uniqueness"`.

### Benutzer patchen {#patch-user}

`PATCH /api/v1/scim/v2/Users/:id`

Teilweise Aktualisierung über SCIM PatchOp. Unterstützte Operationen:

| Operation | Pfade |
|---|---|
| `replace` | `active`, `userName`, `externalId`, `emails`, `emails[type eq "work"].value`, `name.formatted`, `displayName` |
| `add` | Wie `replace` |
| `remove` | `externalId`, `emails` |

Die Pfade `name.formatted` und `displayName` werden aus Kompatibilitätsgründen akzeptiert, haben aber keine dauerhafte Wirkung (SnapOtter speichert keinen separaten Anzeigenamen).

Wertlose `replace`-Operationen (bei denen der Wert ein Objekt ohne `path` ist) werden ebenfalls unterstützt, mit den Schlüsseln `userName`, `externalId`, `emails` und `active`.

### Benutzer deaktivieren (Soft Delete) {#deactivate-user-soft-delete}

`DELETE /api/v1/scim/v2/Users/:id`

SnapOtter löscht Benutzer über SCIM nicht endgültig. Stattdessen führt DELETE eine sanfte Deaktivierung durch:

1. Die Rolle des Benutzers wird von ihrem aktuellen Wert (z. B. `editor`) auf `disabled:editor` geändert, wobei die ursprüngliche Rolle erhalten bleibt.
2. Das Passwort des Benutzers wird gelöscht.
3. Alle aktiven Sitzungen werden widerrufen.
4. Alle API-Schlüssel werden widerrufen.

Der Benutzer kann sich nicht mehr anmelden und keine API-Schlüssel mehr verwenden. Seine Daten (Dateien, Verlauf) bleiben erhalten.

### Benutzer reaktivieren {#reactivate-user}

Um einen zuvor deaktivierten Benutzer zu reaktivieren, senden Sie eine `PUT`- oder `PATCH`-Anfrage mit `active: true`. SnapOtter stellt die ursprüngliche Rolle von vor der Deaktivierung wieder her (z. B. wird aus `disabled:editor` wieder `editor`). Wenn die ursprüngliche Rolle nicht ermittelt werden kann, wird auf `user` zurückgegriffen.

::: details Beispiel: Deaktivieren und Reaktivieren per PATCH
```json
// Deactivate
{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [
    { "op": "replace", "path": "active", "value": false }
  ]
}

// Reactivate
{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [
    { "op": "replace", "path": "active", "value": true }
  ]
}
```
:::

## Gruppenoperationen {#group-operations}

SCIM-Groups werden SnapOtter-Teams zugeordnet. Das Erstellen einer Gruppe erstellt ein Team. Die Gruppenmitgliedschaft steuert, zu welchem Team ein Benutzer gehört.

### Gruppe erstellen {#create-group}

`POST /api/v1/scim/v2/Groups`

Erforderlich: `displayName`. Optional: `members` (Array von `{ value: userId }`).

### Gruppen auflisten und filtern {#list-and-filter-groups}

`GET /api/v1/scim/v2/Groups`

Die Filterung unterstützt nur `displayName eq "..."`. Paginiert mit `startIndex` und `count` (maximal 200 Ergebnisse pro Seite).

### Gruppe abrufen {#get-group}

`GET /api/v1/scim/v2/Groups/:id`

### Gruppe ersetzen {#replace-group}

`PUT /api/v1/scim/v2/Groups/:id`

Ersetzt den Gruppennamen und die vollständige Mitgliederliste. Vorhandene Mitglieder, die nicht in der neuen Liste stehen, werden in das Default-Team verschoben.

### Gruppe patchen {#patch-group}

`PATCH /api/v1/scim/v2/Groups/:id`

Unterstützt diese Operationen:

| Operation | Pfad | Effekt |
|---|---|---|
| `add` | `members` | Fügt Benutzer zum Team hinzu |
| `remove` | `members[value eq "userId"]` | Verschiebt den Benutzer in das Default-Team |
| `replace` | `displayName` | Benennt das Team um |
| `replace` | `members` | Ersetzt alle Mitglieder (entfernte Mitglieder werden in das Default-Team verschoben) |

### Gruppe löschen {#delete-group}

`DELETE /api/v1/scim/v2/Groups/:id`

Löscht das Team. Alle Mitglieder des gelöschten Teams werden in das Default-Team verschoben. Benutzer werden nicht deaktiviert oder gelöscht.

## IdP-Einrichtung {#idp-setup}

### Okta {#okta}

1. Öffnen Sie in der Okta-Admin-Konsole Ihre SnapOtter-Anwendung (oder erstellen Sie eine).
2. Gehen Sie zum Tab **Provisioning** und klicken Sie auf **Configure API Integration**.
3. Aktivieren Sie **Enable API Integration** und geben Sie ein:
   - **Base URL**: `https://photos.example.com/api/v1/scim/v2`
   - **API Token**: Das oben erzeugte SCIM-Bearer-Token
4. Klicken Sie auf **Test API Credentials** und dann auf **Save**.
5. Aktivieren Sie unter **Provisioning > To App**:
   - **Create Users**
   - **Update User Attributes**
   - **Deactivate Users**
6. Konfigurieren Sie unter **Push Groups**, welche Okta-Gruppen als SnapOtter-Teams synchronisiert werden sollen.

### Azure AD / Entra ID {#azure-ad-entra-id}

1. Gehen Sie im Azure-Portal zu Ihrer SnapOtter-Enterprise-Anwendung.
2. Gehen Sie zu **Provisioning** und setzen Sie **Provisioning Mode** auf **Automatic**.
3. Geben Sie unter **Admin Credentials** ein:
   - **Tenant URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Secret Token**: Das oben erzeugte SCIM-Bearer-Token
4. Klicken Sie auf **Test Connection** und dann auf **Save**.
5. Konfigurieren Sie unter **Mappings** die Attributzuordnungen für Benutzer und Gruppen. Die Standardwerte funktionieren in der Regel, prüfen Sie aber, dass `userName` wie gewünscht auf `userPrincipalName` oder `mail` abgebildet wird.
6. Setzen Sie **Provisioning Status** auf **On** und speichern Sie.

Azure provisioniert Benutzer und Gruppen in einem festen Synchronisationszyklus (typischerweise alle 40 Minuten).

## Discovery-Endpunkte {#discovery-endpoints}

Diese drei Endpunkte sind ohne Authentifizierung verfügbar und beschreiben die Fähigkeiten des SCIM-Servers:

| Endpunkt | Beschreibung |
|---|---|
| `GET /api/v1/scim/v2/ServiceProviderConfig` | Serverfähigkeiten und unterstützte Funktionen |
| `GET /api/v1/scim/v2/Schemas` | Schemadefinitionen für User und Group |
| `GET /api/v1/scim/v2/ResourceTypes` | Verfügbare Ressourcentypen (User, Group) |

`ServiceProviderConfig` bewirbt diese Fähigkeiten:

| Funktion | Unterstützt |
|---|---|
| Patch | Ja |
| Bulk | Nein |
| Filter | Ja (max. 200 Ergebnisse, nur `eq`-Operator) |
| Passwort ändern | Nein |
| Sort | Nein |
| ETag | Nein |

## Einschränkungen {#limitations}

- **Filterung**: Nur der `eq`-Operator wird unterstützt. Komplexe Filter, die Operatoren `and`/`or`, `co` (enthält) und `sw` (beginnt mit) sind nicht implementiert.
- **Massenoperationen**: Nicht unterstützt.
- **Sort und ETag**: Nicht unterstützt.
- **Rollen**: SCIM kann keine SnapOtter-Rollen zuweisen. Alle provisionierten Benutzer erhalten die Rolle `user`.
- **MAX_USERS**: Die Grenze der Umgebungsvariablen `MAX_USERS` wird bei der SCIM-Benutzererstellung nicht durchgesetzt. Wenn Sie die Benutzeranzahl begrenzen müssen, verwalten Sie die Zuweisungen in Ihrem IdP.
- **Ein Token**: Es kann immer nur ein SCIM-Token gleichzeitig aktiv sein. Wenn mehrere IdPs SCIM-Zugriff benötigen, müssen sie sich das Token teilen.
- **Gruppen sind Teams**: SCIM-Groups entsprechen Teams, nicht Rollen oder Berechtigungsgruppen.

## Fehlerbehebung {#troubleshooting}

### 403 "SCIM provisioning requires an enterprise license with the scim feature" {#_403-scim-provisioning-requires-an-enterprise-license-with-the-scim-feature}

Ihre Lizenz enthält die Funktion `scim` nicht, oder es ist keine Lizenz konfiguriert. SCIM erfordert eine Enterprise-Plan-Lizenz. Stellen Sie sicher, dass [`SNAPOTTER_LICENSE_KEY`](/de/guide/configuration#env-snapotter-license-key) gesetzt ist und die Lizenz die Funktion `scim` enthält.

### 401 "Bearer token required" {#_401-bearer-token-required}

Die SCIM-Anfrage enthielt keinen `Authorization: Bearer <token>`-Header. Prüfen Sie die Provisionierungskonfiguration Ihres IdP.

### 401 "Invalid token" {#_401-invalid-token}

Das Token ist fehlerhaft, verwendet das nicht mehr versionierte Format oder stimmt nicht mit dem gespeicherten Hash überein. Generieren Sie ein aktuelles `so_scim_v2_...`-Token und aktualisieren Sie das Token in den Bereitstellungseinstellungen Ihres IdP.

### 401 "SCIM not configured" {#_401-scim-not-configured}

Es wurde noch kein SCIM-Token erzeugt. Verwenden Sie den Endpunkt `POST /api/v1/enterprise/scim/token`, um eines zu erstellen.

### 409 "User already exists" / "userName already taken" / "externalId already assigned to another user" {#_409-user-already-exists-username-already-taken}

Ein Anlegen (`POST`) liefert 409 mit `detail: "User already exists"`, wenn der Benutzername oder die `externalId` bereits bereitgestellt ist. Das bedeutet meist, dass der IdP ein Anlegen wiederholt, das bereits erfolgreich war. Suchen Sie den vorhandenen Benutzer, bevor Sie es erneut senden.

Eine Aktualisierung (`PUT` oder `PATCH`) nennt das Feld, das kollidiert ist. Ein Benutzername, den ein anderer Benutzer bereits führt, liefert 409 mit `detail: "userName already taken"`; eine `externalId`, die ein anderer Benutzer bereits führt, liefert 409 mit `detail: "externalId already assigned to another user"`. Beide tragen `scimType: "uniqueness"`. Suchen Sie den Benutzer mit dem doppelten Wert in Ihrem IdP und ändern oder entfernen Sie ihn, bevor Sie es erneut versuchen.

### 429 "SCIM rate limit exceeded" {#_429-scim-rate-limit-exceeded}

Der IdP sendet mehr als 1000 Anfragen pro Minute. Das passiert typischerweise während einer großen initialen Synchronisation. Die meisten IdPs wiederholen automatisch, nachdem das Zeitfenster der Ratenbegrenzung zurückgesetzt wurde. Wenn das Problem weiterhin besteht, prüfen Sie das Provisionierungs-Synchronisationsintervall Ihres IdP.

### Benutzer wurden deprovisioniert, aber nicht aus der UI entfernt {#users-deprovisioned-but-not-removed-from-the-ui}

SCIM DELETE ist eine sanfte Deaktivierung. Deaktivierte Benutzer erscheinen weiterhin in der Admin-Benutzerliste mit einem deaktivierten Status. Das ist so beabsichtigt, damit ihre Daten erhalten bleiben. Ihre Rolle wird als `disabled:<original-role>` angezeigt.

### `externalId`-Filter findet einen Benutzer nicht, der sich per OIDC oder SAML anmeldet {#recover-scim-ids-in-oidc-or-saml-users}

Bevor der `externalId` von SCIM eine eigene Spalte bekam (`users.scim_external_id`), schrieb ein SCIM `PUT` oder `PATCH` auf einen Benutzer, der bereits über eine OIDC- oder SAML-Anmeldung verknüpft war, die SCIM-ID in die Anmeldeidentität dieses Benutzers. Die Upgrade-Migration kann diesen Wert nicht von einem echten OIDC-Subject oder einer SAML-NameID unterscheiden und lässt diese Benutzer daher unangetastet. Für sie liefert `filter=externalId eq "..."` nichts zurück, bis der IdP eine weitere Aktualisierung sendet, die `externalId` mitführt.

Wenn Sie nicht auf den IdP warten möchten, kann das Audit-Log die ID belegen. SCIM schreibt eine `SCIM_USER_PROVISIONED`-Zeile mit der `externalId`, mit der es jeden Benutzer angelegt hat. Sobald Sie auf einem Release mit der Spalte `scim_external_id` sind, öffnen Sie `psql` gegen die SnapOtter-Datenbank (der [Leitfaden zur Kontowiederherstellung](./account-recovery.md#older-images-and-fallbacks) zeigt, wie das für beide Setups geht) und lassen sich die Benutzer als Vorschau anzeigen, deren Anmeldeidentität noch dieser ID entspricht:

```sql
SELECT u.id, u.username, u.auth_provider, u.external_id AS scim_id
FROM users u
WHERE u.auth_provider IN ('oidc', 'saml')
  AND u.scim_external_id IS NULL
  AND btrim(u.external_id) <> ''
  AND EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'SCIM_USER_PROVISIONED'
      AND a.details->>'userId' = u.id
      AND a.details->>'externalId' = u.external_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM users o
    WHERE o.id <> u.id
      AND (o.scim_external_id = u.external_id
        OR (o.auth_provider IN ('oidc', 'saml') AND o.external_id = u.external_id))
  );
```

Wenn die Liste richtig aussieht, kopieren Sie die ID in die SCIM-Spalte. Führen Sie das innerhalb von `BEGIN;` aus und prüfen Sie die zurückgegebenen Zeilen, bevor Sie `COMMIT;` ausführen:

```sql
UPDATE users u
SET scim_external_id = u.external_id, updated_at = now()
WHERE u.auth_provider IN ('oidc', 'saml')
  AND u.scim_external_id IS NULL
  AND btrim(u.external_id) <> ''
  AND EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'SCIM_USER_PROVISIONED'
      AND a.details->>'userId' = u.id
      AND a.details->>'externalId' = u.external_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM users o
    WHERE o.id <> u.id
      AND (o.scim_external_id = u.external_id
        OR (o.auth_provider IN ('oidc', 'saml') AND o.external_id = u.external_id))
  )
RETURNING u.id, u.username, u.scim_external_id;
```

Ein zweiter Lauf findet nichts mehr. Die Aktualisierung lässt `external_id` unverändert, weil einige IdPs (darunter Okta) dieselbe ID sowohl als OIDC-`sub` als auch als SCIM-`externalId` senden, und für sie würde ein Löschen die OIDC-Anmeldung brechen. Ein Benutzer, dessen `external_id` tatsächlich die verirrte SCIM-ID ist, scheitert bereits an der Subject-Prüfung. Mit aktiviertem `OIDC_AUTO_LINK_USERS` (oder `SAML_AUTO_LINK_USERS`) verknüpft ihn die nächste Anmeldung mit verifizierter E-Mail so oder so neu.

Einige Benutzer bleiben außer Reichweite und bekommen die ID bei der nächsten Aktualisierung des IdP wieder:

- Benutzer, deren Anmeldeverknüpfung die SCIM-ID ersetzt hat und die danach keinen SCIM-Schreibvorgang mehr erhalten haben, weil ihre `external_id` nicht mehr zur Audit-Zeile passt
- Benutzer, deren Audit-Zeile zur Provisionierung die Aufbewahrungsfrist bereits bereinigt hat
- Benutzer, deren `externalId` der IdP nach dem Anlegen geändert hat (Update-Zeilen halten fest, welche Felder sich geändert haben, nicht ihre Werte)
- zwei Benutzer mit derselben ID, die die Abfrage überspringt, damit der eindeutige Index nicht abbricht; die Vorschau ohne ihre letzte Klausel listet sie auf, und welcher von beiden die ID besitzt, ist Ihre Entscheidung
