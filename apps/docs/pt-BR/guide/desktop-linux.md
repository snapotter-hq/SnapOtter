---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: d47170033258
i18n_hash_version: 2
---
# SnapOtter para Linux {#snapotter-for-linux}

O aplicativo desktop do SnapOtter executa as mesmas ferramentas da imagem Docker no seu próprio computador, sem Docker. Ele foi feito para Linux de 64 bits em Intel e AMD e testado no Ubuntu 24.04.

## Instalação {#install}

Há três formas de instalar, e o aplicativo é o mesmo. O `.deb` e o AppImage vêm da [página de download](https://snapotter.com/download), e os links diretos são `https://dl.snapotter.com/latest/snapotter_amd64.deb` e `https://dl.snapotter.com/latest/SnapOtter.AppImage`. Os números de versão aparecem nos exemplos abaixo; use o nome do arquivo que você salvou.

- **`.deb` (recomendado)** para Ubuntu, Debian e derivados:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **Repositório apt** se você quiser que o `apt upgrade` mantenha o SnapOtter atualizado. É opcional: instalar o `.deb` não o adiciona. No Ubuntu 24.04, Debian 12 e posteriores:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  A chave só dá garantia para este repositório, porque `Signed-By` a prende a esta única fonte. Para deixar de usar o repositório, exclua `/etc/apt/sources.list.d/snapotter.sources` e `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** para as demais distribuições. Torne-o executável e execute:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Se aparecer `No suitable fusermount binary found`, instale o FUSE 3 (`sudo apt install fuse3` no Ubuntu). Ou execute com `--appimage-extract-and-run`, que extrai cerca de 270 MB em `/tmp` toda vez que você o inicia.

## Primeira execução {#first-run}

Na primeira inicialização, o SnapOtter baixa o próprio runtime (cerca de 2,5 GB), confere a assinatura e o checksum e o descompacta para cerca de 7,5 GB. Tenha cerca de 15 GB livres. As inicializações seguintes levam alguns segundos e não precisam de rede.

O aplicativo verifica se há novas versões. Você pode desativar isso no menu do SnapOtter (veja [Atualizações](#updates)).

A tela de configuração tem uma caixa **Share anonymous usage and crash reports**. Ela não envia nomes de arquivos, conteúdo de arquivos nem dados pessoais, e você pode alterá-la depois nas Configurações.

### A permissão única (AppImage no Ubuntu 24.04 e posteriores) {#sandbox-permission}

O SnapOtter processa seus arquivos dentro de um sandbox (`bwrap`, do projeto bubblewrap). O Ubuntu 24.04 e posteriores restringem o tipo de sandbox necessário, então algo precisa concedê-lo.

- O `.deb` traz a própria cópia de `bwrap` em `/usr/lib/snapotter/bwrap` e um perfil do AppArmor em `/usr/share/snapotter/snapotter-bwrap.apparmor`. Em sistemas que restringem o sandbox (Ubuntu 24.04 e posteriores), o pacote copia o perfil para `/etc/apparmor.d/snapotter-bwrap` e o carrega para você.
- O AppImage não consegue instalar arquivos para todo o sistema por conta própria, então pede uma vez. Clique em **Add the permission** e digite sua senha. Em um terminal, você pode fazer o mesmo com:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Ele usa `pkexec` para colocar uma cópia de `bwrap` em `/usr/local/lib/snapotter/bwrap` e, quando o AppArmor do sistema aceita o perfil, instala-o em `/etc/apparmor.d/snapotter-bwrap-local`. O perfil cita apenas esse arquivo, então `/usr/bin/bwrap` continua tão restrito quanto antes.

Em distribuições que não restringem o sandbox, nenhuma das duas etapas é necessária.

## Abrir arquivos {#open-files}

O SnapOtter aparece no menu **Open With** do seu gerenciador de arquivos para os tipos de arquivo que suas ferramentas aceitam. Abrir um arquivo compatível dessa forma, ou passá-lo na linha de comando com `snapotter <file>` ou `./SnapOtter-<version>.AppImage <file>`, traz a janela em execução para frente e carrega o arquivo em uma ferramenta compatível. Arrastar um arquivo para a janela do SnapOtter o coloca na área de upload da ferramenta aberta.

## Verifique o download {#verify}

Cada release tem um arquivo `SHA256SUMS` ao lado dos instaladores, e o `.deb` e o AppImage têm assinaturas minisign. Use os links com versão da [página de download](https://snapotter.com/download), porque o arquivo de checksums lista nomes de arquivo com versão (`snapotter_<version>_amd64.deb`, não o alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Para verificar o próprio arquivo de checksums, instale o [minisign](https://jedisct1.github.io/minisign/) e execute:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

A chave pública é a segunda linha do valor `current` decodificado de base64 em [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) no repositório. O aplicativo usa a mesma chave para verificar o próprio runtime e suas atualizações. Você pode verificar o `.deb` ou o AppImage diretamente da mesma forma, usando `<file>.minisig`.

## Atualizações {#updates}

O SnapOtter consulta `dl.snapotter.com` em busca de uma nova versão um minuto depois de iniciar e, em seguida, uma vez por dia. A requisição não carrega nenhum identificador e é separada da análise de uso: desative-a com **Check for Updates Automatically** no menu do SnapOtter e use **Check for Updates…** quando quiser. Quando há uma nova versão, o SnapOtter pergunta antes de baixar qualquer coisa. O AppImage se atualiza sozinho: o SnapOtter confere a assinatura do download, substitui o arquivo AppImage e reinicia, perguntando de novo antes caso algo ainda esteja em execução. Uma instalação com `.deb` não consegue se substituir sem root, então o SnapOtter avisa sobre a nova versão e abre a página de download.

## Onde ficam as coisas {#where-things-live}

| O quê | Onde |
|---|---|
| Runtime, seus arquivos, configurações | `~/.local/share/snapotter/` (seus arquivos e o banco de dados ficam na pasta `data/` dele) |
| Logs | `~/.local/share/snapotter/logs/` |
| Arquivos baixados pelo aplicativo | sua pasta Downloads |

Se `XDG_DATA_HOME` estiver definida, a pasta passa a ser `$XDG_DATA_HOME/snapotter/`.

## Pouco espaço em disco {#low-disk}

O SnapOtter fica de olho no espaço livre onde seus dados estão. Abaixo de 5 GB, mostra um aviso. Abaixo de 2 GB, para o runtime antes que as gravações comecem a falhar e o inicia de novo depois que você liberar espaço e escolher **Try again**.

## GPU {#gpu}

O uso da GPU vem ativado por padrão. Com um driver NVIDIA instalado, o SnapOtter entrega a GPU às suas ferramentas de IA automaticamente; sem ele, executa-as na CPU. Para forçar a CPU, feche o SnapOtter, defina `"gpu": "off"` em `~/.local/share/snapotter/shell.json` e inicie-o de novo.

## O que o sandbox protege e o que não protege {#sandbox-limits}

- Somente a janela do próprio SnapOtter pode usar o aplicativo. Ele escuta apenas em `127.0.0.1`, recusa requisições de páginas da web no seu navegador e recebe uma nova chave de sessão a cada inicialização.
- O runtime é somente leitura dentro do sandbox, então um arquivo hostil não pode alterar os programas que abrem os arquivos seguintes.
- Ele não protege contra outros programas que você executa com o seu próprio usuário. Eles já podem ler seus arquivos. Também podem ler a chave de sessão do aplicativo em execução (em `/proc/<pid>/environ`) e as senhas do banco de dados em `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Os processos do sandbox mantêm os grupos aos quais seu usuário pertence. Isso só importa para as visões somente leitura de `/sys` e `resolv.conf` que o sandbox compartilha com o host.

## Solução de problemas {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): execute `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` ou reinstale o pacote.
- **"The permission couldn't be added"** (AppImage): tente de novo e confira se um agente de autenticação polkit está em execução. Sem ele, `pkexec` não consegue pedir sua senha.
- **"Port 1349 is in use"**: feche o programa que a está usando e clique em **Try again**, ou clique em **Use a different port**. Uma nova porta redefine as preferências que a janela guarda, como tema, idioma, assinaturas salvas e o salvamento automático do editor.
- **Qualquer outro problema**: o cartão de erro tem **Copy diagnostics**, que omite seu nome de usuário e a pasta pessoal, e **Repair runtime**, que baixa o runtime de novo e mantém seus arquivos.

## Desinstalação {#uninstall}

Para excluir o ambiente de execução, seus arquivos e configurações de dentro do aplicativo, escolha **Remover dados do SnapOtter…** no menu do SnapOtter. Ele pede confirmação, interrompe o SnapOtter, exclui os dados e o armazenamento da janela e abre a tela de configuração novamente.

Remover o aplicativo por qualquer uma das duas formas abaixo deixa seus arquivos em `~/.local/share/snapotter/`. Exclua essa pasta se não quiser mantê-los.

- **`.deb`:** o pacote se chama `snapotter` (o arquivo baixado é `snapotter_<version>_amd64.deb`). Execute:

  ```bash
  sudo apt remove snapotter
  ```

  Isso remove o aplicativo, a cópia dele de `bwrap` e o perfil do AppArmor.
- **AppImage:** execute-o uma vez com `--remove-sandbox-helper`. Ele pede sua senha e depois exclui `/usr/local/lib/snapotter/bwrap` e `/etc/apparmor.d/snapotter-bwrap-local`. Depois disso, exclua o arquivo AppImage. Excluir o arquivo primeiro deixa esses dois para trás, porque nada mais os remove.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
