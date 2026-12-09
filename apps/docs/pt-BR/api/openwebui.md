---
description: "Conecte o OpenWebUI ou outro servidor de ferramentas OpenAPI ao SnapOtter e veja quais endpoints funcionam a partir de um cliente de chat."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: f944a6d0e311
i18n_hash_version: 2
---

# OpenWebUI e servidores de ferramentas OpenAPI {#openwebui-and-openapi-tool-servers}

O SnapOtter publica seu documento OpenAPI 3.1 completo em duas URLs públicas:

| Formato | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Ambos descrevem a mesma API. O OpenWebUI e a maioria dos servidores de ferramentas OpenAPI carregam a forma JSON.

## Conectar o OpenWebUI {#connect-openwebui}

1. No SnapOtter, abra Configurações e crie uma chave de API em Chaves de API. A chave começa com `si_` e é exibida uma única vez.
2. No OpenWebUI, abra Configurações > Integrações (a seção de administração) e depois Ferramentas. Clique no sinal de mais ao lado de Conectores (ou Servidores de ferramentas externos) e adicione um conector OpenAPI.
3. Defina a URL base como `http://<snapotter-host>:1349`. Na seção Avançado, defina a URL ou o caminho do openapi.json como /api/v1/openapi.json.
4. Defina a autenticação como Bearer e cole a chave `si_...`.
5. Salve, verifique a conexão, ative as ferramentas e inicie um chat.

Se o SnapOtter rodar sob um `BASE_PATH` como `/snapotter`, coloque o prefixo na URL base (`http://host/snapotter`) e mantenha o caminho do openapi.json em /api/v1/openapi.json. A entrada `servers` da especificação segue `BASE_PATH`, então as requisições do servidor de ferramentas permanecem sob o prefixo.

Quando o OpenWebUI e o SnapOtter rodam em contêineres separados, `localhost` aponta para o contêiner do OpenWebUI. Use um nome de host que ambos os contêineres resolvam, como o nome do serviço no Compose (`http://snapotter:1349`) ou seu endereço de LAN. Se a API é acessível pelo navegador do host mas não pelo OpenWebUI, normalmente é por isso.

## O que funciona a partir de um cliente de chat {#what-works-from-a-chat-client}

Rotas somente leitura e com entrada JSON funcionam via OpenAPI, assim como os endpoints de administração e metadados que a chave de API pode chamar. Exemplos incluem `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` e `GET /api/v1/meme-templates/list`. O usuário e o papel da chave decidem quais deles funcionam.

## O que não funciona com OpenAPI puro {#what-does-not-work-over-raw-openapi}

Quase todas as rotas de ferramentas aceitam `multipart/form-data` com uma parte `file` binária. Executores genéricos de ferramentas OpenAPI montam argumentos JSON a partir da resposta do modelo e não conseguem criar um upload binário de arquivo, então um prompt como "resize this image" não tem nada a enviar. Etapas de lote e de pipeline que precisam de um arquivo têm o mesmo limite, e ferramentas longas retornam `202 Accepted` com um job que termina depois. Veja [Progress Tracking](/pt-BR/api/rest#progress-tracking) para o contrato assíncrono.

Enviar um arquivo para a biblioteca antes não remove o limite sozinho. O campo de formulário `fileId` seleciona um item existente da biblioteca para uma chamada de ferramenta, mas a rota da ferramenta ainda exige uma requisição multipart com uma parte de arquivo.

Para fluxos de trabalho com arquivos, use um destes caminhos:

- **Um servidor MCP próprio.** Ele aceita caminhos locais, `fileId`s da biblioteca ou URLs, e cuida do upload, da espera assíncrona e do download nos bastidores. Solicitado em [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Uma ferramenta ou um script próprio.** Envie a requisição multipart com uma chave de API e depois busque `downloadUrl` quando o job terminar. A [REST API Reference](/pt-BR/api/rest#using-tools) mostra o formato da requisição.

## Solução de problemas {#troubleshooting}

- Um `401` em todas as chamadas significa que a chave está ausente, expirou ou não tem permissão para essa rota.
- Um `404` na URL da especificação geralmente significa host ou porta errados, ou um prefixo `BASE_PATH` ausente.
- Uma lista de ferramentas vazia após um carregamento bem-sucedido geralmente significa que o servidor de ferramentas não alcançou o host da API, não que a especificação esteja incompleta. A especificação lista todas as rotas.

A referência interativa em `/api/docs` usa o mesmo documento de origem, então o que falta lá também falta na especificação servida.
