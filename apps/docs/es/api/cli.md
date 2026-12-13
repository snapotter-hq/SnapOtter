---
description: "Cliente de línea de comandos para un servidor SnapOtter autoalojado. Instalación, configuración, comandos, modo JSON y códigos de salida."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: b080cefcced6
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Cliente de línea de comandos para un servidor SnapOtter autoalojado. Sube un archivo a una herramienta, sigue el trabajo (síncrono `200` o en cola `202`) y guarda el resultado, para que los scripts y los trabajos de CI no tengan que montar peticiones multipart con curl.

La CLI es un cliente ligero sobre la API pública. No incluye los motores de imagen, multimedia ni documentos.

## Instalación {#install}

El paquete no está publicado en npm. Ejecútelo desde un checkout o enlácelo después de compilarlo.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Requiere Node 22.22 o posterior.

## Configuración {#configure}

Cree una clave de API en SnapOtter en Settings > API Keys. También sirve un token de sesión obtenido con `POST /api/auth/login`.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

El archivo se escribe en `~/.config/snapotter/config.json` con permisos `0600`. En Windows sigue `XDG_CONFIG_HOME` o `%USERPROFILE%\.config`. Cambie la ubicación con `--config` o `SNAPOTTER_CONFIG`.

Los flags tienen prioridad sobre el entorno, y el entorno sobre el archivo:

| Ajuste | Flag | Entorno |
|---|---|---|
| URL del servidor | `--url` | `SNAPOTTER_URL` |
| Clave de API | `--api-key` | `SNAPOTTER_API_KEY` |

Las ejecuciones de CI pueden prescindir por completo del archivo de configuración:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Uso {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

El id de una herramienta también puede ser el comando, así que `snapotter resize photo.jpg` equivale a `snapotter run resize photo.jpg`.

Los ajustes son un único objeto JSON, en línea o como `@file`. `snapotter tools` muestra los ids que conoce esta versión. Si la CLI es más antigua que el servidor, pase una ruta sin procesar con `--path image/new-tool`.

Sin `-o`, el resultado se guarda en el directorio actual con el nombre de archivo que eligió el servidor. Un archivo existente no se sobrescribe salvo que se pase `--force`.

El progreso va a stderr. Si todo sale bien, stdout solo contiene la ruta absoluta del archivo guardado, así que `out=$(snapotter resize photo.jpg -s '{"width":100}')` funciona.

### Pipelines {#pipelines}

El endpoint de pipelines de la API acepta la misma subida, así que `run` puede usarlo:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Trabajos en cola {#queued-jobs}

Las herramientas largas, y cualquier herramienta cuya ventana síncrona expire, responden `202`. La CLI consulta `GET /api/v1/jobs/:jobId` hasta que el trabajo termina. Use `--timeout` para limitar esa espera (300 segundos por defecto) y `--request-timeout` para cada petición HTTP (120 segundos por defecto).

Si una espera agota el tiempo, el trabajo puede seguir en ejecución. El error incluye el id:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Modo JSON {#json-mode}

`--json` imprime un único objeto en stdout y suprime el progreso. Los errores también se devuelven como JSON, con el código de salida incluido.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Formato en caso de éxito:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

Formato en caso de error:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Códigos de salida {#exit-codes}

| Código | Significado |
|---|---|
| 0 | Éxito |
| 1 | Error inesperado |
| 2 | Error de uso (flag incorrecto, archivo inexistente, herramienta desconocida) |
| 3 | Error de configuración (sin URL o sin clave de API) |
| 4 | Fallo de autenticación |
| 5 | Error del servidor o de red |
| 6 | El trabajo falló o se canceló |
| 7 | Se agotó el tiempo siguiendo el trabajo |

## Limitaciones {#limits}

- Un archivo por invocación, salvo que la herramienta acepte más; pase todos los archivos después del id de la herramienta y la CLI los enviará como partes `file` separadas.
- Las operaciones por lotes (`/batch`) y de la biblioteca de archivos aún no están cubiertas.
- El archivo completo se carga en memoria antes de subirlo, así que por ahora es mejor enviar los vídeos muy grandes con `curl`.
