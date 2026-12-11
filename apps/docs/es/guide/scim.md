---
description: "Configura el aprovisionamiento SCIM 2.0 para sincronizar usuarios y grupos desde tu proveedor de identidad hacia SnapOtter. Cubre Okta, Azure AD / Entra ID e integraciones personalizadas."
i18n_source_hash: 23d21f09c0e0
i18n_provenance: machine
i18n_output_hash: 0629c80a854d
i18n_hash_version: 2
---

# Aprovisionamiento SCIM {#scim-provisioning}

SnapOtter implementa SCIM 2.0 (System for Cross-domain Identity Management) para el aprovisionamiento automatizado de usuarios y grupos. Tu proveedor de identidad puede crear, actualizar, desactivar y reactivar cuentas de usuario y sincronizar la pertenencia a grupos automáticamente.

::: tip Función enterprise
El aprovisionamiento SCIM requiere una licencia **enterprise** con la función `scim`. No está disponible en el plan team. Sin la función, todos los endpoints SCIM (excepto discovery) devuelven 403.
:::

## Requisitos previos {#prerequisites}

- Una instancia de SnapOtter en ejecución accesible en una URL pública
- Una clave de licencia enterprise con la función `scim`
- Una cuenta SnapOtter `admin` integrada con su conjunto completo de permisos efectivos. Una función personalizada delegada o una clave API de administrador a la que le falta algún permiso de administrador no pueden generar ni revocar el token SCIM global.
- Acceso de administrador a la configuración de aprovisionamiento de tu proveedor de identidad

## Inicio rápido {#quick-start}

1. Genera un token bearer de SCIM:

```bash
curl -X POST https://photos.example.com/api/v1/enterprise/scim/token \
  -H "Cookie: snapotter-session=YOUR_SESSION" \
  -H "Content-Type: application/json"
```

La respuesta contiene el token. Guárdalo de inmediato; no se puede recuperar de nuevo.

```json
{
  "token": "so_scim_v2_a1b2c3d4e5f6...",
  "message": "Save this token - it cannot be retrieved again"
}
```

2. En tu proveedor de identidad, configura el aprovisionamiento SCIM con:
   - **Base URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Autenticación**: token bearer (pega el token del paso 1)

## Autenticación {#authentication}

Los endpoints SCIM usan un token Bearer dedicado, independiente de las sesiones de usuario y de las claves de API.

### Generar un token {#generating-a-token}

`POST /api/v1/enterprise/scim/token` genera un nuevo token SCIM. Debido a que el token puede aprovisionar y mutar usuarios en la instancia, este punto final requiere el rol `admin` integrado con el conjunto completo de permisos de administrador efectivo. Mantener a `users:manage` en una función personalizada no es suficiente.

El token se devuelve en texto plano exactamente una vez. SnapOtter almacena solo un hash scrypt. Si pierdes el token, revócalo y genera uno nuevo.

Solo hay un token SCIM activo a la vez. Generar un token nuevo reemplaza al anterior.

::: warning Reemisión de token después de la actualización
Los tokens SCIM heredados y no versionados se rechazan. Después de actualizar a una versión que emite tokens `so_scim_v2_...`, genere un token nuevo y actualice su proveedor de identidad antes de reanudar el aprovisionamiento.
:::

### Revocar un token {#revoking-a-token}

`DELETE /api/v1/enterprise/scim/token` revoca el token SCIM actual. Tiene los mismos requisitos de administración integrados que la generación de tokens.

### Limitación de tasa {#rate-limiting}

Los endpoints SCIM están limitados a 1000 solicitudes por minuto por token. Superar este límite devuelve HTTP 429.

## Recursos admitidos {#supported-resources}

| Recurso SCIM | Concepto de SnapOtter | Crear | Leer | Actualizar | Eliminar |
|---|---|---|---|---|---|
| User | Cuenta de usuario | Sí | Sí | Sí | Eliminación lógica |
| Group | Equipo | Sí | Sí | Sí | Sí |

::: warning 
Los Groups de SCIM se corresponden con los **equipos** de SnapOtter, no con roles. SCIM no puede establecer el rol de un usuario. Todos los usuarios creados vía SCIM reciben el rol `user`. Para cambiar el rol de un usuario, usa la interfaz de administración de SnapOtter.
:::

## Operaciones de usuario {#user-operations}

### Crear usuario {#create-user}

`POST /api/v1/scim/v2/Users`

Crea una nueva cuenta de usuario con `authProvider` establecido en `scim` y el rol `user`. El usuario se asigna al equipo Default. Si `active` es `false`, el rol se establece en `disabled` en su lugar.

Atributos obligatorios: `userName`. Opcionales: `externalId`, `emails`, `active` (por defecto `true`).

### Listar y filtrar usuarios {#list-and-filter-users}

`GET /api/v1/scim/v2/Users`

Devuelve una lista paginada de usuarios. Admite los parámetros de consulta `startIndex` y `count` (máximo 200 resultados por página).

El filtrado admite solo `eq` (igual), sobre estos atributos:

- `userName eq "jane"`
- `externalId eq "ext-12345"`

Otros operadores de filtro y atributos devuelven HTTP 400.

### Obtener usuario {#get-user}

`GET /api/v1/scim/v2/Users/:id`

Devuelve un único usuario por su ID de usuario de SnapOtter.

### Reemplazar usuario {#replace-user}

`PUT /api/v1/scim/v2/Users/:id`

Reemplaza los atributos del usuario. Admite `userName`, `externalId`, `emails` y `active`. Tanto `userName` como `externalId` se comprueban en busca de conflictos con otros usuarios SCIM. Un nombre de usuario que ya usa otro usuario devuelve 409 con `detail: "userName already taken"`; un `externalId` que ya usa otro usuario devuelve 409 con `detail: "externalId already assigned to another user"`. Ambos incluyen `scimType: "uniqueness"`.

### Aplicar patch a un usuario {#patch-user}

`PATCH /api/v1/scim/v2/Users/:id`

Actualización parcial mediante SCIM PatchOp. Operaciones admitidas:

| Operación | Rutas |
|---|---|
| `replace` | `active`, `userName`, `externalId`, `emails`, `emails[type eq "work"].value`, `name.formatted`, `displayName` |
| `add` | Igual que `replace` |
| `remove` | `externalId`, `emails` |

Las rutas `name.formatted` y `displayName` se aceptan por compatibilidad, pero no tienen efecto persistente (SnapOtter no almacena un nombre para mostrar por separado).

Las operaciones `replace` sin valor (donde el valor es un objeto sin un `path`) también se admiten, con las claves `userName`, `externalId`, `emails` y `active`.

### Desactivar usuario (eliminación lógica) {#deactivate-user-soft-delete}

`DELETE /api/v1/scim/v2/Users/:id`

SnapOtter no elimina usuarios de forma definitiva vía SCIM. En su lugar, DELETE realiza una desactivación lógica:

1. El rol del usuario se cambia de su valor actual (p. ej. `editor`) a `disabled:editor`, preservando el rol original.
2. Se borra la contraseña del usuario.
3. Se revocan todas las sesiones activas.
4. Se revocan todas las claves de API.

El usuario ya no puede iniciar sesión ni usar ninguna clave de API. Sus datos (archivos, historial) se conservan.

### Reactivar usuario {#reactivate-user}

Para reactivar un usuario previamente desactivado, envía una solicitud `PUT` o `PATCH` con `active: true`. SnapOtter restaura el rol original de antes de la desactivación (p. ej. `disabled:editor` vuelve a ser `editor`). Si no se puede determinar el rol original, se recurre a `user`.

::: details Ejemplo: desactivar y reactivar vía PATCH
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

## Operaciones de grupo {#group-operations}

Los Groups de SCIM se corresponden con los equipos de SnapOtter. Crear un grupo crea un equipo. La pertenencia al grupo controla a qué equipo pertenece un usuario.

### Crear grupo {#create-group}

`POST /api/v1/scim/v2/Groups`

Obligatorio: `displayName`. Opcional: `members` (array de `{ value: userId }`).

### Listar y filtrar grupos {#list-and-filter-groups}

`GET /api/v1/scim/v2/Groups`

El filtrado admite solo `displayName eq "..."`. Paginado con `startIndex` y `count` (máximo 200 resultados por página).

### Obtener grupo {#get-group}

`GET /api/v1/scim/v2/Groups/:id`

### Reemplazar grupo {#replace-group}

`PUT /api/v1/scim/v2/Groups/:id`

Reemplaza el nombre del grupo y la lista completa de miembros. Los miembros existentes que no estén en la nueva lista se trasladan al equipo Default.

### Aplicar patch a un grupo {#patch-group}

`PATCH /api/v1/scim/v2/Groups/:id`

Admite estas operaciones:

| Operación | Ruta | Efecto |
|---|---|---|
| `add` | `members` | Añade usuarios al equipo |
| `remove` | `members[value eq "userId"]` | Traslada al usuario al equipo Default |
| `replace` | `displayName` | Renombra el equipo |
| `replace` | `members` | Reemplaza todos los miembros (los miembros eliminados pasan al equipo Default) |

### Eliminar grupo {#delete-group}

`DELETE /api/v1/scim/v2/Groups/:id`

Elimina el equipo. Todos los miembros del equipo eliminado se trasladan al equipo Default. Los usuarios no se desactivan ni se eliminan.

## Configuración del IdP {#idp-setup}

### Okta {#okta}

1. En la consola de administración de Okta, abre tu aplicación de SnapOtter (o crea una).
2. Ve a la pestaña **Provisioning** y haz clic en **Configure API Integration**.
3. Marca **Enable API Integration** e introduce:
   - **Base URL**: `https://photos.example.com/api/v1/scim/v2`
   - **API Token**: el token bearer de SCIM generado anteriormente
4. Haz clic en **Test API Credentials** y luego en **Save**.
5. En **Provisioning > To App**, habilita:
   - **Create Users**
   - **Update User Attributes**
   - **Deactivate Users**
6. En **Push Groups**, configura qué grupos de Okta sincronizar como equipos de SnapOtter.

### Azure AD / Entra ID {#azure-ad-entra-id}

1. En el portal de Azure, ve a tu aplicación empresarial de SnapOtter.
2. Ve a **Provisioning** y establece **Provisioning Mode** en **Automatic**.
3. En **Admin Credentials**, introduce:
   - **Tenant URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Secret Token**: el token bearer de SCIM generado anteriormente
4. Haz clic en **Test Connection** y luego en **Save**.
5. En **Mappings**, configura las asignaciones de atributos de usuario y de grupo. Los valores por defecto suelen funcionar, pero verifica que `userName` se asigne a `userPrincipalName` o `mail` según prefieras.
6. Establece **Provisioning Status** en **On** y guarda.

Azure aprovisiona usuarios y grupos en un ciclo de sincronización fijo (normalmente cada 40 minutos).

## Endpoints de discovery {#discovery-endpoints}

Estos tres endpoints están disponibles sin autenticación y describen las capacidades del servidor SCIM:

| Endpoint | Descripción |
|---|---|
| `GET /api/v1/scim/v2/ServiceProviderConfig` | Capacidades del servidor y funciones admitidas |
| `GET /api/v1/scim/v2/Schemas` | Definiciones de esquema de User y Group |
| `GET /api/v1/scim/v2/ResourceTypes` | Tipos de recurso disponibles (User, Group) |

El `ServiceProviderConfig` anuncia estas capacidades:

| Función | Admitida |
|---|---|
| Patch | Sí |
| Bulk | No |
| Filter | Sí (máx. 200 resultados, solo el operador `eq`) |
| Change password | No |
| Sort | No |
| ETag | No |

## Limitaciones {#limitations}

- **Filtrado**: solo se admite el operador `eq`. Los filtros complejos, los operadores `and`/`or`, `co` (contiene) y `sw` (empieza por) no están implementados.
- **Operaciones bulk**: no se admiten.
- **Sort y ETag**: no se admiten.
- **Roles**: SCIM no puede asignar roles de SnapOtter. Todos los usuarios aprovisionados reciben el rol `user`.
- **MAX_USERS**: el límite de la variable de entorno `MAX_USERS` no se aplica en la creación de usuarios vía SCIM. Si necesitas limitar el número de usuarios, gestiona las asignaciones en tu IdP.
- **Un solo token**: solo puede haber un token SCIM activo a la vez. Si varios IdP necesitan acceso SCIM, deben compartir el token.
- **Los grupos son equipos**: los Groups de SCIM se corresponden con equipos, no con roles ni grupos de permisos.

## Solución de problemas {#troubleshooting}

### 403 "SCIM provisioning requires an enterprise license with the scim feature" {#_403-scim-provisioning-requires-an-enterprise-license-with-the-scim-feature}

Tu licencia no incluye la función `scim`, o no hay ninguna licencia configurada. SCIM requiere una licencia de plan enterprise. Verifica que [`SNAPOTTER_LICENSE_KEY`](/es/guide/configuration#env-snapotter-license-key) esté establecido y que la licencia incluya la función `scim`.

### 401 "Bearer token required" {#_401-bearer-token-required}

La solicitud SCIM no incluía una cabecera `Authorization: Bearer <token>`. Comprueba la configuración de aprovisionamiento de tu IdP.

### 401 "Invalid token" {#_401-invalid-token}

El token tiene un formato incorrecto, utiliza el formato no versionado retirado o no coincide con el hash almacenado. Genere un token `so_scim_v2_...` actual y actualícelo en la configuración de aprovisionamiento de su IdP.

### 401 "SCIM not configured" {#_401-scim-not-configured}

Aún no se ha generado ningún token SCIM. Usa el endpoint `POST /api/v1/enterprise/scim/token` para crear uno.

### 409 "User already exists" / "userName already taken" / "externalId already assigned to another user" {#_409-user-already-exists-username-already-taken}

Una creación (`POST`) devuelve 409 con `detail: "User already exists"` cuando el nombre de usuario o el `externalId` ya están aprovisionados. Normalmente significa que el IdP reintenta una creación que ya se completó, así que busca el usuario existente antes de volver a enviarla.

Una actualización (`PUT` o `PATCH`) indica el campo que entró en conflicto. Un nombre de usuario que ya usa otro usuario devuelve 409 con `detail: "userName already taken"`; un `externalId` que ya usa otro usuario devuelve 409 con `detail: "externalId already assigned to another user"`. Ambos incluyen `scimType: "uniqueness"`. Busca en tu IdP el usuario que tiene el valor duplicado y cámbialo o bórralo antes de reintentar.

### 429 "SCIM rate limit exceeded" {#_429-scim-rate-limit-exceeded}

El IdP está enviando más de 1000 solicitudes por minuto. Esto suele ocurrir durante una gran sincronización inicial. La mayoría de los IdP reintentan automáticamente cuando se reinicia la ventana de límite de tasa. Si el problema persiste, comprueba el intervalo de sincronización de aprovisionamiento de tu IdP.

### Usuarios desaprovisionados pero no eliminados de la interfaz {#users-deprovisioned-but-not-removed-from-the-ui}

DELETE de SCIM es una desactivación lógica. Los usuarios desactivados siguen apareciendo en la lista de usuarios del administrador con un estado deshabilitado. Esto es intencionado para preservar sus datos. Su rol se muestra como `disabled:<original-role>`.

### El filtro `externalId` no encuentra a un usuario que inicia sesión con OIDC o SAML {#recover-scim-ids-in-oidc-or-saml-users}

Antes de que el `externalId` de SCIM tuviera su propia columna (`users.scim_external_id`), un `PUT` o `PATCH` de SCIM sobre un usuario que ya se había vinculado mediante un inicio de sesión OIDC o SAML escribía el id de SCIM en la identidad de inicio de sesión de ese usuario. La migración de actualización no puede distinguir ese valor de un subject de OIDC o un NameID de SAML reales, así que deja a esos usuarios intactos. Para ellos, `filter=externalId eq "..."` no devuelve nada hasta que el IdP envíe otra actualización que incluya `externalId`.

Si prefieres no esperar al IdP, el registro de auditoría puede avalar el id. SCIM escribe una fila `SCIM_USER_PROVISIONED` con el `externalId` con el que creó cada usuario. Cuando estés en una versión que tenga la columna `scim_external_id`, abre `psql` contra la base de datos de SnapOtter (la [guía de recuperación de cuentas](./account-recovery.md#older-images-and-fallbacks) muestra cómo hacerlo en ambas configuraciones) y previsualiza los usuarios cuya identidad de inicio de sesión sigue siendo igual a ese id:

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

Si la lista parece correcta, copia el id en la columna de SCIM. Ejecútalo dentro de `BEGIN;` y comprueba las filas devueltas antes de hacer `COMMIT;`:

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

Una segunda ejecución no coincide con nada. La actualización deja `external_id` como está, porque algunos IdP (Okta entre ellos) envían el mismo id tanto como `sub` de OIDC como `externalId` de SCIM, y para ellos borrarlo rompería el inicio de sesión OIDC. Un usuario cuyo `external_id` sea realmente el id de SCIM extraviado ya falla la coincidencia de subject. Con `OIDC_AUTO_LINK_USERS` (o `SAML_AUTO_LINK_USERS`) activado, su siguiente inicio de sesión con un correo verificado los vuelve a vincular en cualquier caso.

Algunos usuarios quedan fuera de alcance y recuperan el id con la siguiente actualización del IdP:

- los usuarios cuyo vínculo de inicio de sesión reemplazó el id de SCIM y que no recibieron ninguna escritura de SCIM después, ya que su `external_id` ya no coincide con la fila de auditoría
- los usuarios cuya fila de aprovisionamiento ya ha sido eliminada por la retención de auditoría
- los usuarios cuyo `externalId` cambió el IdP después de crearlos (las filas de actualización registran qué campos cambiaron, no sus valores)
- dos usuarios con el mismo id, que la consulta omite para que el índice único no la aborte; la vista previa sin su última cláusula los enumera, y decidir cuál de ellos posee el id es cosa tuya
