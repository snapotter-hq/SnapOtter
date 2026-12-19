---
description: "Konfigurera SCIM 2.0-provisionering för att synkronisera användare och grupper från din identitetsleverantör till SnapOtter. Täcker Okta, Azure AD / Entra ID och anpassade integrationer."
i18n_source_hash: 23d21f09c0e0
i18n_provenance: machine
i18n_output_hash: 262236d619c1
i18n_hash_version: 2
---

# SCIM-provisionering {#scim-provisioning}

SnapOtter implementerar SCIM 2.0 (System for Cross-domain Identity Management) för automatiserad provisionering av användare och grupper. Din identitetsleverantör kan skapa, uppdatera, inaktivera och återaktivera användarkonton och synkronisera gruppmedlemskap automatiskt.

::: tip Enterprise-funktion
SCIM-provisionering kräver en **enterprise**-licens med funktionen `scim`. Den är inte tillgänglig i team-planen. Utan funktionen returnerar alla SCIM-slutpunkter (utom discovery) 403.
:::

## Förutsättningar {#prerequisites}

- En körande SnapOtter-instans nåbar på en publik URL
- En enterprise-licensnyckel med funktionen `scim`
- Ett inbyggt SnapOtter `admin`-konto med dess fulla effektiva behörighetsuppsättning. En delegerad anpassad roll eller en admin API-nyckel som saknar administratörsbehörighet kan inte generera eller återkalla den globala SCIM-tokenen.
- Administratörsåtkomst till din identitetsleverantörs provisioneringsinställningar

## Snabbstart {#quick-start}

1. Generera en SCIM-bearer-token:

```bash
curl -X POST https://photos.example.com/api/v1/enterprise/scim/token \
  -H "Cookie: snapotter-session=YOUR_SESSION" \
  -H "Content-Type: application/json"
```

Svaret innehåller token. Spara den omedelbart; den kan inte hämtas igen.

```json
{
  "token": "so_scim_v2_a1b2c3d4e5f6...",
  "message": "Save this token - it cannot be retrieved again"
}
```

2. Konfigurera SCIM-provisionering i din identitetsleverantör med:
   - **Bas-URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Autentisering**: Bearer-token (klistra in token från steg 1)

## Autentisering {#authentication}

SCIM-slutpunkter använder en dedikerad Bearer-token, separat från användarsessioner och API-nycklar.

### Generera en token {#generating-a-token}

`POST /api/v1/enterprise/scim/token` genererar en ny SCIM-token. Eftersom token kan tillhandahålla och mutera användare över instansen, kräver denna slutpunkt den inbyggda `admin`-rollen med den fullständiga effektiva administratörsbehörighetsuppsättningen. Att ha `users:manage` i en anpassad roll är inte tillräckligt.

Token returneras i klartext exakt en gång. SnapOtter lagrar endast en scrypt-hash. Om du tappar bort token, återkalla den och generera en ny.

Endast en SCIM-token är aktiv åt gången. Att generera en ny token ersätter den föregående.

::: warning Återutgivning av token efter uppgradering
Äldre oversionerade SCIM-tokens avvisas. Efter att ha uppgraderat till en version som utfärdar `so_scim_v2_...`-tokens, generera en ny token och uppdatera din identitetsleverantör innan du återupptar provisioneringen.
:::

### Återkalla en token {#revoking-a-token}

`DELETE /api/v1/enterprise/scim/token` återkallar den aktuella SCIM-tokenen. Den har samma fullständiga inbyggda administratörskrav som tokengenerering.

### Hastighetsbegränsning {#rate-limiting}

SCIM-slutpunkter är hastighetsbegränsade till 1000 förfrågningar per minut per token. Att överskrida denna gräns returnerar HTTP 429.

## Stödda resurser {#supported-resources}

| SCIM-resurs | SnapOtter-koncept | Skapa | Läsa | Uppdatera | Radera |
|---|---|---|---|---|---|
| User | Användarkonto | Ja | Ja | Ja | Mjuk radering |
| Group | Team | Ja | Ja | Ja | Ja |

::: warning 
SCIM-grupper mappar till SnapOtter-**team**, inte roller. SCIM kan inte ange en användares roll. Alla användare som skapas via SCIM tilldelas rollen `user`. För att ändra en användares roll, använd SnapOtters administratörsgränssnitt.
:::

## Användaroperationer {#user-operations}

### Skapa användare {#create-user}

`POST /api/v1/scim/v2/Users`

Skapar ett nytt användarkonto med `authProvider` satt till `scim` och rollen `user`. Användaren tilldelas Default-teamet. Om `active` är `false` sätts rollen till `disabled` istället.

Obligatoriska attribut: `userName`. Valfria: `externalId`, `emails`, `active` (standard `true`).

### Lista och filtrera användare {#list-and-filter-users}

`GET /api/v1/scim/v2/Users`

Returnerar en paginerad lista över användare. Stöder frågeparametrarna `startIndex` och `count` (maximalt 200 resultat per sida).

Filtrering stöder endast `eq` (lika med), på dessa attribut:

- `userName eq "jane"`
- `externalId eq "ext-12345"`

Andra filteroperatorer och attribut returnerar HTTP 400.

### Hämta användare {#get-user}

`GET /api/v1/scim/v2/Users/:id`

Returnerar en enskild användare via deras SnapOtter-användar-ID.

### Ersätt användare {#replace-user}

`PUT /api/v1/scim/v2/Users/:id`

Ersätter användarens attribut. Stöder `userName`, `externalId`, `emails` och `active`. Både `userName` och `externalId` kontrolleras för konflikter med andra SCIM-användare. Ett användarnamn som redan används av en annan användare returnerar 409 med `detail: "userName already taken"`; en `externalId` som redan används av en annan användare returnerar 409 med `detail: "externalId already assigned to another user"`. Båda innehåller `scimType: "uniqueness"`.

### Patcha användare {#patch-user}

`PATCH /api/v1/scim/v2/Users/:id`

Partiell uppdatering med SCIM PatchOp. Stödda operationer:

| Operation | Sökvägar |
|---|---|
| `replace` | `active`, `userName`, `externalId`, `emails`, `emails[type eq "work"].value`, `name.formatted`, `displayName` |
| `add` | Samma som `replace` |
| `remove` | `externalId`, `emails` |

Sökvägarna `name.formatted` och `displayName` accepteras för kompatibilitet men har ingen bestående effekt (SnapOtter lagrar inte ett separat visningsnamn).

Valuelösa `replace`-operationer (där värdet är ett objekt utan `path`) stöds också, med nycklarna `userName`, `externalId`, `emails` och `active`.

### Inaktivera användare (mjuk radering) {#deactivate-user-soft-delete}

`DELETE /api/v1/scim/v2/Users/:id`

SnapOtter hårdraderar inte användare via SCIM. Istället utför DELETE en mjuk inaktivering:

1. Användarens roll ändras från sitt aktuella värde (t.ex. `editor`) till `disabled:editor`, vilket bevarar den ursprungliga rollen.
2. Användarens lösenord rensas.
3. Alla aktiva sessioner återkallas.
4. Alla API-nycklar återkallas.

Användaren kan inte längre logga in eller använda några API-nycklar. Deras data (filer, historik) behålls.

### Återaktivera användare {#reactivate-user}

För att återaktivera en tidigare inaktiverad användare, skicka en `PUT`- eller `PATCH`-förfrågan med `active: true`. SnapOtter återställer den ursprungliga rollen från före inaktiveringen (t.ex. blir `disabled:editor` `editor` igen). Om den ursprungliga rollen inte kan fastställas faller den tillbaka på `user`.

::: details Exempel: inaktivera och återaktivera via PATCH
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

## Gruppoperationer {#group-operations}

SCIM-grupper mappar till SnapOtter-team. Att skapa en grupp skapar ett team. Gruppmedlemskap styr vilket team en användare tillhör.

### Skapa grupp {#create-group}

`POST /api/v1/scim/v2/Groups`

Obligatoriskt: `displayName`. Valfritt: `members` (array av `{ value: userId }`).

### Lista och filtrera grupper {#list-and-filter-groups}

`GET /api/v1/scim/v2/Groups`

Filtrering stöder endast `displayName eq "..."`. Paginerad med `startIndex` och `count` (maximalt 200 resultat per sida).

### Hämta grupp {#get-group}

`GET /api/v1/scim/v2/Groups/:id`

### Ersätt grupp {#replace-group}

`PUT /api/v1/scim/v2/Groups/:id`

Ersätter gruppnamnet och hela medlemslistan. Befintliga medlemmar som inte finns i den nya listan flyttas till Default-teamet.

### Patcha grupp {#patch-group}

`PATCH /api/v1/scim/v2/Groups/:id`

Stöder dessa operationer:

| Operation | Sökväg | Effekt |
|---|---|---|
| `add` | `members` | Lägger till användare i teamet |
| `remove` | `members[value eq "userId"]` | Flyttar användaren till Default-teamet |
| `replace` | `displayName` | Byter namn på teamet |
| `replace` | `members` | Ersätter alla medlemmar (borttagna medlemmar flyttas till Default-teamet) |

### Radera grupp {#delete-group}

`DELETE /api/v1/scim/v2/Groups/:id`

Raderar teamet. Alla medlemmar i det raderade teamet flyttas till Default-teamet. Användare inaktiveras eller raderas inte.

## IdP-konfiguration {#idp-setup}

### Okta {#okta}

1. Öppna din SnapOtter-applikation i Okta-administratörskonsolen (eller skapa en).
2. Gå till fliken **Provisioning** och klicka på **Configure API Integration**.
3. Kryssa i **Enable API Integration** och ange:
   - **Bas-URL**: `https://photos.example.com/api/v1/scim/v2`
   - **API-token**: SCIM-bearer-token som genererades ovan
4. Klicka på **Test API Credentials** och sedan på **Save**.
5. Under **Provisioning > To App**, aktivera:
   - **Create Users**
   - **Update User Attributes**
   - **Deactivate Users**
6. Under **Push Groups**, konfigurera vilka Okta-grupper som ska synkroniseras som SnapOtter-team.

### Azure AD / Entra ID {#azure-ad-entra-id}

1. Gå till din SnapOtter enterprise-applikation i Azure-portalen.
2. Gå till **Provisioning** och sätt **Provisioning Mode** till **Automatic**.
3. Under **Admin Credentials**, ange:
   - **Tenant URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Secret Token**: SCIM-bearer-token som genererades ovan
4. Klicka på **Test Connection** och sedan på **Save**.
5. Under **Mappings**, konfigurera attributmappningarna för användare och grupper. Standardvärdena fungerar vanligtvis, men verifiera att `userName` mappar till `userPrincipalName` eller `mail` som önskat.
6. Sätt **Provisioning Status** till **On** och spara.

Azure provisionerar användare och grupper på en fast synkroniseringscykel (vanligtvis var 40:e minut).

## Discovery-slutpunkter {#discovery-endpoints}

Dessa tre slutpunkter är tillgängliga utan autentisering och beskriver SCIM-serverns kapaciteter:

| Slutpunkt | Beskrivning |
|---|---|
| `GET /api/v1/scim/v2/ServiceProviderConfig` | Serverkapaciteter och stödda funktioner |
| `GET /api/v1/scim/v2/Schemas` | Schemadefinitioner för User och Group |
| `GET /api/v1/scim/v2/ResourceTypes` | Tillgängliga resurstyper (User, Group) |

`ServiceProviderConfig` annonserar dessa kapaciteter:

| Funktion | Stöds |
|---|---|
| Patch | Ja |
| Bulk | Nej |
| Filter | Ja (max 200 resultat, endast operatorn `eq`) |
| Byt lösenord | Nej |
| Sortera | Nej |
| ETag | Nej |

## Begränsningar {#limitations}

- **Filtrering**: Endast operatorn `eq` stöds. Komplexa filter, operatorerna `and`/`or`, `co` (innehåller) och `sw` (börjar med) är inte implementerade.
- **Bulkoperationer**: Stöds inte.
- **Sortering och ETag**: Stöds inte.
- **Roller**: SCIM kan inte tilldela SnapOtter-roller. Alla provisionerade användare får rollen `user`.
- **MAX_USERS**: Gränsen från miljövariabeln `MAX_USERS` tillämpas inte vid SCIM-användarskapande. Om du behöver begränsa antalet användare, hantera tilldelningarna i din IdP.
- **En token**: Endast en SCIM-token kan vara aktiv åt gången. Om flera IdP:er behöver SCIM-åtkomst måste de dela token.
- **Grupper är team**: SCIM-grupper motsvarar team, inte roller eller behörighetsgrupper.

## Felsökning {#troubleshooting}

### 403 "SCIM provisioning requires an enterprise license with the scim feature" {#_403-scim-provisioning-requires-an-enterprise-license-with-the-scim-feature}

Din licens inkluderar inte funktionen `scim`, eller så är ingen licens konfigurerad. SCIM kräver en enterprise-planlicens. Verifiera att [`SNAPOTTER_LICENSE_KEY`](/sv/guide/configuration#env-snapotter-license-key) är satt och att licensen inkluderar funktionen `scim`.

### 401 "Bearer token required" {#_401-bearer-token-required}

SCIM-förfrågan inkluderade inte en `Authorization: Bearer <token>`-header. Kontrollera din IdP:s provisioneringskonfiguration.

### 401 "Invalid token" {#_401-invalid-token}

Tokenen är felaktigt formaterad, använder det gamla oversionerade formatet eller matchar inte den lagrade hashen. Generera en aktuell `so_scim_v2_...`-token och uppdatera token i din IdP:s provisioneringsinställningar.

### 401 "SCIM not configured" {#_401-scim-not-configured}

Ingen SCIM-token har genererats ännu. Använd slutpunkten `POST /api/v1/enterprise/scim/token` för att skapa en.

### 409 "User already exists" / "userName already taken" / "externalId already assigned to another user" {#_409-user-already-exists-username-already-taken}

En skapning (`POST`) returnerar 409 med `detail: "User already exists"` när användarnamnet eller `externalId` redan är etablerat. Det betyder oftast att IdP:t försöker igen med en skapning som redan lyckats, så slå upp den befintliga användaren innan du skickar den igen.

En uppdatering (`PUT` eller `PATCH`) namnger fältet som krockade. Ett användarnamn som redan används av en annan användare returnerar 409 med `detail: "userName already taken"`; en `externalId` som redan används av en annan användare returnerar 409 med `detail: "externalId already assigned to another user"`. Båda innehåller `scimType: "uniqueness"`. Hitta användaren med det dubbla värdet i din IdP och ändra eller rensa det innan du försöker igen.

### 429 "SCIM rate limit exceeded" {#_429-scim-rate-limit-exceeded}

IdP:n skickar mer än 1000 förfrågningar per minut. Detta händer vanligtvis under en stor initial synkronisering. De flesta IdP:er gör automatiskt om försöket efter att hastighetsbegränsningsfönstret återställts. Om problemet kvarstår, kontrollera din IdP:s provisioneringssynkroniseringsintervall.

### Användare avprovisionerade men inte borttagna från gränssnittet {#users-deprovisioned-but-not-removed-from-the-ui}

SCIM DELETE är en mjuk inaktivering. Inaktiverade användare visas fortfarande i administratörens användarlista med en inaktiverad status. Detta är avsiktligt så att deras data bevaras. Deras roll visas som `disabled:<original-role>`.

### `externalId`-filtret missar en användare som loggar in med OIDC eller SAML {#recover-scim-ids-in-oidc-or-saml-users}

Innan SCIM:s `externalId` fick en egen kolumn (`users.scim_external_id`) skrev en SCIM `PUT` eller `PATCH` på en användare som en OIDC- eller SAML-inloggning redan hade länkat SCIM-id:t till användarens inloggningsidentitet. Uppgraderingsmigreringen kan inte skilja det värdet från ett riktigt OIDC-subjekt eller SAML-NameID, så den lämnar dessa användare i fred. För dem returnerar `filter=externalId eq "..."` ingenting förrän IdP:n skickar en ny uppdatering som bär `externalId`.

Om du hellre vill slippa vänta på IdP:n kan granskningsloggen intyga id:t. SCIM skriver en `SCIM_USER_PROVISIONED`-rad med det `externalId` som varje användare skapades med. När du kör en version som har kolumnen `scim_external_id`, öppna `psql` mot SnapOtter-databasen ([guiden för kontoåterställning](./account-recovery.md#older-images-and-fallbacks) visar hur för båda uppsättningarna) och förhandsgranska de användare vars inloggningsidentitet fortfarande är lika med det id:t:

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

Om listan ser rätt ut, kopiera id:t till SCIM-kolumnen. Kör det inom `BEGIN;` och kontrollera de returnerade raderna innan du gör `COMMIT;`:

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

En andra körning matchar ingenting. Uppdateringen lämnar `external_id` som det är, eftersom vissa IdP:er (Okta bland dem) skickar samma id som både OIDC-`sub` och SCIM-`externalId`, och för dem skulle en rensning bryta OIDC-inloggningen. En användare vars `external_id` verkligen är det felaktiga SCIM-id:t misslyckas redan med subjektmatchningen. Med `OIDC_AUTO_LINK_USERS` (eller `SAML_AUTO_LINK_USERS`) påslaget länkas de om vid nästa inloggning med en verifierad e-postadress, oavsett vilket.

Vissa användare förblir utom räckhåll och plockar upp id:t igen från IdP:ns nästa uppdatering:

- användare vars inloggningslänk ersatte SCIM-id:t och som inte fick någon SCIM-skrivning efteråt, eftersom deras `external_id` inte längre matchar granskningsraden
- användare vars provisioneringsrad redan har rensats av granskningsloggens lagringstid
- användare vars `externalId` IdP:n ändrade efter att de skapades (uppdateringsrader registrerar vilka fält som ändrades, inte deras värden)
- två användare som har samma id, vilket frågan hoppar över så att det unika indexet inte kan avbryta den; förhandsgranskningen utan sitt sista villkor listar dem, och vilken av dem som äger id:t är ditt beslut
