---
i18n_source_hash: 3f1030cf4668
i18n_provenance: human
i18n_output_hash: 30cac20bf928
i18n_hash_version: 2
---
# SnapOtter para Mac {#snapotter-for-mac}

O aplicativo desktop do SnapOtter executa as mesmas ferramentas da imagem Docker no seu próprio Mac, sem Docker. Ele roda o SnapOtter dentro de uma pequena máquina virtual Linux fornecida pelo framework Virtualization da Apple, e somente a janela do SnapOtter pode se comunicar com ela. Foi feito para Apple silicon (M1 ou posterior) e exige macOS 14 ou posterior. Foi testado no macOS 26. Macs Intel não são compatíveis.

## Instalação {#install}

1. Baixe a imagem de disco na [página de download](https://snapotter.com/download) (link direto: `https://dl.snapotter.com/latest/SnapOtter.dmg`), abra-a e arraste o SnapOtter para Aplicativos.
2. Abra o SnapOtter. Na primeira inicialização, ele baixa o runtime (cerca de 1 GB), confere a assinatura e o checksum e o descompacta para cerca de 4,5 GB. Nos nossos Macs de teste, essa descompactação, depois do download, levou 24 segundos em um M2 Max e 39 segundos em um MacBook Air M4. Tenha cerca de 11 GB de espaço livre em disco.

O aplicativo verifica se há novas versões. Você pode desativar isso no menu do SnapOtter (veja [Atualizações](#updates)).

A tela de configuração tem uma caixa **Share anonymous usage and crash reports**. Ela não envia nomes de arquivos, conteúdo de arquivos nem dados pessoais, e você pode alterá-la depois nas Configurações.

### Gatekeeper {#gatekeeper}

O aplicativo é assinado com um Apple Developer ID e notarizado pela Apple, então abre como qualquer outro aplicativo de Mac. A identidade de assinatura é "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Para conferir, execute `codesign -dv --verbose=2 /Applications/SnapOtter.app` e leia as linhas `Authority` e `TeamIdentifier`. O macOS pode pedir que você confirme uma vez que quer abrir um aplicativo baixado da internet. Se ele disser que não consegue verificar o aplicativo, o download provavelmente está danificado ou foi alterado. Exclua-o, baixe de novo e [verifique-o](#verify).

### Verifique o download {#verify}

Cada release tem um arquivo `SHA256SUMS` ao lado dos instaladores. Use o link com versão da página de download, para que o nome do arquivo corresponda ao arquivo de checksums:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Compare o resultado com a linha desse arquivo em `SHA256SUMS`. O arquivo de checksums também é assinado com [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); a chave pública é a segunda linha do valor `current` decodificado de base64 em [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) no repositório. A notarização é a verificação da própria Apple, então a imagem de disco em si não tem assinatura minisign.

## Inicialização e encerramento {#startup-and-shutdown}

Depois da configuração, o SnapOtter fica pronto em cerca de 6 a 7 segundos a partir de uma inicialização a frio em um M2 Max (11 segundos no Air M4), e em cerca de 5 a 6 segundos (8 segundos no Air) quando foi usado recentemente. Sair com Cmd+Q encerra tudo de forma limpa em cerca de 3 segundos. Desligar ou reiniciar o Mac faz o mesmo.

Se a energia cair ou você forçar uma reinicialização, pode perder as alterações dos últimos segundos. Arquivos que você terminou há algum tempo estão seguros.

## Abrir arquivos {#open-files}

O SnapOtter aparece no menu **Open With** do Finder para os tipos de arquivo que suas ferramentas aceitam. Abrir um arquivo compatível dessa forma, com `open -a SnapOtter.app <file>`, ou arrastá-lo para o ícone do SnapOtter no Dock traz a janela para frente e carrega o arquivo em uma ferramenta compatível. Arrastar um arquivo para a janela do SnapOtter usa a área de soltar da ferramenta.

## Memória e ferramentas de IA {#memory-and-ai}

O SnapOtter dá à sua máquina virtual metade da memória do Mac, com no mínimo 4,5 GB e no máximo 8 GB:

| Seu Mac | VM do SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB ou mais | 8 GB |

A memória que a VM usou fica com ela até você sair do SnapOtter. Em um Mac de 8 GB, saia do SnapOtter quando terminar de usá-lo.

As ferramentas de IA rodam no processador do seu Mac. A Apple não dá às máquinas virtuais acesso à GPU, então elas funcionam, mas são mais lentas do que em uma placa de vídeo. O reconhecimento de texto (OCR) na melhor qualidade funciona com o tamanho de 4,5 GB, então roda em todo Mac compatível.

## Espaço em disco {#disk-space}

Seus arquivos e modelos de IA ficam em uma única imagem de disco, `~/Library/Application Support/SnapOtter/vm/data.img`. O Finder a mostra com 256 GB, mas ela ocupa apenas o espaço que o SnapOtter gravou. Use Obter Informações e veja "no disco". Depois da primeira inicialização, ela tem cerca de 430 MiB, e a instalação dos modelos de OCR a leva a cerca de 860 MiB. Excluir arquivos no SnapOtter devolve o espaço ao seu Mac. As configurações da interface do SnapOtter, como portas salvas e verificação de atualizações, ficam em `~/Library/Application Support/SnapOtter/shell.json`, e os dados salvos do navegador (assinaturas, modelos, salvamento automático do editor) ficam em `~/Library/WebKit/com.snapotter.desktop`.

O SnapOtter verifica o espaço livre do seu Mac, não o da imagem de disco, porque é esse o número que acaba. Abaixo de 5 GB livres, mostra um aviso. Abaixo de 2 GB, para a VM antes que as gravações comecem a falhar e a inicia de novo depois que você liberar espaço e escolher **Try again**.

## Backups {#backups}

O SnapOtter exclui a própria pasta `vm/` do Time Machine, então sua biblioteca salva não entra no backup. Baixe tudo o que quiser guardar ou copie de outra forma.

## Rede {#network}

A máquina virtual consegue acessar a internet, o que ela precisa para baixar modelos de IA. Nada fora do seu Mac consegue acessar o SnapOtter.

## Atualizações {#updates}

O SnapOtter consulta `dl.snapotter.com` em busca de uma nova versão um minuto depois de iniciar e, em seguida, uma vez por dia. A requisição não carrega nenhum identificador e é separada da análise de uso: desative-a com **Check for Updates Automatically** no menu do SnapOtter e use **Check for Updates…** quando quiser. Quando há uma nova versão, o SnapOtter pergunta antes de baixar qualquer coisa. Ele confere a assinatura do download, substitui o aplicativo e reinicia. Se algo ainda estiver em execução, como um job ou um upload, pergunta de novo antes de reiniciar.

## Onde ficam as coisas {#where-things-live}

| O quê | Onde |
|---|---|
| O aplicativo | `/Applications/SnapOtter.app` |
| Runtime, seus arquivos, configurações | `~/Library/Application Support/SnapOtter/` (a imagem de disco fica na pasta `vm/` dele) |
| Logs | `~/Library/Application Support/SnapOtter/logs/` |

## Solução de problemas {#troubleshooting}

- **"SnapOtter can't be opened"** na primeira inicialização: veja [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: feche o programa que a está usando e clique em **Try again**, ou clique em **Use a different port**. Uma nova porta redefine as preferências que a janela guarda, como tema, idioma, assinaturas salvas e o salvamento automático do editor.
- **Qualquer outro problema**: o cartão de erro tem **Copy diagnostics**, que omite seu nome de usuário e a pasta pessoal, e **Repair runtime**, que baixa o runtime de novo e mantém seus arquivos.

## Desinstalação {#uninstall}

1. Saia do SnapOtter.
2. Arraste o SnapOtter de Aplicativos para o Lixo.
3. Para excluir também seus dados, escolha **Remover dados do SnapOtter…** no menu do SnapOtter antes de arrastar o aplicativo para o Lixo, ou remova `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` e `~/Library/Preferences/com.snapotter.desktop.plist` depois de sair. Arrastar só o aplicativo para o Lixo deixa esses dados no lugar.
