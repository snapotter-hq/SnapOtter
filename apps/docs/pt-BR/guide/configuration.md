---
description: "Todas as variáveis de ambiente do SnapOtter com seus valores padrão. Configure autenticação, armazenamento, modelos de IA, análises e mais."
i18n_source_hash: f3ba5485485e
i18n_provenance: human
i18n_output_hash: 2cbdd32d1e87
i18n_hash_version: 2
---

# Configuração {#configuration}

Toda a configuração é feita por meio de variáveis de ambiente. Cada variável tem um padrão razoável, então o SnapOtter funciona de imediato sem que você defina nenhuma delas.

## Variáveis de ambiente {#environment-variables}

### Servidor {#server}

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `1349` | Porta em que o servidor escuta. |
| `HOST` | `0.0.0.0` | Endereço IP em que o servidor escuta. Em uma rede bridge (o padrão para `docker run` e Compose), mantenha `0.0.0.0` (ou `::`), ou as portas publicadas param de funcionar. Em uma instalação nativa ou em um contêiner na rede do host, `127.0.0.1` mantém a API fora da rede; coloque um proxy reverso à frente para acesso remoto. O [modo embutido](#embedded-mode) funciona apenas com `0.0.0.0`, `::` ou `127.0.0.1`, porque a verificação de inicialização dele chama `127.0.0.1`. Com qualquer outro endereço, incluindo `::1`, o contêiner nunca é considerado iniciado, e uma falha posterior o para em vez de reiniciar o servidor. Qualquer coisa que não seja um endereço IP, incluindo `localhost`, encerra o servidor na inicialização. |
| `BASE_PATH` | (vazio) | Caminho público da implantação, por exemplo `/snapotter`. Vazio ou `/` serve na raiz do domínio. Aplicado em tempo de execução; não é preciso recompilar a imagem. |
| `RATE_LIMIT_PER_MIN` | `1000` | Máximo de requisições por minuto por IP. Defina como 0 para desativar o limite de taxa. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Máximo de requisições por minuto por IP para os endpoints de gerenciamento de chaves de API (listar, criar, revogar). Chaves em uso em chamadas de ferramentas não são afetadas. Defina como `0` para não ter limite. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Máximo de requisições em lote por minuto por IP para `/api/v1/tools/{section}/{toolId}/batch`. Um lote carrega muitos arquivos, então tem seu próprio limite. Defina como `0` para não ter limite. |
| `CORS_ORIGIN` | (vazio) | Origens permitidas para CORS, separadas por vírgula, ou vazio para aceitar apenas a mesma origem. |
| `LOG_LEVEL` | `info` | Nível de detalhe dos logs. Um entre: `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Quais peers podem definir o IP do cliente por meio de `X-Forwarded-For`. O padrão confia apenas em um peer de rede privada, então um proxy reverso em uma rede Docker ou LAN é confiável e o cabeçalho forjado de um cliente público não é. Defina `true` somente quando um proxy sob seu controle estiver à frente, em um endereço público. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Defina `off` para iniciar uma nova instância com "Anonymous Product Analytics" desativado, de modo que ela não envie nada desde o primeiro boot. A variável só preenche a configuração enquanto ninguém tiver escolhido um valor. Depois que a configuração é salva, por um administrador ou por esta variável, alterar a variável não tem efeito; um administrador ainda pode ativar as análises em Settings > System > Privacy. |

### Autenticação {#authentication}

Os booleanos abaixo aceitam apenas `true` e `false`, exceto `AUTH_ENABLED`, que também aceita `optional`, `sso`. Qualquer outro valor, `1` ou `yes` ou `on`, falha na validação e o servidor encerra antes de começar a escutar.

| Variável | Padrão | Descrição |
|---|---|---|
| `AUTH_ENABLED` | `true` | Exige login. Defina como `false` para rodar sem nenhuma conta. O visitante passa a rodar com o papel anônimo configurado, admin por padrão, então mantenha esse valor apenas em uma rede confiável. Defina como `optional` para manter o aplicativo aberto sem login enquanto uma entrada de login na barra superior ainda permite que um administrador entre e saia. Combine com um `ANONYMOUS_ROLE` restrito, como user, para que visitantes anônimos não possam alterar configurações da instância.  Defina `sso` para desativar o login local com senha e enviar a página de login direto ao provedor OIDC ou SAML configurado; exige que `OIDC_ENABLED` ou `SAML_ENABLED` seja true, e a variável de acesso de emergência com tempo limitado abaixo é o único caminho de volta se o provedor falhar. |
| `SSO_BREAK_GLASS_UNTIL` | (vazio) | Janela de recuperação para `AUTH_ENABLED=sso`. Defina-a como um carimbo de data/hora ISO 8601 futuro com fuso horário, como `2026-12-31T18:00:00Z`, para que contas de administrador possam entrar com uma senha local até esse momento em `/login?local=1`. Contas que não são de administrador continuam bloqueadas. A janela expira sozinha, exige reinício para mudar e registra um aviso na inicialização e a cada uso, então não pode virar um bypass permanente silencioso. Deixe vazia quando o provedor funcionar. |
| `ANONYMOUS_ROLE` | `admin` | Papel que o usuário anônimo sintético recebe enquanto a autenticação está desativada. O padrão `admin` mantém acesso total a cada requisição, o comportamento histórico. Um papel restrito como `user` pode executar ferramentas, mas não pode alterar configurações da instância nem gerenciar usuários. Uma instância sem login é um único usuário compartilhado, então a biblioteca de arquivos compartilhada, pipelines salvos, agendamentos, chaves de API, histórico de jobs e cancelamento de jobs ficam retidos. Preferências continuam uma única linha compartilhada. Quem precisar de pipelines salvos, agendamentos, chaves de API, histórico de jobs ou cancelamento de jobs deve ativar a autenticação. O papel precisa existir e manter `tools:use` e `files:own`, ou os visitantes não conseguirão executar nada. |
| `DEFAULT_USERNAME` | `admin` | Nome de usuário da conta de administrador inicial. Usado apenas na primeira execução. |
| `DEFAULT_PASSWORD` | `admin` | Senha da conta de administrador inicial. Altere-a após o primeiro login. |
| `MAX_USERS` | `0` (ilimitado) | Número máximo de contas de usuário registradas. Defina como 0 para ilimitado. |
| `SESSION_DURATION_HOURS` | `168` | Duração da sessão de login em horas (o padrão é 7 dias). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Defina como `true` para pular o aviso obrigatório de troca de senha no primeiro login. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Máximo de requisições de login por minuto por IP. Novas tentativas recebem `429` até o minuto terminar. Falhas repetidas para um mesmo nome de usuário geralmente atingem `LOGIN_THROTTLE_MAX_FAILURES` primeiro. Um administrador pode substituí-lo em Configurações > Sistema. Defina como `0` para não ter limite. Uma compilação a partir do código-fonte começa em 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Logins com senha que falham que um nome de usuário pode ter dentro de `LOGIN_THROTTLE_WINDOW_S` antes que novas tentativas para ele recebam `429`, seja qual for o IP de origem. Elas voltam a ser aceitas conforme as falhas mais antigas saem da janela. Defina como 0 para desativar o limite. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Duração dessa janela, em segundos. Deve ser pelo menos 1; o servidor se recusa a iniciar com 0. |

### Armazenamento {#storage}

| Variável | Padrão | Descrição |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` ou `s3`. S3 e MinIO exigem uma licença com o recurso s3_storage, além das variáveis `S3_*` abaixo. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | String de conexão do PostgreSQL e a conexão pela qual toda requisição é atendida. Na versão 2.3.0 e posteriores, defina também `DATABASE_MIGRATION_URL` e esta passa a ser a função de execução com privilégio mínimo, com DML nas tabelas do app e nada além disso. A stack Compose a aponta para o serviço `postgres`; deixe-a sem definir para iniciar o PostgreSQL do contêiner; `REDIS_URL` decide o Redis separadamente. Para se conectar por um socket unix, indique o diretório do socket em `host`, como em `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, e monte esse diretório no contêiner. |
| `DATABASE_MIGRATION_URL` | (vazio) | Conexão privilegiada, usada apenas durante a inicialização para executar migrações e conceder permissões à função de execução, e então fechada antes da primeira requisição. Deixe vazia e o SnapOtter roda com uma única função, com `DATABASE_URL` fazendo as duas tarefas. Veja [Funções com privilégio mínimo](/pt-BR/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | String de conexão do Redis (usada para as filas de jobs do BullMQ). O Compose a aponta para o serviço `redis`. Para um socket unix, use `unix:///run/redis/redis.sock?db=5` (adicione `&password=...` se o Redis exigir uma) e monte o socket no contêiner. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Diretório de arquivos temporários durante o processamento. Limpo automaticamente. A imagem define `/tmp/workspace`. |
| `FILES_STORAGE_PATH` | `./data/files` | Diretório de arquivos persistentes do usuário (imagens enviadas, resultados salvos). A imagem define `/data/files`. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Limite em megabytes do que cada usuário mantém na biblioteca de Arquivos. Um salvamento que ultrapassaria o limite é recusado, informando o valor usado e o limite. Uma cota definida para o usuário tem prioridade. Defina como 0 para ilimitado. |

### Armazenamento de objetos S3 {#s3-object-storage}

Lido apenas quando `STORAGE_MODE=s3`. Se faltar qualquer uma das três obrigatórias, a inicialização falha com o nome da variável omitida.

| Variável | Padrão | Descrição |
|---|---|---|
| `S3_BUCKET` | (vazio) | Bucket que guarda uploads e saídas. Obrigatório. |
| `S3_ACCESS_KEY_ID` | (vazio) | Chave de acesso. Obrigatória. No contêiner, você pode montá-la como arquivo, por meio de `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (vazio) | Chave secreta. Obrigatória. Mesma convenção de arquivo: `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Região do bucket. |
| `S3_ENDPOINT` | (vazio) | Endpoint personalizado para MinIO, R2, Backblaze e outros armazenamentos compatíveis com S3. Vazio significa AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Defina como `true` para MinIO e qualquer outro serviço que queira `endpoint/bucket/key` em vez de endereçamento virtual-host. |
| `S3_PREFIX` | (vazio) | Prefixo de chave, para que um mesmo bucket possa abrigar várias instâncias. |

### Criptografia em repouso {#encryption-at-rest}

| Variável | Padrão | Descrição |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (vazio) | 64 caracteres hexadecimais (32 bytes). Criptografa configurações sensíveis armazenadas no banco de dados. Qualquer valor que não tenha 64 caracteres hexadecimais é rejeitado na inicialização. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (vazio) | A chave que você está substituindo, no mesmo formato. Defina as duas durante uma rotação para que as linhas existentes ainda sejam descriptografadas, e depois remova esta. |

### Modo embutido {#embedded-mode}

Execute a imagem sem `DATABASE_URL` e sem `REDIS_URL` e ela inicia o próprio PostgreSQL 17 e Redis dentro do contêiner, vinculados ao loopback, com todos os dados no volume `/data`. Cada serviço segue sua própria variável: aponte `DATABASE_URL` para um PostgreSQL gerenciado e deixe `REDIS_URL` sem definir para manter só o Redis no contêiner, ou o contrário. É o formato que uma plataforma com volumes SMB precisa, como o Azure Container Apps, onde o PostgreSQL não consegue colocar seu diretório de dados, mas o Redis não tem essa limitação; a inicialização recusa um diretório de dados em SMB/CIFS com um erro que nomeia `DATABASE_URL`. Isso restaura a experiência de um único comando `docker run` para início rápido, homelab e atualizações a partir da 1.x. É um caminho de conveniência, não uma implantação de produção: em produção, execute a stack Compose de 3 contêineres com PostgreSQL e Redis separados. O modo embutido exige executar o contêiner como root e é incompatível com runtimes de UID arbitrário (OpenShift, Kubernetes `runAsNonRoot`); use Compose nesses casos.

| Variável | Padrão | Descrição |
|---|---|---|
| `EMBEDDED` | `auto` | Inicia o banco de dados no contêiner cujo URL não está definido: sem nenhum dos dois, ambos sobem, e com um definido o outro serviço fica aqui. Defina como `0` para desativá-lo (o app então falha imediatamente se nenhum `DATABASE_URL`/`REDIS_URL` externo estiver definido, em vez de iniciar silenciosamente um banco de dados dentro do contêiner). |
| `REDIS_MAXMEMORY` | `512mb` | Limite de memória do Redis embutido (somente no modo embutido). Reduza em hosts com pouca memória, como um Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Porta de loopback do PostgreSQL embutido (somente no modo embutido). Altere-a apenas quando o contêiner compartilhar uma rede em que a 5432 já esteja em uso, como `--network host`. Ela deve ser diferente de `EMBEDDED_REDIS_PORT` e maior que 1023, porque o PostgreSQL roda como um usuário sem privilégios, que não pode se vincular a uma porta privilegiada na rede do host. |
| `EMBEDDED_REDIS_PORT` | `6379` | O mesmo, para o Redis embutido, que também roda como um usuário sem privilégios. |
| `EMBEDDED_DB_PASSWORDS` | (vazio) | Defina como `1` para gerar, no próximo boot, senhas aleatórias para os papéis do PostgreSQL embutido e para o Redis, guardadas em `/data/.embedded-db-secrets`. A partir daí, logins via TCP precisam delas. Em um volume criado pela primeira vez pela 2.3.0 ou posterior, o superusuário do PostgreSQL não consegue fazer login via TCP de forma alguma; em um volume mais antigo, o dono do banco de dados é o superusuário, e é a senha dele que o protege. Use-a sempre que outros programas compartilharem a rede do contêiner, como com `--network host`. Ela permanece ativa para esse volume: as senhas são usadas em todo boot mesmo que você remova esta variável, e excluir `/data/.embedded-db-secrets` só gera senhas novas ou, se a variável não estiver definida, um boot que falha. Se o contêiner não iniciar porque um desses arquivos está danificado, exclua esse arquivo com `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` e inicie o contêiner novamente; o próximo boot cria um novo. A variável aceita `1`, `0` ou vazio, e qualquer outro valor interrompe o boot. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Segundos que a inicialização espera o Redis embutido responder a `PING` antes de desistir. Ao estourar o tempo, o contêiner para e registra o motivo, em vez de travar. Segundos inteiros de 1 a 999999; não há valor ilimitado, porque esperar para sempre é exatamente a falha que este limite existe para evitar. Aumente apenas se um host lento o atingir. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | O mesmo, para o PostgreSQL embutido. O relógio começa depois que o `initdb` do primeiro boot termina, então cobre a inicialização do servidor e a recuperação de falhas, e não a criação inicial do banco de dados. |

Atualizando da 1.x: coloque seu `snapotter.db` antigo em `/data/snapotter.db` no volume e o modo embutido o importa para o PostgreSQL embutido no primeiro boot. A importação roda uma vez; os boots seguintes a ignoram.

Nota sobre telemetria: o modo embutido herda o padrão de análises da imagem como qualquer outra configuração. A imagem publicada vem com as análises ativadas; para desativá-las, compile com `--build-arg SNAPOTTER_ANALYTICS=off`, defina `SNAPOTTER_ANALYTICS_DEFAULT=off` antes do primeiro boot ou use a desativação pelo administrador no app.

### Limites de processamento {#processing-limits}

| Variável | Padrão | Descrição |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (ilimitado) | Tamanho máximo de arquivo por upload, em megabytes. Defina como 0 para ilimitado. A imagem publicada vem com `0`; uma compilação a partir do código-fonte começa em 100. |
| `MAX_BATCH_SIZE` | `0` (ilimitado) | Número máximo de arquivos em uma única requisição em lote. Defina como 0 para ilimitado. A imagem publicada vem com `0`; uma compilação a partir do código-fonte começa em 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Número máximo de URLs que uma única requisição de importação por URL (`/api/v1/fetch-urls`) pode buscar. Uma requisição acima disso recebe um `400` que informa o limite. Defina como 0 para ilimitado. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | A maior página que `GET /api/v1/audit-log` aceita. Uma solicitação acima disso recebe um `400` que informa o limite. Aumente para uma exportação em massa ou defina como 0 para nenhum limite. |
| `CONCURRENT_JOBS` | `0` (auto) | Número de jobs em lote executados em paralelo. Defina como 0 para detectar automaticamente com base nos núcleos de CPU disponíveis. |
| `MAX_MEGAPIXELS` | `0` (sem limite do app) | Resolução máxima de imagem permitida, em megapixels. Defina como 0 para remover o limite do próprio SnapOtter. O decodificador de imagens ainda recusa qualquer coisa acima de cerca de 268 MP (16383 x 16383 pixels), então um valor acima de 268 não tem efeito adicional. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Maior imagem, em pixels, que o OCR de imagens aceita. Um envio maior recebe um `400` antes de o trabalho entrar na fila, e o erro informa o limite e as dimensões da imagem. Defina como 0 para remover o limite específico do OCR; o decodificador de imagens ainda recusa qualquer coisa acima de cerca de 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Maior imagem ou máscara, em pixels, que o Object Eraser aceita para inpainting. Um envio maior recebe um `400` com `IMAGE_TOO_LARGE` antes de o trabalho entrar na fila, e um trabalho na fila acima do limite é recusado pelo worker. Defina como 0 para remover o limite específico do inpainting; o decodificador de imagens ainda recusa qualquer coisa acima de cerca de 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Número máximo de páginas que uma solicitação de OCR de PDF pode selecionar. Uma seleção maior recebe um `400` que nomeia o limite. Defina como 0 para não ter limite de páginas; o teto de bytes de saída e o prazo do trabalho continuam valendo. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Número máximo de páginas que o editor de PDF abre ou salva. Um documento maior recebe um `413`. Defina como 0 para não ter limite de páginas. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Número máximo de objetos de edição (caixas de texto, anotações, redações e assim por diante) que um salvamento do editor de PDF pode conter. Defina como 0 para não ter limite. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Maior arquivo, em MB, que você pode adicionar a uma sessão do editor de PDF: uma imagem, um PDF a inserir ou um anexo. Certificados de assinatura são sempre limitados a 100 KB. Defina como 0 para não ter limite. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Maior documento de edição, em MB, que um salvamento do editor de PDF pode enviar. Um maior recebe um `413`. No mínimo 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Número máximo de sessões do editor de PDF que um usuário pode manter abertas ao mesmo tempo. Abrir outra recebe um `429` até que uma seja fechada ou expire. Com a autenticação desativada, o limite vale para todos em conjunto. Defina como 0 para não ter limite. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Número máximo de arquivos (imagens, PDFs, anexos, certificados) que uma sessão do editor de PDF pode guardar. Defina como 0 para não ter limite. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | Por quanto tempo uma sessão ociosa do editor de PDF mantém a cópia enviada e os arquivos adicionados. Cada ação no editor a prolonga. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Diretórios, separados por dois-pontos, em que o editor de PDF procura suas fontes Noto. Uma fonte que não está instalada é substituída pela fonte padrão mais próxima, e o editor avisa sobre isso. |
| `MAX_CPU_UPSCALE_MP` | `4` | Maior entrada, em megapixels, que a ampliação com IA aceita em um host sem GPU. A saída ampliada também é limitada a 16 vezes esse valor (64 MP por padrão), então um fator de escala alto reduz ainda mais o limite de entrada. Uma imagem maior é reduzida para caber antes da ampliação; se isso deixasse o resultado sem ser maior que o original, a requisição é recusada. O Lanczos ignora o limite de entrada, mas não o de saída. Defina como 0 para não ter limite, o que exige muita RAM: o RealESRGAN sempre cria internamente um buffer 4x. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (ilimitado) | Limite em GB do tamanho combinado de uploads e resultados armazenados no workspace. Depois de atingido, uploads e requisições de ferramentas recebem 503 até que os arquivos expirem após `FILE_MAX_AGE_HOURS`. Defina como 0 para ilimitado; o armazenamento local ainda recusa gravações com 503 quando o disco tem menos de 0,5 GB livres. A imagem publicada vem com `0`; uma compilação a partir do código-fonte começa em 10. |
| `MAX_WORKER_THREADS` | `0` (auto) | Máximo de threads de trabalho para processamento de imagens. Defina como 0 para detectar automaticamente com base nos núcleos de CPU disponíveis. |
| `PROCESSING_TIMEOUT_S` | `0` (sem limite) | Tempo limite de cada chamada ao sidecar Python que executa as ferramentas de IA, em segundos. Defina como 0 para não ter tempo limite. Não limita jobs de imagem, PDF ou mídia; isso é feito por `JOB_TIMEOUT_FAST_S` e `JOB_TIMEOUT_LONG_S`. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Segundos que o sidecar Python de IA e o runtime do OCR preciso ficam ociosos antes de encerrar e liberar a memória (cerca de 1,3 GB e 0,7 GB depois de aquecidos). O processo Python das ferramentas de documentos usa a mesma janela. Cada um inicia novamente na próxima requisição, então a primeira chamada após um encerramento por ociosidade paga o custo de inicialização das bibliotecas, alguns segundos. Defina como 0 para mantê-los em execução. O padrão é igual a `AI_SESSION_IDLE_TIMEOUT`, para que os modelos carregados não sejam descartados antes do que essa configuração determina. Se você aumentar `AI_SESSION_IDLE_TIMEOUT`, aumente este valor para corresponder. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (auto) | Segundos que um modelo de IA carregado permanece em cache no sidecar após o último uso. O automático é 600. Lido pelo sidecar Python, que também descarta todos os modelos em cache ao encerrar após `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (auto) | Orçamento de memória para modelos de IA em cache, em bytes. O automático é 40% da memória da GPU, e nenhum cache em um host somente com CPU. Defina em um host com CPU para manter modelos em cache na RAM; defina como 1 para desativar o cache em um host com GPU. Lido pelo sidecar Python. |
| `MAX_AI_JOBS_PER_USER` | `5` | Jobs de IA de arquivo único que um usuário pode ter na fila ou em execução ao mesmo tempo. Os excedentes recebem `429` até que um termine. O pool de IA executa um job por vez, então isso impede que um usuário o monopolize. Execuções de IA em lote e em pipeline não contam. Defina como 0 para ilimitado. |
| `JOB_TIMEOUT_FAST_S` | `120` | Prazo para um job nos pools rápidos (ferramentas de imagem e de documentos), em segundos. Um job que demora mais falha com um erro de tempo limite. Defina como 0 para não ter limite. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Prazo para um job nos pools longos (ferramentas de IA e de mídia, além de qualquer ferramenta marcada como de longa duração), em segundos. Defina como 0 para não ter limite. O OCR de PDF nos modos Balanced e Best estende o próprio prazo de acordo com o número de páginas (2 e 5 minutos por página), até 6 horas, então um PDF grande não exige aumentar este valor. |
| `SYNC_WAIT_MS` | `8000` | Quanto tempo uma requisição de ferramenta espera pelo seu job antes que a API pare de esperar e retorne `202` com um ID de job para acompanhar via SSE, em milissegundos. Isso não interrompe o job. Defina como 0 para esperar pelo job o tempo que for necessário. |
| `MAX_PIPELINE_STEPS` | `20` | Número máximo de etapas em um pipeline. Defina como 0 para não ter limite. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Maior saída que uma etapa do pipeline pode pedir, como largura vezes altura em pixels (o padrão é 8192 x 8192). Uma etapa cujas configurações pedem mais é rejeitada antes de o pipeline rodar. Defina como 0 para não ter limite. |
| `MAX_CANVAS_PIXELS` | `0` (sem limite) | Tamanho máximo do canvas em pixels para imagens de saída. Defina como 0 para não ter limite. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Maior saída que a ferramenta Resize pode produzir, como largura vezes altura em pixels (o padrão é 8192 x 8192). Uma saída maior recebe um `400` que nomeia o limite. Defina como 0 para não ter limite de pixels; o teto de 16383 por lado continua valendo, então 0 chega a cerca de 268 MP. Uma execução de pipeline também verifica `MAX_PIPELINE_STEP_PIXELS`, então aumente os dois quando uma etapa pedir mais. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Largura vezes altura máxima, em pixels, que o redimensionamento com reconhecimento de conteúdo aceita como entrada ou saída (25 MP por padrão). Uma entrada ou um destino maior recebe um `400` que informa o limite configurado. O corte de costura custa muito mais que um redimensionamento simples, por isso este valor é menor que `MAX_RESIZE_OUTPUT_PIXELS`. Defina 0 para nenhum limite de pixels; o teto de 16383 por lado e o limite de ampliação de 2x continuam valendo. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Segundos adicionados ao tempo limite do redimensionamento com reconhecimento de conteúdo para cada megapixel de origem, com um piso de 120 s. A mensagem de tempo esgotado informa os megapixels da imagem, o orçamento resultante e esta configuração. Defina 0 para nenhum tempo limite por imagem; o prazo dos jobs longos (`JOB_TIMEOUT_LONG_S`) continua valendo. |
| `MAX_SVG_SIZE_MB` | `50` | Maior SVG aceito antes da sanitização, em megabytes. `0` se comporta de forma diferente aqui do que nas linhas ao redor. Ele remove por completo o limite de tamanho anterior à análise, em vez de elevá-lo, então deixe este definido. |
| `MAX_LOGO_SIZE_KB` | `2048` | Maior imagem de marca d'água aceita pelo Watermark Image, em kilobytes. Um arquivo maior recebe um `400` que informa o tamanho e o limite. Defina como 0 para não ter limite. |
| `MAX_SPLIT_GRID` | `100` | Maior número de colunas ou linhas aceito pelo Image Split em cada eixo. Uma grade maior recebe um `400` que informa o limite. Uma solicitação continua limitada a 400 blocos qualquer que seja este valor. Defina como 0 para não limitar os eixos. |
| `MAX_PDF_PAGES` | `0` (ilimitado) | Número máximo de páginas de PDF para a conversão de PDF em imagem. Defina como 0 para ilimitado. |
| `MAX_VIDEO_DURATION_S` | `0` (ilimitado) | Vídeo mais longo que as ferramentas de vídeo aceitam, em segundos. Arquivos mais longos são rejeitados antes do processamento, com a duração e o limite no erro. Defina como 0 para ilimitado. |
| `MAX_AUDIO_DURATION_S` | `0` (ilimitado) | O mesmo, para as ferramentas de áudio. |
| `STEM_MAX_DURATION_S` | `1200` | Faixa mais longa que a Separação de Stems aceita, em segundos (20 minutos por padrão). O Demucs mantém a faixa inteira na memória várias vezes, então o uso de memória cresce com a duração. Uma faixa mais longa recebe um `400` que informa o limite. Defina 0 para não ter limite e confirme que o contêiner tem memória suficiente. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (ilimitado) | Maior taxa de bits total que as ferramentas de vídeo aceitam, em quilobits por segundo. Defina como 0 para ilimitado. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Clipe mais longo que Inverter Vídeo aceita, em segundos. O filtro de inversão armazena o clipe inteiro em buffer antes de gravar os quadros, então um envio longo consome memória muito acima do tamanho do arquivo. Um clipe mais longo recebe um `400` que informa a duração do clipe e o limite configurado. Defina como 0 para nenhum limite específico de inversão; `MAX_VIDEO_DURATION_S` e o prazo do job continuam valendo. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Clipe mais longo que Ampliar vídeo aceita, em segundos. Cada quadro passa pelo ampliador de IA, então o custo cresce com a duração do clipe. Um clipe mais longo recebe um `400` que informa sua duração e o limite. Defina como 0 para nenhum limite; `MAX_VIDEO_DURATION_S` e o prazo do job continuam valendo. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Maior número de quadros que Ampliar vídeo aceita em um clipe, contados após a decodificação. Os quadros ficam no disco como arquivos PNG enquanto o job roda. Defina como 0 para nenhum limite. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Maior quadro de saída que Ampliar vídeo produz, como largura vezes altura (o padrão equivale a cerca de 4K). Uma escala que o ultrapasse recebe um `400`. Defina como 0 para nenhum limite. |
| `PREVIEW_TIMEOUT_S` | `300` | Tempo limite para codificar um clipe de prévia no navegador de um arquivo de vídeo ou áudio, em segundos. As prévias de documentos usam `LIBREOFFICE_TIMEOUT_S`. Defina como 0 para não ter limite. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Tempo limite de uma conversão do LibreOffice (Word, Excel e PowerPoint para PDF, os conversores de documentos e as prévias de documentos), em segundos. Defina como `0` para não ter limite. |
| `GS_TIMEOUT_S` | `120` | Tempo limite de uma passada do Ghostscript ao converter PDFs no Grayscale PDF, PDF/A Convert e Compress PDF, em segundos. Defina como `0` para não ter limite. O limite da tarefa também se aplica (`JOB_TIMEOUT_FAST_S` para Grayscale PDF e PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Máximo de quadros que o Remover Fundo de GIF aceita em uma animação. Animações mais longas recebem `400` com o número de quadros. Defina como 0 para não ter limite de quadros; um orçamento de pixels separado continua valendo. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (desligado) | Limite de espaço de endereçamento, em megabytes, para cada um destes processos auxiliares: ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc e pdfcpu nos mecanismos de mídia e de documentos, além de, para imagens, exiftool, os decodificadores e codificadores HEIF, JPEG XL e JPEG 2000, o decodificador RAW e o decodificador de fallback do ffmpeg. O ImageMagick não tem limite, porque já possui limites de memória próprios, nem o sidecar de IA. Um processo que ultrapassa o limite é encerrado em vez de levar o contêiner inteiro ao encerramento por falta de memória. Ele limita a memória virtual, não a residente, então defina um valor bem acima do que um processo realmente usa. O codificador JPEG XL é o que mais precisa: uma imagem de 24 MP precisou de cerca de 1,8 GB e falhou com 1 GB, e mais threads ou CPUs não mudam muito isso. Enquanto o limite estiver definido, o codificador HEIF fica restrito a duas threads de trabalho, o que reduz uma codificação de 24 MP para cerca de 0,8 GB ao custo de uma codificação mais lenta. Comece em `2048` e reduza somente depois de testar seus maiores arquivos. Defina como 0 para desativar e depender do limite de memória do contêiner. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Maior campo `settings` que uma requisição de ferramenta pode conter, em kilobytes, contados em bytes UTF-8. Requisições acima do limite recebem `400`. Defina como 0 para não ter limite. As configurações reais das ferramentas são bem menores que 64 KB, então aumente este valor apenas se um cliente enviar configurações excepcionalmente grandes. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Maior arquivo de legendas (`.srt`, `.vtt`, `.ass`) que Gravar Legendas e Incorporar Legendas aceitam, em megabytes. Arquivos maiores recebem `400` com o tamanho do arquivo e o limite. Defina como 0 para não ter limite. Um arquivo de legendas de um longa-metragem costuma ter bem menos de 1 MB. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Maior entrada que as conversões YAML para JSON, JSON para YAML e XML para CSV aceitam, em megabytes. Arquivos maiores recebem `400` com o limite configurado. Defina como 0 para não ter limite específico de conversão; o limite de upload compartilhado (`MAX_UPLOAD_SIZE_MB`) continua valendo. |
| `MAX_CHART_DATA_POINTS` | `100` | Máximo de pontos de dados que o Chart Maker desenha de uma entrada CSV ou JSON. Uma entrada maior recebe `400` com o limite configurado. Defina como 0 para não ter limite; o SVG cresce com o número de pontos, então aumente só até onde seu servidor consegue gerar o PNG. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Maior valor que Editar Metadados grava em uma única tag (artista, descrição, palavras-chave etc.), em caracteres. Valores mais longos recebem `400` com o nome da tag e o limite. Defina como 0 para não ter limite. Aumente se você guarda legendas ou descrições longas. O valor de uma tag também precisa caber em `MAX_SETTINGS_PAYLOAD_KB` e no limite por argumento do sistema operacional (128 KB no Linux). |

### Ferramentas de IA {#ai-tools}

Elas são lidas pelo sidecar Python. Defina-as no ambiente do contêiner (ou em `.env` para os arquivos Compose publicados) e reinicie.

| Variável | Padrão | Descrição |
|---|---|---|
| `SNAPOTTER_GPU` | (vazio) | Defina como `0`, `false` ou `no` para manter todas as ferramentas de IA na CPU mesmo quando há uma GPU. Qualquer outro valor, ou deixá-la vazia, permite que o SnapOtter use a GPU detectada. Use quando uma GPU pequena fica sem memória no meio de um trabalho, ou quando um problema de driver faz as execuções em GPU falharem. É mais provável que importe em instalações nativas e LXC, que agora usam a GPU quando a roda pip do cuDNN está presente. As execuções em CPU são mais lentas, e `MAX_CPU_UPSCALE_MP` se aplica à ampliação. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Pasta que contém o modelo de inpainting Stable Diffusion 1.5 (formato diffusers) que o Apagador de objetos usa no modo de alta qualidade. O pacote de recursos `inpaint-hq` o coloca aqui, então altere somente se você guarda o modelo em outro lugar. `MODELS_PATH` é definida pelo SnapOtter como `ai/models` dentro do diretório de dados. |
| `SD15_INPAINT_STEPS` | `28` | Passos de remoção de ruído por apagamento. Mais passos podem acrescentar detalhe e levam proporcionalmente mais tempo. |
| `SD15_INPAINT_STRENGTH` | `0.95` | Quanto o modelo pode repintar a área mascarada, de 0 a 1. Valores baixos mantêm mais pixels originais (a área é preenchida primeiro a partir do entorno e depois levemente refinada). Valores altos deixam o modelo repintar com mais liberdade, e `1` ignora o entorno e pinta a partir de ruído, o que torna mais provável inventar um objeto novo. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | Com que força o modelo segue os prompts. Valores altos os seguem de forma mais literal; valores muito altos podem parecer duros. |
| `SD15_INPAINT_PROMPT` | (vazio) | Texto que descreve o que pintar na área apagada. Vazio funciona melhor para remoção, porque o modelo então continua o entorno. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Texto que descreve o que manter fora da área apagada. O padrão evita que um objeto novo seja pintado no espaço. |
| `SD15_INPAINT_SEED` | `0` | Semente aleatória. Uma semente fixa faz a mesma imagem e a mesma máscara serem apagadas do mesmo jeito sempre. Altere para obter um resultado diferente. |
| `AI_PRELOAD_BUNDLES` | (vazio) | Instala estes pacotes de recursos de IA na inicialização, sem login de administrador. Use `all` ou uma lista de ids separados por vírgula da [tabela de pacotes](/pt-BR/api/ai#feature-bundles). Um id desconhecido interrompe a inicialização, e um pacote já instalado é ignorado na próxima inicialização. Para uma instalação única em um servidor em execução, execute `snapotter-features preload --bundles all` no contêiner. |

### Worker de IA remoto {#remote-ai-worker}

Um servidor pequeno, como um NAS ou um mini PC, pode repassar a inferência de IA para uma máquina separada com GPU. Essa máquina executa a imagem do SnapOtter como worker de IA: ela serve as ferramentas de IA por HTTP e mantém os modelos carregados na memória entre as requisições. Ela não executa interface web, Postgres nem Redis. Os arquivos só saem do seu servidor SnapOtter durante um job e são excluídos no worker antes de o resultado ser devolvido. As ferramentas de documentos sempre rodam no próprio servidor SnapOtter. O OCR preciso também roda no worker quando ele tem seu próprio runtime de OCR preciso instalado para a mesma versão do SnapOtter.

Defina estas variáveis no servidor SnapOtter que envia jobs para o worker:

| Variável | Padrão | Descrição |
|---|---|---|
| `AI_REMOTE_URL` | (vazio) | Endereço do worker de IA, por exemplo `http://gpu-box.lan:13590`. Vazio executa todas as ferramentas de IA neste servidor. Só são aceitas URLs http e https sem credenciais, query string ou fragmento. Ferramentas de IA cujos bundles estão instalados no worker aparecem como instaladas aqui, então os bundles não precisam estar também neste servidor. |
| `AI_REMOTE_TOKEN` | (vazio) | Segredo compartilhado enviado ao worker em cada requisição. Obrigatório quando `AI_REMOTE_URL` aponta para algo diferente do endereço de loopback. Use o mesmo valor do worker, por exemplo gerado com `openssl rand -hex 32`. Também aceito como `AI_REMOTE_TOKEN_FILE` para secrets do Docker e do Kubernetes. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | Quanto tempo esperar, em milissegundos, até o worker aceitar uma conexão antes de desistir dele para aquele job. O padrão dá tempo a um worker que acorda da suspensão via Wake-on-LAN. |
| `AI_REMOTE_FALLBACK` | `local` | O que acontece quando o worker não responde a tempo. `local` executa o job neste servidor se o bundle dele estiver instalado aqui. `none` faz o job falhar com um erro 503. Com qualquer uma das opções, um job cujo bundle está instalado apenas no worker falha enquanto o worker estiver inacessível. |

Defina estas variáveis no worker:

| Variável | Padrão | Descrição |
|---|---|---|
| `SNAPOTTER_ROLE` | (vazio) | Defina como `ai-worker` para iniciar o contêiner como worker de IA em vez do aplicativo SnapOtter. O worker pula a configuração do banco de dados, continua aplicando `PUID` e `PGID`, prepara o ambiente de IA e então inicia o servidor do worker. Qualquer outro valor interrompe o contêiner com um erro. |
| `AI_REMOTE_TOKEN` | (vazio) | O mesmo segredo compartilhado do servidor SnapOtter. O worker se recusa a iniciar sem ele, porque escuta em todas as interfaces de rede. |
| `AI_REMOTE_PORT` | `13590` | Porta em que o worker escuta. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Endereço em que o worker escuta dentro do contêiner. Defina `127.0.0.1` para aceitar apenas conexões da mesma máquina, o que também dispensa a exigência do token. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Maior requisição, em bytes, que o worker aceita, incluindo os arquivos de entrada. Requisições maiores recebem um erro 413. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Solicitações de Accurate OCR permitidas aguardando atrás da que está em execução no worker. Acima disso o worker responde `503` antes de preparar o upload, e o servidor usa o próprio runtime quando `AI_REMOTE_FALLBACK` permite. Defina 0 para não limitar a fila. |
| `AI_PRELOAD_BUNDLES` | (vazio) | Instala estes bundles de recursos de IA no worker antes que ele aceite requisições, sem banco de dados nem login de administrador. Defina `all` ou uma lista de IDs separados por vírgula da [tabela de bundles](/pt-BR/api/ai#feature-bundles). Bundles já instalados são ignorados. O worker ignora `ocr`, porque o runtime de OCR preciso tem seu próprio instalador, que esta configuração não executa. |

Para iniciar um worker em uma máquina com GPU NVIDIA, baixe `docker/docker-compose-ai-worker.yml` da versão que você usa, coloque `AI_REMOTE_TOKEN` e `AI_PRELOAD_BUNDLES` em um arquivo `.env` ao lado dele e inicie-o com `docker compose -f docker-compose-ai-worker.yml up -d`. Depois defina `AI_REMOTE_URL` e o mesmo `AI_REMOTE_TOKEN` no seu servidor SnapOtter e reinicie-o. O worker responde a `GET /livez` sem token, e é isso que a verificação de saúde dele usa.

**OCR preciso em um worker.** O `AI_PRELOAD_BUNDLES` do worker ignora `ocr`, porque o pacote preciso tem seu próprio instalador assinado. Instale-o uma vez com a imagem do SnapOtter da mesma versão do worker, no volume de dados do worker, com o worker parado:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

O contêiner avulso executa o app normal com seus bancos de dados integrados enquanto o instalador trabalha, e o pacote permanece no volume de dados compartilhado. Inicie o worker novamente depois que a instalação terminar; `/v1/capabilities` passa a informar `ocrRuntime.available: true`. O runtime está vinculado à versão do SnapOtter, então repita esta etapa depois de atualizar o worker.

O worker usa HTTP sem criptografia. Mantenha-o em uma rede confiável ou VPN, ou coloque na frente dele um proxy reverso com TLS, e nunca publique a porta dele na internet.

**Wake-on-LAN.** Um worker que entra em suspensão entre jobs pode ser acordado pela primeira requisição. Ative o Wake-on-LAN no firmware e no sistema operacional do worker e faça seu roteador ou um pequeno utilitário enviar o magic packet quando chegar tráfego para o endereço do worker. O SnapOtter espera até `AI_REMOTE_CONNECT_TIMEOUT_MS` pela resposta do worker. Aumente esse valor se sua máquina demorar mais para acordar, e mantenha `AI_REMOTE_FALLBACK` em `local` se os jobs devem continuar rodando enquanto o worker estiver suspenso ou desligado.

### Engines {#engines}

O SnapOtter procura cada binário de processamento em `$PATH` dentro do contêiner, então estas variáveis ficam vazias a menos que você monte uma compilação própria.

| Variável | Padrão | Descrição |
|---|---|---|
| `FFMPEG_PATH` | (vazio) | Caminho do binário `ffmpeg` por trás das ferramentas de vídeo e áudio. |
| `FFPROBE_PATH` | (vazio) | Caminho de `ffprobe`, que lê arquivos de mídia antes de serem processados. Aponte para a mesma compilação de `FFMPEG_PATH`. |
| `QPDF_PATH` | (vazio) | Caminho de `qpdf`, usado pelas ferramentas de PDF e para verificar PDFs enviados. |
| `SOFFICE_PATH` | (vazio) | Caminho do `soffice` do LibreOffice, usado nas conversões de documentos de escritório. |
| `PDFCPU_PATH` | (vazio) | Caminho de `pdfcpu`, usado por algumas ferramentas de PDF. |
| `GS_PATH` | (vazio) | Caminho do `gs` do Ghostscript, usado pelas ferramentas de PDF e pelo OCR de PDF. |
| `PANDOC_PATH` | (vazio) | Caminho de `pandoc`, usado nas conversões de documentos. |
| `TESSERACT_PATH` | (vazio) | Caminho de `tesseract`, usado pelas ferramentas de OCR e pelo OCR de PDF. |
| `CAIRE_PATH` | (vazio) | Caminho de `caire`, usado no redimensionamento sensível ao conteúdo. |
| `SNAPOTTER_FONT_FILE` | (vazio) | Arquivo de fonte para textos desenhados sobre vídeo (gravar legendas, marca-d'água em vídeo). Vazio usa a primeira fonte que a imagem encontrar. |
| `SNAPOTTER_FONT_FAMILY` | (vazio) | Nome da família de `SNAPOTTER_FONT_FILE`. Vazio significa `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (vazio) | Família de codificadores de vídeo por hardware, `nvenc` ou `vaapi`. Vazio codifica por software. |

`SNAPOTTER_HW_ACCEL` exige um ffmpeg compilado com essa família de codificadores, e o ffmpeg da imagem não tem nenhuma das duas. Com o binário da própria imagem, a configuração recorre à codificação por software e avisa isso no log de inicialização. Para usá-la, monte sua própria compilação do ffmpeg, aponte `FFMPEG_PATH` e `FFPROBE_PATH` para ela e dê ao contêiner o dispositivo de GPU. Para `nvenc`, defina também `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`: a imagem pede apenas `compute,utility`, e sem `video` o runtime da NVIDIA não monta a biblioteca de codificação, então o codificador aparece na lista mas toda codificação falha. Um caminho de substituição que não existe ou não é executável também é citado no log de inicialização, e todo job que precisa desse binário falha até você corrigir o caminho ou removê-lo.

Os arquivos Compose publicados repassam todas elas a partir de `.env`, então defini-las lá é suficiente.

### Limpeza {#cleanup}

| Variável | Padrão | Descrição |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | Por quanto tempo os resultados de processamento não salvos (uploads brutos e saídas de ferramentas) são mantidos antes da exclusão automática. Os arquivos que você salva explicitamente na biblioteca de Arquivos não são afetados e persistem até você excluí-los. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | Com que frequência o job de limpeza é executado. |
| `JOBS_RETENTION_DAYS` | `30` | Dias que o registro de um job concluído (finalizado, com falha ou cancelado) é mantido antes de a varredura de retenção, que roda a cada 6 horas, excluí-lo. Um administrador pode substituí-lo em Configurações > Sistema. Usuários e equipes sob retenção legal mantêm os seus. Defina como 0 para mantê-los para sempre. |
| `AUDIT_RETENTION_DAYS` | `0` (para sempre) | Dias que as entradas do log de auditoria são mantidas. Mesmas regras de substituição e de retenção legal. Nada é excluído enquanto o registro de auditoria à prova de adulteração estiver ativo. Defina como 0 para mantê-las para sempre. |

### Licença enterprise {#enterprise-license}

| Variável | Padrão | Descrição |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (vazio) | Chave de licença que libera os recursos enterprise, como SAML, SCIM e armazenamento S3. Lida na inicialização, então reinicie após alterá-la. Uma chave inválida ou expirada registra um aviso e o servidor roda sem eles. No contêiner você pode montá-la em vez disso, por meio de `SNAPOTTER_LICENSE_KEY_FILE` (veja [Docker secrets](/pt-BR/guide/security#docker-secrets)). |

### Aparência {#appearance}

| Variável | Padrão | Descrição |
|---|---|---|
| `DEFAULT_THEME` | `light` | Tema padrão para novas sessões. `light`, `dark` ou `system`. |
| `DEFAULT_LOCALE` | `en` | Idioma padrão da interface. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Layout padrão das ferramentas. `sidebar` ou `fullscreen`. |
| `DISABLED_TOOLS` | (vazio) | IDs de ferramentas separados por vírgulas para ocultar no primeiro início, por exemplo `resize,crop,convert`. Define o valor de Configurações > Ferramentas apenas no primeiro início, então uma alteração posterior do administrador prevalece; vazio não desativa nada. IDs desconhecidos são ignorados com um aviso na inicialização. Desativar uma ferramenta base também desativa os presets de conversão e compressão dela. |
| `DISABLE_AI_TOOLS` | `false` | Defina como `true` para ocultar todas as ferramentas de IA da grade e da busca, recusar sua rota de API e ignorá-la em pipelines e execuções em lote. Lido na inicialização, então reinicie após alterar. Configurações > Recursos de AI deixam de oferecer instalações enquanto estiver ativo; um administrador não pode substituí-lo em Configurações > Ferramentas. |

### Permissões do Docker {#docker-permissions}

| Variável | Padrão | Descrição |
|---|---|---|
| `PUID` | `999` | Executa o processo do contêiner com este UID. Defina de acordo com o usuário do host para bind mounts (`id -u`). Exige um sistema de arquivos raiz gravável; veja o [guia de segurança](/pt-BR/guide/security#why-read-only-is-not-set). Se o ID não puder ser aplicado, o contêiner para com um erro em vez de iniciar como 999. |
| `PGID` | `999` | Executa o processo do contêiner com este GID. Defina de acordo com o grupo do host para bind mounts (`id -g`). Exige um sistema de arquivos raiz gravável; veja o [guia de segurança](/pt-BR/guide/security#why-read-only-is-not-set). Se o ID não puder ser aplicado, o contêiner para com um erro em vez de iniciar como 999. |

## Exemplo com Docker {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## Volumes {#volumes}

A stack Docker Compose usa quatro volumes:

- `/data` (app) - Modelos de IA, venv do Python e arquivos do usuário. Monte-o para manter os arquivos enviados e os bundles de IA instalados entre reinicializações.
- `/tmp/workspace` (app) - Armazenamento temporário dos arquivos em processamento. Pode ser efêmero, mas montá-lo evita encher a camada gravável do contêiner.
- `SnapOtter-pgdata` (postgres) - Diretório de dados do PostgreSQL. Guarda todos os dados relacionais (usuários, configurações, pipelines, jobs, log de auditoria). Faça backup por meio de `pg_dump` ou de um snapshot do volume.
- `SnapOtter-redisdata` (redis) - Arquivo append-only do Redis para filas de jobs duráveis.