---
description: "Quais dados de uso anônimos o SnapOtter coleta, quando são enviados, como funciona a escolha da configuração inicial do desktop e como um administrador desativa as análises de produto de toda a instância."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 820d70738aa9
i18n_hash_version: 2
---

# O que o SnapOtter coleta {#what-snapotter-collects}

Anonymous Product Analytics vem ativado por padrão em toda instância. Uma instalação de servidor não mostra pergunta na primeira execução: um administrador pode desativá-lo para toda a instância em Settings > System > Privacy, e isso interrompe todo o tráfego de análises e relatórios de falhas para o PostHog e o Sentry. O aplicativo desktop pergunta durante a configuração inicial com uma caixa já marcada **Compartilhar relatórios anônimos de uso e falhas**. Deixe-a marcada ou desmarque-a antes de iniciar a configuração; desmarcar inicia o runtime com `SNAPOTTER_ANALYTICS_DEFAULT=off`, então as análises começam desativadas e nada é enviado ao PostHog ou ao Sentry até você ativá-las novamente em Configurações.

Quando as análises estão ativadas, o SnapOtter envia ao PostHog quais ferramentas e pipelines são executados, quanto tempo levam, se têm sucesso, os códigos de erro e a contagem de arquivos, junto com o ID anônimo da instância, a versão, a arquitetura da CPU, o sistema operacional, o tipo de instalação e se há uma GPU. Os relatórios de falhas vão para o Sentry sem nomes de arquivos, caminhos, e-mails e valores entre aspas. Ele nunca envia seus arquivos, os nomes ou caminhos deles, o conteúdo, a saída do OCR ou o texto extraído, os metadados das imagens nem a identidade da sua conta. PostHog e Sentry são os únicos destinos de análises e relatórios de falhas, e com as análises desativadas o servidor não envia nada a nenhum dos dois. Requisições fora das análises ficam separadas: a verificação de atualizações do desktop descrita abaixo, o runtime e as atualizações que você escolher baixar, os modelos e pacotes de IA opcionais baixados do Hugging Face e os sites públicos do SnapOtter apresentados na lista de eventos.

## Eventos que enviamos (quando ativado) {#events-we-send-when-enabled}

- instance_started: uma vez por inicialização, a versão do aplicativo, a arquitetura da CPU, o sistema operacional, o modo de implantação (`embedded`, `external`, `native` ou `desktop`) e se há GPU. No desktop também envia dados do computador informados pelo shell do aplicativo: sistema operacional do host (`host_os`), formato de instalação (`install_format`: `exe-nsis`, `dmg`, `appimage` ou `deb`), backend do runtime (`runtime_backend`: `wsl2`, `vz-vfkit` ou `bwrap`), RAM em GB inteiros (`host_ram_gb`) e número de CPUs (`host_cpus`), e espaço livre em disco (`host_free_disk_gb`) como limite inferior de uma faixa (0, 10, 25, 50, 100, 250, 500, 1000 ou 2000 GB).
- auth_login e auth_login_failed: se um login com senha ou OIDC teve sucesso ou falhou, além de um motivo fixo em falhas de senha (nunca um nome de usuário ou e-mail).
- tool_used: id da ferramenta, status, duração, categoria, se é uma ferramenta de IA, um código de erro em caso de falha e o nome da etapa quando uma ferramenta relata uma fase separadamente (a etapa de análise do Passport Photo).
- pipeline_executed: contagem de etapas, ids das ferramentas, flag de lote, contagem de arquivos, duração, status.
- ai_bundle_action: id do pacote, ação (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), duração e, quando a instalação falha, uma categoria de falha de uma lista fixa (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). A saída do instalador, caminhos e mensagens de erro nunca são enviados.
- feedback_submitted e onboarding_survey_submitted: comentários enviados e respostas da pesquisa de configuração inicial, com a origem, o id da pesquisa e a variante do aviso. Nome de contato, e-mail e empresa só são enviados se você marcar a caixa de permissão de contato.
- Uso do frontend: quais páginas de ferramentas são abertas (`tool_opened`), arquivos adicionados (`file_added`, apenas contagens), ferramenta iniciada (`tool_started`), downloads (`result_downloaded`), salvamentos (`result_saved`), busca (`search`, apenas contagem de resultados), processamento em lote (`batch_processed`), avisos e pedidos de pacotes de IA (`ai_bundle_prompted`, `ai_bundle_requested`), falhas do React capturadas pela barreira de erros (`tool_client_error`), editor aberto, ferramenta do editor usada, status e motivo de falha da exportação do editor (`editor_opened`, `editor_tool_used`, `editor_exported`), pipeline aberto, etapa adicionada, salvo e modelo escolhido (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), cliques em trabalhos iniciais (`starter_job_clicked`) e sugestões de ferramentas, soltar arquivos (`home_file_dropped`) e sugestões de ferramentas (`home_tool_suggestion_clicked`) na página inicial, aviso de automação exibido e aceito, e cliques em patrocinadores.
- Avisos de comentários: quando um aviso é exibido ou descartado (`feedback_prompt_shown`, `feedback_prompt_dismissed`), com origem, id da pesquisa, variante e tipo de descarte (`close`, `dont_ask_again` ou `snooze`).
- Execuções degradadas: `tool_run_degraded` quando a resposta síncrona de uma execução falha depois que o upload termina e o navegador passa a usar streaming assíncrono, com id da ferramenta, flag de lote, gatilho (`socket`, `timeout` ou `http-<status>` como `http-502`) e se já havia progresso visível.
- Visualizações de página: `$pageview`, `$pageleave` e `$web_vitals` ao mudar de rota. Strings de consulta, fragmentos, parâmetros de campanha e ids de cliques em anúncios são removidos antes do envio.
- Sites públicos do SnapOtter: snapotter.com, docs.snapotter.com e demo.snapotter.com são nossos próprios sites de marketing e documentação, separados da sua instância. Os sites de apresentação e documentação usam o PostHog para visualizações de página, cliques, repetições de sessão mascaradas, mapas de calor, cliques mortos e métricas web, com cookie próprio e sem banner de consentimento; os três também usam o Cloudflare Web Analytics sem cookies. A página de apresentação registra `landing_cta_clicked` com qual botão foi clicado, onde ele fica, seu link e o idioma da página.
- Relatórios de falhas: tipo de erro, uma mensagem de erro higienizada (sem nomes de arquivos, caminhos, e-mails e valores entre aspas), um stack de origem com os nomes-base dos arquivos e, para ferramentas de IA, um traceback do Python apenas com os nomes-base dos arquivos.

## O que nunca coletamos {#what-we-never-collect}

- Nomes ou caminhos de arquivos
- Conteúdo dos arquivos
- Texto de saída do OCR
- Metadados de imagem (EXIF)
- Texto extraído de documentos
- A identidade da sua conta

O PostHog vê o endereço IP de onde vem cada requisição, como qualquer servidor. As análises do navegador passam pelo proxy `/ingest` da sua própria instância, então o PostHog vê o endereço da instância, não o do usuário final; os eventos do servidor enviam um espaço reservado no lugar. Nosso projeto do PostHog descarta o endereço que vê em vez de armazená-lo.

## Avisos de atualização {#update-notices}

Enquanto as análises estão ativadas, o servidor pergunta ao PostHog a cada poucas horas qual é a versão mais recente do SnapOtter, usando o ID anônimo da instância e a versão dela. Quando existe uma versão mais nova, os administradores veem um aviso com um link para as notas de versão. Se você o dispensar, ele fica oculto até a próxima versão. Nada é instalado nem baixado para você e, com as análises desativadas, o servidor nunca pergunta.

O aplicativo desktop funciona de outra forma. Ele nunca consulta o PostHog. Em vez disso, verifica `dl.snapotter.com` em busca de uma versão mais nova um minuto depois de iniciar e, depois, uma vez por dia, com uma requisição simples que não carrega nenhum identificador. Essa verificação tem seu próprio interruptor, **Check for Updates Automatically** no menu do SnapOtter, ativado por padrão e separado do interruptor de análises. Se você o desativar, o SnapOtter só verifica quando você escolhe **Check for Updates…**. Nada é baixado ou instalado até você mandar.

## Como desativar {#turning-it-off}

Administradores: Settings > System > Privacy, desative "Anonymous Product Analytics". O envio para imediatamente, em toda a instância, e nada mais é enviado ao PostHog nem ao Sentry. No aplicativo desktop, desmarcar a caixa **Compartilhar relatórios anônimos de uso e falhas** durante a configuração inicial faz o mesmo antes de o runtime iniciar. Para criar uma imagem que nunca possa emitir dados, defina o argumento de build `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` no ambiente do servidor faz o mesmo em tempo de execução, sem recompilar. Desativar as análises não interrompe a verificação de atualizações do desktop descrita acima nem os downloads que você mesmo inicia, como atualizações e modelos ou pacotes de IA opcionais do Hugging Face.

Para iniciar uma nova instância com as análises já desativadas, adicione `SNAPOTTER_ANALYTICS_DEFAULT=off` ao ambiente do servidor antes da primeira inicialização. Com Docker Compose, coloque-o em `environment:` do serviço do app, porque defini-lo apenas em `.env` não chega ao contêiner.
