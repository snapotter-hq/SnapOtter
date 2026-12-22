---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 904aafc502c2
i18n_hash_version: 2
---
# SnapOtter para Windows {#snapotter-for-windows}

O aplicativo desktop do SnapOtter executa as mesmas ferramentas da imagem Docker no seu próprio PC, sem Docker. Ele roda o SnapOtter dentro do WSL 2, o Subsistema do Windows para Linux que acompanha o Windows, e somente a janela do SnapOtter pode se comunicar com ele. Foi feito para PCs de 64 bits Intel e AMD e testado no Windows 10 22H2 (build 19045).

## Requisitos {#requirements}

- Windows 11, ou Windows 10 versão 2004 (build 19041) ou posterior, em um PC x64. O Windows em Arm ainda não é compatível.
- WSL 2. Se não estiver instalado, o SnapOtter se oferece para instalá-lo para você (veja [Primeira execução](#first-run)).
- Virtualização de hardware ativada (Intel VT-x ou AMD-V). A maioria dos PCs já vem com ela ativada.
- Cerca de 16 GB de espaço livre em disco para a primeira configuração: 2,7 GB de download, os 8,4 GB para os quais ele é descompactado e 5 GB de folga para trabalhar.
- 8 GB de RAM ou mais. O reconhecimento de texto (OCR) e as ferramentas de IA exigem que o WSL tenha pelo menos 4,5 GB.

## Instalação {#install}

1. Baixe o instalador na [página de download](https://snapotter.com/download) (link direto: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) e abra-o. Ele instala apenas para o seu usuário e não pede direitos de administrador.
2. Abra o SnapOtter pelo menu Iniciar.

### SmartScreen {#smartscreen}

O instalador é assinado com o Azure Artifact Signing. O Windows SmartScreen constrói reputação por editor e por arquivo, então, enquanto uma release nova é recente, ele ainda pode exibir "O Windows protegeu seu PC" ou "aplicativo não reconhecido". Se isso acontecer, clique com o botão direito no instalador, abra **Properties** e confira, na guia **Digital Signatures**, se a assinatura é válida e se o signatário é CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Depois selecione **More info** e **Run anyway**. Para ter certeza de que o arquivo é o que publicamos, [verifique o download](#verify) primeiro.

### Verifique o download {#verify}

Cada release tem um arquivo `SHA256SUMS` ao lado dos instaladores. A página de download aponta para o instalador com versão, cujo nome corresponde ao arquivo de checksums. No PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Compare o resultado com a linha desse arquivo em `SHA256SUMS`. O arquivo de checksums também é assinado com [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); a chave pública é a segunda linha do valor `current` decodificado de base64 em [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) no repositório.

## Primeira execução {#first-run}

Na primeira inicialização, o SnapOtter verifica seu PC, depois baixa o próprio runtime (cerca de 2,7 GB), confere a assinatura e o checksum e o descompacta. No nosso notebook de teste (um Intel Core i7-8550U com 16 GB de RAM), a primeira execução inteira levou cerca de 4 minutos em uma rede local rápida. A velocidade do seu download define a maior parte disso.

O aplicativo verifica se há novas versões. Você pode desativar isso no menu do SnapOtter (veja [Atualizações](#updates)).

A tela de configuração tem uma caixa **Share anonymous usage and crash reports**. Ela não envia nomes de arquivos, conteúdo de arquivos nem dados pessoais, e você pode alterá-la depois nas Configurações.

Se o WSL ainda não estiver instalado, o SnapOtter mostra um cartão **Install WSL**. A instalação pede permissão de administrador e depois exige uma reinicialização. Escolha **Restart now**, ou **Later** para reiniciar por conta própria. Depois que você entrar de novo, o SnapOtter abre outra vez e continua de onde parou.

## Inicialização e encerramento {#startup-and-shutdown}

Depois da configuração, o SnapOtter fica pronto em cerca de 30 segundos no notebook de teste. Fechar a janela encerra tudo de forma limpa em cerca de 5 segundos.

## Abrir arquivos {#open-files}

O SnapOtter aparece no menu **Open With** do Windows para os tipos de arquivo que suas ferramentas aceitam. Abrir um arquivo compatível dessa forma traz a janela do SnapOtter para frente e carrega o arquivo em uma ferramenta compatível, inclusive quando o SnapOtter já está em execução. Arrastar um arquivo para a janela do SnapOtter o coloca na área de upload da ferramenta aberta.

## Memória e ferramentas de IA {#memory-and-ai}

O WSL tem um único limite de memória, compartilhado por todas as suas distribuições Linux e pelo Docker Desktop. Ele é definido em `%USERPROFILE%\.wslconfig` e, por padrão, equivale à metade da sua RAM. Se o WSL tiver menos de 4,5 GB, o SnapOtter mostra um cartão avisando que o OCR e as ferramentas de IA não vão funcionar. Você pode:

- **Let WSL use more memory.** O SnapOtter altera `.wslconfig` somente se você marcar a caixa que diz que entende que isso reinicia o WSL. Essa reinicialização para por um instante suas outras distribuições Linux e o Docker Desktop. Antes, o SnapOtter salva um backup do arquivo ao lado dele (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Todo o resto funciona.

Para alterar você mesmo, defina `memory=` em `[wsl2]` no `%USERPROFILE%\.wslconfig` e depois execute `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

O OCR funcionou no notebook de teste de 16 GB, em que o WSL podia usar 12 GB.

## O que você verá no Windows {#what-youll-see}

- Uma distribuição Linux chamada **SnapOtter** aparece na lista de perfis do Windows Terminal e em **Linux** no Explorador de Arquivos. Ela guarda o runtime do SnapOtter e seus arquivos. Deixe-a onde está: removê-la exclui sua biblioteca do SnapOtter.
- O SnapOtter mexe somente na própria distribuição. Ele não inicia, para nem altera suas outras distribuições, exceto pela reinicialização do WSL que você aceita no cartão de memória.
- A distribuição não consegue acessar sua unidade C: nem iniciar programas do Windows. O SnapOtter desativa as duas coisas para ela.

## Espaço em disco {#disk-space}

A distribuição SnapOtter guarda tudo em um único disco virtual, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, que cresce conforme você usa o SnapOtter. O SnapOtter marca esse disco como esparso (sparse), então o Windows recupera espaço quando arquivos dentro dele são excluídos. O WSL só permite isso enquanto o disco não está em uso, então, se outra distribuição ou o Docker Desktop mantiver o WSL em execução, isso acontece na primeira vez em que o WSL ficar ocioso. O WSL considera os discos esparsos experimentais.

## Atualizações {#updates}

O SnapOtter consulta `dl.snapotter.com` em busca de uma nova versão um minuto depois de iniciar e, em seguida, uma vez por dia. A requisição não carrega nenhum identificador e é separada da análise de uso: desative-a com **Check for Updates Automatically** no menu do SnapOtter e use **Check for Updates…** quando quiser. Quando há uma nova versão, o SnapOtter pergunta antes de baixar qualquer coisa. Ele confere a assinatura do download, executa o instalador e o SnapOtter inicia de novo quando termina. Se algo ainda estiver em execução, como um job ou um upload, pergunta de novo antes. Sua biblioteca permanece na distribuição SnapOtter.

## Pouco espaço em disco {#low-disk}

O SnapOtter verifica o espaço livre na unidade que guarda seus dados. Abaixo de 5 GB, mostra um aviso. Abaixo de 2 GB, para o runtime antes que as gravações comecem a falhar e o inicia de novo depois que você liberar espaço e escolher **Try again**.

## Onde ficam as coisas {#where-things-live}

| O quê | Onde |
|---|---|
| O aplicativo, logs e configurações | `%LOCALAPPDATA%\SnapOtter\` |
| Runtime e seus arquivos | o disco do WSL em `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Arquivos baixados pelo aplicativo | sua pasta Downloads |

## O que ele protege e o que não protege {#security-limits}

- Somente a janela do próprio SnapOtter pode usar o aplicativo. Ele escuta apenas em `127.0.0.1`, recusa requisições de páginas da web no seu navegador e recebe uma nova chave de sessão a cada inicialização.
- Outras contas de usuário do Windows no PC não conseguem usá-lo sem essa chave, e as distribuições WSL pertencem ao usuário que as criou.
- Ele não protege contra outros programas que você executa com o seu próprio usuário. Eles já podem ler seus arquivos e podem abrir a distribuição SnapOtter com `wsl -d SnapOtter`, o que lhes dá o runtime, sua biblioteca, a chave de sessão do aplicativo em execução e as senhas do banco de dados.

## Solução de problemas {#troubleshooting}

- **"Windows protected your PC"** ao abrir o instalador: veja [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: o SnapOtter exige o Windows 10 versão 2004 (build 19041) ou posterior. Instale as atualizações mais recentes do Windows e abra o SnapOtter de novo.
- **"SnapOtter doesn't run on Windows on Arm yet"**: o aplicativo exige um PC x64. Você ainda pode usar o SnapOtter com o [Docker](/pt-BR/guide/getting-started) em outro computador.
- **"Turn on virtualization to run SnapOtter"**: reinicie nas configurações de firmware do PC (muitas vezes F2, F10, Del ou Esc logo depois de ligar), ative Intel Virtualization Technology (VT-x), AMD-V ou SVM Mode e abra o SnapOtter de novo. Se já estiver ativada, abra "Turn Windows features on or off" e confira Virtual Machine Platform.
- **"WSL still isn't ready"** depois da reinicialização: abra o PowerShell como administrador, execute `wsl --install --no-distribution`, reinicie se o Windows pedir e abra o SnapOtter de novo.
- **"WSL localhost forwarding is off"**: seu `%USERPROFILE%\.wslconfig` tem `localhostForwarding=false`, então a janela não consegue acessar o SnapOtter dentro do WSL. Altere para as linhas abaixo, execute `wsl --shutdown` e escolha **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: veja [Memória e ferramentas de IA](#memory-and-ai).
- **"Port 1349 is in use"**: feche o programa que a está usando e clique em **Try again**, ou clique em **Use a different port**. Uma nova porta redefine as preferências que a janela guarda, como tema, idioma, assinaturas salvas e o salvamento automático do editor.
- **Qualquer outro problema**: o cartão de erro tem **Copy diagnostics**, que omite seu nome de usuário e a pasta pessoal, e **Repair runtime**, que baixa o runtime de novo e mantém seus arquivos.

## Desinstalação {#uninstall}

Para remover o ambiente de execução, os arquivos e as configurações enquanto o aplicativo está instalado, escolha **Remover dados do SnapOtter…** no menu do SnapOtter. Ele pede confirmação, interrompe o SnapOtter, remove a distribuição SnapOtter e o disco dela e abre a tela de configuração novamente. Suas outras distribuições não são tocadas.

Abra **Settings > Apps**, selecione **SnapOtter** e escolha **Uninstall**. O desinstalador pergunta se deve excluir os dados do aplicativo:

- Deixe a caixa desmarcada para manter sua biblioteca. A distribuição SnapOtter e o disco dela permanecem, e reinstalar o SnapOtter os reaproveita.
- Marque-a para remover tudo, inclusive a distribuição SnapOtter e o disco dela. Suas outras distribuições não são tocadas.
