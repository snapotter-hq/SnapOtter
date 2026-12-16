---
description: "Cliente de linha de comando para um servidor SnapOtter auto-hospedado. Instalação, configuração, comandos, modo JSON e códigos de saída."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 4524b03dbe9b
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Cliente de linha de comando para um servidor SnapOtter auto-hospedado. Ele envia um arquivo para uma ferramenta, acompanha o job (síncrono `200` ou na fila `202`) e salva o resultado, para que scripts e jobs de CI não precisem montar requisições multipart com curl.

A CLI é um cliente leve sobre a API pública. Ela não inclui os mecanismos de imagem, mídia ou documentos.

## Instalação {#install}

O pacote não está publicado no npm. Execute-o a partir de um checkout ou vincule-o após o build.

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

Requer Node 22.22 ou mais recente.

## Configuração {#configure}

Crie uma chave de API no SnapOtter em Settings > API Keys. Um token de sessão obtido com `POST /api/auth/login` também funciona.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

O arquivo é gravado em `~/.config/snapotter/config.json` com permissões `0600`. No Windows, ele segue `XDG_CONFIG_HOME` ou `%USERPROFILE%\.config`. Altere o local com `--config` ou `SNAPOTTER_CONFIG`.

Flags têm prioridade sobre o ambiente, e o ambiente tem prioridade sobre o arquivo:

| Opção | Flag | Ambiente |
|---|---|---|
| URL do servidor | `--url` | `SNAPOTTER_URL` |
| Chave de API | `--api-key` | `SNAPOTTER_API_KEY` |

Execuções de CI podem dispensar totalmente o arquivo de configuração:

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

O id de uma ferramenta também pode ser o comando, então `snapotter resize photo.jpg` é o mesmo que `snapotter run resize photo.jpg`.

As configurações são um único objeto JSON, inline ou como `@file`. `snapotter tools` lista os ids que esta build conhece. Se a CLI for mais antiga que o servidor, passe um caminho bruto com `--path image/new-tool`.

Sem `-o`, o resultado é salvo no diretório atual com o nome de arquivo escolhido pelo servidor. Um arquivo existente não é sobrescrito, a menos que `--force` seja passado.

O progresso vai para stderr. Em caso de sucesso, stdout contém apenas o caminho absoluto do arquivo salvo, então `out=$(snapotter resize photo.jpg -s '{"width":100}')` funciona.

### Pipelines {#pipelines}

O endpoint de pipeline da API aceita o mesmo upload, então `run` pode acioná-lo:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Jobs na fila {#queued-jobs}

Ferramentas demoradas, e qualquer ferramenta cuja janela síncrona expire, respondem `202`. A CLI consulta `GET /api/v1/jobs/:jobId` até o job terminar. Use `--timeout` para limitar essa espera (padrão de 300 segundos) e `--request-timeout` para cada requisição HTTP (padrão de 120 segundos).

Quando uma espera expira, o job pode ainda estar em execução. O erro traz o id:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Modo JSON {#json-mode}

`--json` imprime um único objeto em stdout e suprime o progresso. Erros também voltam como JSON, com o código de saída incluído.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Formato de sucesso:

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

Formato de erro:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Códigos de saída {#exit-codes}

| Código | Significado |
|---|---|
| 0 | Sucesso |
| 1 | Erro inesperado |
| 2 | Erro de uso (flag inválida, arquivo ausente, ferramenta desconhecida) |
| 3 | Erro de configuração (sem URL ou chave de API) |
| 4 | Falha na autenticação |
| 5 | Erro do servidor ou de rede |
| 6 | O job falhou ou foi cancelado |
| 7 | Tempo esgotado ao acompanhar o job |

## Limitações {#limits}

- Um arquivo por chamada, a menos que a ferramenta aceite mais; passe todos os arquivos após o id da ferramenta e a CLI os envia como partes `file` separadas.
- Operações em lote (`/batch`) e da biblioteca de arquivos ainda não são suportadas.
- O arquivo inteiro é lido na memória antes do upload, então, por enquanto, é melhor enviar vídeos muito grandes com `curl`.
