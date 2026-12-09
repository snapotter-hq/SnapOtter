---
description: "Collega OpenWebUI o un altro server di strumenti OpenAPI a SnapOtter e scopri quali endpoint funzionano da un client di chat."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 8eb65c1826d4
i18n_hash_version: 2
---

# OpenWebUI e server di strumenti OpenAPI {#openwebui-and-openapi-tool-servers}

SnapOtter pubblica il documento OpenAPI 3.1 completo su due URL pubblici:

| Formato | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Entrambi descrivono la stessa API. OpenWebUI e la maggior parte dei server di strumenti OpenAPI caricano la forma JSON.

## Collegare OpenWebUI {#connect-openwebui}

1. In SnapOtter, apri Impostazioni e crea una chiave API in Chiavi API. La chiave inizia con `si_` e viene mostrata una sola volta.
2. In OpenWebUI, apri Impostazioni > Integrazioni (la sezione di amministrazione) e poi Strumenti. Fai clic sul più accanto a Connettori (o Server di strumenti esterni) e aggiungi un connettore OpenAPI.
3. Imposta l'URL di base su `http://<snapotter-host>:1349`. Nella sezione Avanzate, imposta l'URL o il percorso openapi.json su /api/v1/openapi.json.
4. Imposta l'autenticazione su Bearer e incolla la chiave `si_...`.
5. Salva, verifica la connessione, abilita gli strumenti e avvia una chat.

Se SnapOtter gira sotto un `BASE_PATH` come `/snapotter`, metti il prefisso nell'URL di base (`http://host/snapotter`) e lascia il percorso openapi.json su /api/v1/openapi.json. La voce `servers` della specifica segue `BASE_PATH`, quindi le richieste del server di strumenti restano sotto il prefisso.

Quando OpenWebUI e SnapOtter girano in container separati, `localhost` punta al container OpenWebUI. Usa un nome host che entrambi i container risolvono, come il nome del servizio Compose (`http://snapotter:1349`) o il tuo indirizzo LAN. Se l'API è raggiungibile dal browser dell'host ma non da OpenWebUI, di solito è per questo.

## Cosa funziona da un client di chat {#what-works-from-a-chat-client}

Le route di sola lettura e con input JSON funzionano tramite OpenAPI, così come gli endpoint di amministrazione e metadati che la chiave API può chiamare. Esempi sono `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` e `GET /api/v1/meme-templates/list`. L'utente e il ruolo della chiave decidono quali riescono.

## Cosa non funziona con il solo OpenAPI {#what-does-not-work-over-raw-openapi}

Quasi tutte le route degli strumenti accettano `multipart/form-data` con una parte `file` binaria. Gli esecutori generici di strumenti OpenAPI costruiscono argomenti JSON dalla risposta del modello e non possono creare un caricamento binario di file, quindi un prompt come "resize this image" non ha nulla da inviare. I passaggi batch e pipeline che richiedono un file hanno lo stesso limite, e gli strumenti di lunga durata restituiscono `202 Accepted` con un job che termina più tardi. Vedi [Progress Tracking](/it/api/rest#progress-tracking) per il contratto asincrono.

Caricare prima un file nella libreria non rimuove il limite da solo. Il campo del modulo `fileId` seleziona un elemento esistente della libreria per una chiamata di strumento, ma la route dello strumento richiede comunque una richiesta multipart con una parte file.

Per i flussi di lavoro sui file, usa invece uno di questi percorsi:

- **Un server MCP interno.** Accetta percorsi locali, `fileId` della libreria o URL e gestisce caricamento, attesa asincrona e download in background. Richiesto in [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Uno strumento o uno script personalizzato.** Invia la richiesta multipart con una chiave API, poi recupera `downloadUrl` quando il job termina. La [REST API Reference](/it/api/rest#using-tools) mostra la forma della richiesta.

## Risoluzione dei problemi {#troubleshooting}

- Un `401` a ogni chiamata significa che la chiave manca, è scaduta o non ha il permesso per quella route.
- Un `404` sull'URL della specifica di solito significa host o porta errati, oppure un prefisso `BASE_PATH` mancante.
- Un elenco di strumenti vuoto dopo un caricamento riuscito di solito significa che il server di strumenti non ha raggiunto l'host dell'API, non che la specifica sia incompleta. La specifica elenca ogni route.

La reference interattiva su `/api/docs` usa lo stesso documento di origine, quindi ciò che manca lì manca anche nella specifica servita.
