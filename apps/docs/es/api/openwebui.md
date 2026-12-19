---
description: "Conecta OpenWebUI u otro servidor de herramientas OpenAPI a SnapOtter y descubre qué puntos de conexión funcionan desde un cliente de chat."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: c0285abd38d7
i18n_hash_version: 2
---

# OpenWebUI y servidores de herramientas OpenAPI {#openwebui-and-openapi-tool-servers}

SnapOtter publica su documento OpenAPI 3.1 completo en dos URL públicas:

| Formato | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Ambos describen la misma API. OpenWebUI y la mayoría de los servidores de herramientas OpenAPI cargan la forma JSON.

## Conectar OpenWebUI {#connect-openwebui}

1. En SnapOtter, abre Ajustes y crea una clave de API en Claves de API. La clave empieza por `si_` y se muestra una sola vez.
2. En OpenWebUI, abre Ajustes > Integraciones (la sección de administración) y luego Herramientas. Pulsa el signo más junto a Conectores (o Servidores de herramientas externos) y añade un conector OpenAPI.
3. Define la URL base como `http://<snapotter-host>:1349`. En la sección Avanzado, define la URL o ruta de openapi.json como /api/v1/openapi.json.
4. Configura la autenticación como Bearer y pega la clave `si_...`.
5. Guarda, verifica la conexión, activa las herramientas e inicia un chat.

Si SnapOtter se ejecuta bajo un `BASE_PATH` como `/snapotter`, pon el prefijo en la URL base (`http://host/snapotter`) y deja la ruta de openapi.json en /api/v1/openapi.json. La entrada `servers` de la especificación sigue a `BASE_PATH`, así que las solicitudes del servidor de herramientas permanecen bajo el prefijo.

Cuando OpenWebUI y SnapOtter se ejecutan en contenedores separados, `localhost` apunta al contenedor de OpenWebUI. Usa un nombre de host que ambos contenedores resuelvan, como el nombre del servicio de Compose (`http://snapotter:1349`) o tu dirección de LAN. Si la API es accesible desde el navegador del host pero no desde OpenWebUI, normalmente es por esto.

## Qué funciona desde un cliente de chat {#what-works-from-a-chat-client}

Las rutas de solo lectura y con entrada JSON funcionan sobre OpenAPI, igual que los puntos de conexión de administración y metadatos que la clave de API puede llamar. Algunos ejemplos son `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` y `GET /api/v1/meme-templates/list`. El usuario y el rol de la clave deciden cuáles de estos funcionan.

## Qué no funciona sobre OpenAPI sin más {#what-does-not-work-over-raw-openapi}

Casi todas las rutas de herramientas aceptan `multipart/form-data` con una parte `file` binaria. Los ejecutores genéricos de herramientas OpenAPI construyen argumentos JSON a partir de la respuesta del modelo y no pueden crear una carga binaria de archivo, así que un mensaje como "resize this image" no tiene nada que enviar. Los pasos de lote y de canalización que necesitan un archivo tienen el mismo límite, y las herramientas de larga duración devuelven `202 Accepted` con un trabajo que termina más tarde. Consulta [Progress Tracking](/es/api/rest#progress-tracking) para el contrato asíncrono.

Subir un archivo a la biblioteca primero no elimina el límite por sí solo. El campo de formulario `fileId` selecciona un elemento existente de la biblioteca para una llamada de herramienta, pero la ruta de la herramienta sigue requiriendo una solicitud multipart con una parte de archivo.

Para flujos de trabajo con archivos, usa una de estas vías:

- **Un servidor MCP propio.** Acepta rutas locales, `fileId`s de la biblioteca o URL, y gestiona la carga, la espera asíncrona y la descarga por debajo. Solicitado en [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Una herramienta o un script propio.** Envía la solicitud multipart con una clave de API y luego obtén `downloadUrl` cuando el trabajo termine. La [REST API Reference](/es/api/rest#using-tools) muestra la forma de la solicitud.

## Solución de problemas {#troubleshooting}

- Un `401` en cada llamada significa que la clave falta, ha caducado o no tiene permiso para esa ruta.
- Un `404` en la URL de la especificación suele significar un host o puerto incorrectos, o un prefijo `BASE_PATH` ausente.
- Una lista de herramientas vacía tras una carga correcta suele significar que el servidor de herramientas no pudo alcanzar el host de la API, no que la especificación esté incompleta. La especificación enumera todas las rutas.

La referencia interactiva en `/api/docs` usa el mismo documento de origen, así que lo que falte allí también faltará en la especificación servida.
