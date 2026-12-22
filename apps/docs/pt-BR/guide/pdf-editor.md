---
description: "Edite um PDF no navegador. Altere texto, adicione conteúdo, anote, preencha e crie formulários, assine, oculte conteúdo, reorganize páginas e compare versões, tudo processado no seu próprio servidor."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: bcf1c4c41f8f
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

O PDF Editor abre um PDF em um espaço de edição completo em `/pdf-editor`. Você pode alterar o texto que já está na página, adicionar texto e imagens, fazer marcações no documento, preencher ou criar formulários, assiná-lo, ocultar conteúdo de forma permanente e reorganizar as páginas. Como toda ferramenta do SnapOtter, o arquivo é processado no seu servidor. O navegador desenha as páginas e coleta suas edições, e o servidor gera o PDF que você baixa.

Para a interface HTTP, consulte [PDF Editor na referência da API REST](/pt-BR/api/rest#pdf-editor).

## Abrir um PDF {#open}

Qualquer uma destas ações inicia uma sessão de edição:

- **Navegação superior**: escolha **PDF Editor** (em um celular, a barra inferior), depois solte um PDF na página, escolha um do seu dispositivo ou use **Abrir da biblioteca** quando a biblioteca de arquivos estiver ativada.
- **Ferramentas**: abra a ferramenta **PDF Editor** e escolha **Abrir o editor de PDF**.
- **Arquivos**: selecione um PDF na biblioteca e escolha **Abrir no PDF Editor**. **Salvar na biblioteca** então adiciona uma nova versão desse arquivo em vez de uma cópia separada, e a versão anterior permanece no histórico.
- **Resultado de uma ferramenta**: depois que uma ferramenta de PDF termina com um único PDF (mesclar, comprimir, OCR e assim por diante), escolha **Editar no PDF Editor** para continuar a partir da saída. Se o editor já tiver edições não salvas, ele pergunta antes de substituí-las.

Um PDF protegido por senha pede a senha e tenta de novo se você errar. O editor envia o arquivo uma única vez e mantém uma cópia de trabalho no servidor durante a sessão, então um PDF grande não é reenviado a cada salvamento.

## Visualizar e navegar {#view}

- As páginas rolam de forma contínua e só são renderizadas quando entram na visualização, então documentos longos continuam leves.
- Use o zoom pela barra de ferramentas, com um gesto de pinça em tela sensível ao toque ou pelo teclado. Ajustar à largura, ajustar à página e tamanho real ficam no menu de zoom. **Girar visualização** gira a exibição sem alterar o arquivo.
- A barra de status mostra o número da página e o zoom. Digite um número nela para ir a uma página.
- Selecione e copie texto direto da página. **Pesquisar** (Ctrl/Cmd+F) lista cada ocorrência, com opções de maiúsculas/minúsculas e palavra inteira, e as destaca na página.
- O painel lateral tem abas para **Páginas** (miniaturas), **Marcadores**, **Pesquisar**, **Comentários**, **Anexos**, **Camadas**, **Assinaturas** e **Redações**. Camadas alterna o conteúdo opcional (somente visualização).
- **Imprimir**, no menu de salvamento, imprime o estado atual renderizado pelo servidor, com as edições incluídas.

## Editar texto existente {#edit-text}

Escolha **Editar texto** e clique em uma linha de texto. Digite por cima e pressione Enter para aplicar ou Esc para cancelar. O painel de propriedades altera a fonte, o tamanho, a cor, o negrito e o itálico do trecho editado.

A edição funciona trecho por trecho, uma sequência de texto em uma fonte e um tamanho. Ela não refaz o fluxo dos parágrafos: se o novo texto for mais longo que o original, ele avança e o editor avisa que sobrepõe o que vem a seguir. Para reescritas maiores, exclua o trecho e adicione uma caixa de texto.

Ao salvar, o servidor remove os glifos originais e grava o novo texto:

- Ele reutiliza a fonte incorporada do próprio PDF quando ela tem todos os caracteres que você digitou.
- Caso contrário, escolhe a fonte mais próxima do conjunto Noto incluído (sans, serif, mono) e mostra uma observação de **substituição de fonte** no trecho.
- Trechos de uma camada de texto de OCR também repintam as palavras digitalizadas por baixo.

**Localizar e substituir** (Ctrl/Cmd+H, ou Cmd+Option+F no Mac) aplica a mesma edição ao documento inteiro. Uma ocorrência que atravessa textos com estilos diferentes é ignorada, e as observações do salvamento informam quantas.

## Adicionar conteúdo {#add-content}

| Ferramenta | O que ela adiciona |
|---|---|
| **Adicionar texto** | Uma caixa de texto com fonte, tamanho, cor, negrito, itálico, sublinhado, alinhamento, altura da linha, fundo, borda, rotação e opacidade. Texto da direita para a esquerda e texto CJK são formatados corretamente. |
| **Adicionar imagem** | PNG, JPEG, WebP ou SVG (rasterizado). Mova, redimensione, gire, corte e defina a opacidade. |
| **Corretivo** | Uma caixa preenchida sobre o conteúdo. Ela esconde o que está embaixo na página, mas **não** o remove. Use [redação](#redact) para qualquer coisa sensível. |
| **Link** | Uma área clicável que aponta para um endereço web (`http`, `https`, `mailto`) ou para outra página. Links existentes podem ser editados ou excluídos. |
| **Cortar páginas** | Define uma caixa de corte para uma página, todas as páginas ou um intervalo. Nada é excluído: o conteúdo fora do corte continua no arquivo. |

Caixas de texto podem ser salvas como conteúdo da página ou como uma anotação FreeText, que continua editável em outros leitores de PDF.

## Anotar e comentar {#annotate}

Toda marcação é uma anotação nativa de PDF, então outros leitores também a mostram.

- **Realçar, sublinhar, tachar, ondulado**: selecione o texto e depois escolha a ferramenta (ou escolha a ferramenta primeiro e selecione).
- **Nota adesiva**, **mão livre** (predefinições de caneta e marca-texto, uma borracha para traços), **formas** (retângulo, elipse, linha, seta, polilinha, polígono, nuvem) e **carimbos** (predefinições como Aprovado, Rascunho e Confidencial, texto personalizado ou uma imagem).
- **Medir**: defina uma escala a partir de uma distância conhecida e meça distância, perímetro e área. O resultado é armazenado como uma anotação de medição com seu rótulo.
- **Painel de comentários**: lista cada anotação com autor, data, status e respostas, e leva até ela. Respostas e mudanças de status (aceito, rejeitado, concluído, cancelado) são salvas no arquivo.
- As anotações que já estão no PDF podem ser selecionadas. Mova, redimensione, mude o estilo, edite ou exclua como as novas.

## Preencher e criar formulários {#forms}

Um PDF com campos de formulário mostra um aviso e destaca os campos. Clique em um campo para preenchê-lo: texto (linha única, várias linhas, em pentes), caixas de seleção, botões de opção, listas suspensas e caixas de lista. Os valores são salvos pelo nome do campo, com os valores de exportação reais do arquivo.

A ferramenta **Formulário** cria, edita e exclui campos: texto, caixa de seleção, grupo de opções, lista suspensa, caixa de lista, espaço reservado para assinatura e botão. Cada um tem nome, dica, indicadores de obrigatório e somente leitura, um valor padrão, opções (rótulo exibido e valor salvo) e configurações de fonte. Excluir um botão de um grupo de opções remove apenas esse botão. Um novo campo que reutiliza um nome existente compartilha o valor dele, e o editor avisa você.

Scripts e cálculos de campos não são executados (veja as [limitações](#limits)).

## Assinar {#sign}

Existem dois tipos de assinatura, e são coisas diferentes.

**Assinatura visual.** Desenhe, digite ou envie uma assinatura, as iniciais ou a data de hoje, depois clique na página para posicioná-la. É uma imagem na página, não uma assinatura criptográfica. As assinaturas salvas ficam apenas neste navegador. Clicar em um campo de assinatura vazio abre o painel de assinatura para ele.

**Assinatura por certificado.** Escolha **Assinar com um certificado**, envie um arquivo `.p12` ou `.pfx` (até 100 KB) e sua senha, depois escolha onde ela vai: um campo de assinatura vazio existente, uma nova caixa que você desenha ou invisível. Motivo, local e contato são opcionais. A assinatura é adicionada como o último passo do salvamento, então todo o resto do documento fica definitivo antes. O certificado e sua senha são usados para esse único salvamento e nunca são armazenados, e nunca são gravados em um rascunho de recuperação.

O painel **Assinaturas** lista as assinaturas que já estão em um PDF: signatário, momento da assinatura, se o conteúdo está íntegro, se algo mudou depois da assinatura e se a assinatura cobre o documento inteiro. Ele lê os dados do próprio arquivo. Não verifica se o certificado pertence a uma cadeia de uma autoridade confiável e nunca faz uma requisição de rede (sem consultas de revogação nem de carimbo de data e hora).

Salvar um PDF que já tem uma assinatura digital reescreve o arquivo, o que invalida essa assinatura. O editor pede que você confirme antes.

## Redigir (ocultar conteúdo) {#redact}

A redação remove o conteúdo de forma permanente ao salvar. Marque o que remover, revise a lista no painel **Redações** e depois salve. O editor pede confirmação quando existem marcações.

Você pode marcar de várias formas:

- **Desenhando uma área.** Tudo o que a caixa toca é removido.
- **Selecionando texto.** Somente os caracteres selecionados são removidos, então linhas vizinhas com entrelinha apertada sobrevivem.
- **Redigir todas as ocorrências** na Pesquisa. O servidor pesquisa o arquivo de novo na hora de salvar e pode encontrar algumas ocorrências a mais ou a menos do que a contagem do editor mostrou.

O que uma redação remove:

- Texto, pixels de imagem e arte vetorial de linhas sob cada marcação. A caixa é preenchida com a cor que você escolher, com texto de sobreposição opcional.
- Anotações, campos de formulário e links que tocam uma marcação.
- Nas redações por pesquisa, cada ocorrência do termo em comentários, endereços de links, valores de formulário, marcadores, anexos e nas propriedades e metadados XMP do documento.

O que ela não faz:

- Não limpa metadados que você não mencionou em uma pesquisa. Ative **Remover também os metadados do documento** para limpar título, autor, assunto e palavras-chave do arquivo salvo.
- Não altera o original no seu dispositivo nem na sua biblioteca. Salve uma cópia e guarde o original em um lugar seguro.
- Uma edição de texto dentro de uma área redigida é descartada, e as observações do salvamento informam isso.

Use o [Corretivo](#add-content) apenas para cobrir algo de forma estética. O texto sob uma caixa de corretivo continua no arquivo.

## Páginas {#pages}

O painel **Páginas** trabalha com miniaturas: arraste para reordenar, selecione várias (clique, Shift ou Ctrl/Cmd, toque longo em telas sensíveis ao toque), gire, exclua, duplique, insira uma página em branco (mesmo tamanho, A4, Carta ou personalizado), insira páginas de outro PDF ou de uma imagem, substitua uma página ou extraia a seleção para um novo PDF. Excluir uma página também remove as edições dela no mesmo passo de desfazer.

## Configurações do documento {#document}

- **Marcadores**: adicione a partir da página atual, renomeie, arraste para reordenar e aninhar, exclua.
- **Rótulos de página** (algarismos romanos, prefixos e assim por diante) e **metadados** (título, autor, assunto, palavras-chave).
- **Anexos**: veja e baixe arquivos incorporados, adicione arquivos, remova-os.

## Cabeçalho, rodapé, números Bates e marca d'água {#page-marks}

Cada um tem uma caixa de diálogo com pré-visualização ao vivo e um intervalo de páginas.

- **Cabeçalho e rodapé** com texto à esquerda, ao centro e à direita. Os tokens `{page}`, `{pages}`, `{date}` e `{title}` preenchem o número da página, o total de páginas, a data de salvamento e o título do documento. Opcionalmente, pule a primeira página.
- **Numeração Bates** com prefixo, sufixo, número inicial, quantidade de dígitos e uma de seis posições de canto ou borda.
- **Marca d'água** de texto ou imagem: opacidade, rotação, centralizada ou em mosaico, sobre ou sob o conteúdo da página.

Eles são desenhados no arquivo salvo como conteúdo da página. Não são anotações removíveis.

## Salvar e exportar {#export}

**Salvar** baixa o PDF editado. O menu ao lado tem **Salvar na biblioteca**, **Baixar** e **Imprimir**. Salvar na biblioteca a partir de um arquivo aberto em Arquivos adiciona uma nova versão desse arquivo.

Opções de exportação, aplicadas durante o salvamento:

- **Achatar** anotações e campos de formulário no conteúdo da página.
- **Remover metadados**.
- **Linearizar** para visualização rápida na web.
- **Proteger com senha**: senha de abertura, senha do proprietário e permissões (imprimir, copiar, modificar, anotar, preencher formulários).
- Para PDF/A, use o [Conversor de PDF/A](/pt-BR/tools/pdf/pdfa-convert) no resultado.

As observações do último salvamento (uma substituição de fonte, uma ocorrência ignorada, uma assinatura que não é mais válida) são listadas a partir da contagem de avisos na barra de status.

## PDFs digitalizados: tornar editável {#ocr}

Quando um PDF é uma digitalização, o editor oferece **Tornar editável**. Escolha o idioma do OCR e ele reconhece o texto e recarrega o resultado como o novo documento base. Isso zera o seu histórico de desfazer, e o editor avisa antes de começar. Depois disso, as palavras reconhecidas podem ser editadas como qualquer outro texto. O OCR precisa do mecanismo de OCR no seu servidor, o mesmo que a ferramenta [OCR de PDF](/pt-BR/tools/pdf/ocr-pdf) usa.

## Comparar {#compare}

Escolha **Comparar com outro PDF** na barra superior e depois selecione um segundo PDF do seu dispositivo. Ele permanece no seu navegador e nunca é enviado, e um PDF protegido por senha pede a senha. O documento aberto é comparado como estava ao ser aberto, sem as suas edições não salvas. Os dois documentos rolam e dão zoom juntos, lado a lado, página por página. **Diferenças** sobrepõe uma diferença de pixels em vermelho, e a lista **Alterações** mostra as mudanças de texto por palavra e leva até cada uma. Quando o número de páginas difere, as páginas sem correspondente contam como alteradas.

## Rascunhos e recuperação {#drafts}

Seu trabalho é salvo no IndexedDB do navegador cerca de um segundo e meio depois de cada alteração: o arquivo original, as edições e as imagens que você adicionou. Se a aba fechar, o navegador travar ou a sessão do servidor expirar, a página inicial do PDF Editor oferece restaurar o trabalho, e o editor reinicia a sessão por conta própria a partir do original armazenado.

- Os rascunhos ficam apenas neste navegador, um por arquivo, e a página inicial lista os cinco mais recentes.
- Um documento com mais de 150 MB entre o original e os arquivos adicionados não gera rascunho.
- Certificados e senhas de certificados nunca são gravados em um rascunho.
- Se você fechar sem salvar, o rascunho é excluído.
- As sessões no servidor são excluídas quando você fecha a aba e expiram após [`PDF_EDITOR_SESSION_TTL_HOURS`](/pt-BR/guide/configuration#processing-limits) de inatividade.

Desfazer e refazer cobrem todas as ações, e o histórico sobrevive aos salvamentos.

## Celular {#mobile}

Em um celular, os mesmos recursos ficam atrás de uma barra inferior que abre painéis de ferramentas, páginas, painéis e propriedades. Use pinça para dar zoom e arraste com dois dedos para mover. Um dedo desenha quando uma ferramenta de desenho está ativa e rola nos demais casos. A seleção por toque tem alças maiores, e um toque longo em um objeto abre o menu dele (copiar, duplicar, excluir, comentar, ordem).

## Atalhos de teclado {#shortcuts}

Ctrl é Cmd no Mac. Os atalhos são ignorados enquanto você digita em um campo ou enquanto uma caixa de diálogo está aberta.

| Atalho | Ação |
|---|---|
| Ctrl+Z | Desfazer |
| Ctrl+Shift+Z ou Ctrl+Y | Refazer |
| Ctrl+F | Pesquisar no documento |
| Ctrl+H (Cmd+Option+F no Mac) | Localizar e substituir |
| Page Down, Page Up | Página seguinte, anterior |
| Home, End | Primeira, última página |
| `+` ou `=`, `-` | Aumentar zoom, diminuir zoom |
| `0` | Ajustar à página |
| Ctrl+Alt+1 | Tamanho real |
| Ctrl+Alt+2 | Ajustar à largura |
| Tab, Shift+Tab | Selecionar o próximo, o anterior objeto da página (ferramenta Selecionar) |
| Enter | Editar o objeto selecionado, como uma caixa de texto |
| Teclas de seta | Mover a seleção em 1 ponto (10 com Shift) |
| Delete ou Backspace | Excluir a seleção |
| Ctrl+C, Ctrl+X, Ctrl+V | Copiar, recortar, colar. Colar uma imagem da área de transferência do sistema a adiciona como imagem |
| Ctrl+D | Duplicar a seleção |
| Ctrl+A | Selecionar todos os objetos da página (ferramenta Selecionar) |
| Esc | Limpar a seleção, fechar um menu ou cancelar o que você está desenhando |
| Enter (ao desenhar uma forma ou medição) | Concluir a figura |
| Backspace (ao desenhar) | Remover o último ponto |
| Enter, Delete, Esc (ferramenta Formulário) | Editar, excluir ou desmarcar o campo escolhido |
| Shift ao arrastar | Manter as proporções ou encaixar a rotação em 15 graus |
| Ctrl ao arrastar | Desativar o encaixe |
| Alt ao arrastar (ferramenta Selecionar) | Forçar uma caixa de seleção em vez de selecionar texto |

## Limites e o que não é compatível {#limits}

- **A edição de texto é feita por trecho.** Não há refluxo de parágrafos. Edições longas exigem uma nova caixa de texto.
- **O JavaScript de formulários não é executado.** Campos calculados, validações e ações permanecem no arquivo, mas não são executados. Os valores que você digita são salvos como estão.
- **Formulários XFA não podem ser preenchidos.** O editor mostra os campos AcroForm do documento quando existem e avisa quando só há XFA.
- **A confiança na assinatura não é verificada.** O painel Assinaturas informa apenas integridade e modificação, sem verificação de cadeia de certificados, revogação ou carimbo de data e hora, e sem acesso à rede.
- **Alguns recursos do documento não sobrevivem a um salvamento.** JavaScript em nível de documento, um `/OpenAction`, portfólios de PDF e datas de anexos são descartados. Destinos nomeados são gravados como destinos de página explícitos. Marcadores, rótulos de página, metadados, XMP, conteúdo opcional, preferências do visualizador e arquivos incorporados são preservados.
- **PDFs com tags.** As tags de estrutura podem deixar de corresponder às páginas editadas, e as observações do salvamento informam isso. A correção de acessibilidade está fora do escopo.
- **O texto inserido usa fontes incluídas.** O texto que você adiciona ou redigita só pode usar a fonte incorporada original (para trechos existentes) ou as fontes que o servidor tem: Noto Sans, Serif, Mono e Sans CJK, além de árabe, hebraico, devanágari, bengali e tailandês, e as padrão Helvetica, Times e Courier. Uma fonte que não está instalada é substituída pela mais próxima, com um aviso.
- **Os limites** de páginas, objetos, tamanho dos arquivos adicionados e sessões abertas são definidos pelo seu administrador. As páginas são limitadas a 2.000 por padrão.
- Colaboração em tempo real não é compatível.

## Notas sobre auto-hospedagem {#self-hosting}

- **Fontes.** A imagem inclui o conjunto de fontes Noto que o editor usa, instalado em `/usr/share/fonts`. Se você montar sua própria imagem, instale Noto Sans, Noto Serif, Noto Sans Mono, as famílias CJK e as fontes de escritas acima, ou aponte `PDF_EDITOR_FONT_DIRS` para os diretórios que as contêm. Fontes ausentes são substituídas por fontes padrão com um aviso, e isso não faz um salvamento falhar.
- **Assinatura.** A assinatura por certificado e a validação de assinaturas rodam no ambiente Python do servidor, que já vem na imagem.
- **OCR.** Tornar editável usa o mesmo mecanismo de OCR das ferramentas de OCR.
- **Limites e sessões.** As variáveis `PDF_EDITOR_*` em [Configuração](/pt-BR/guide/configuration#processing-limits) definem os limites de páginas, objetos, arquivos adicionados e documento de edição, quantas sessões um usuário pode manter abertas, quanto tempo dura uma sessão ociosa e onde as fontes são pesquisadas.
- **Permissões.** O editor fica sob as mesmas regras de acesso às ferramentas que as outras ferramentas de PDF, então uma função sem acesso à ferramenta PDF Editor não pode abrir nem salvar.
- **Armazenamento.** As sessões e seus arquivos adicionados ficam no armazenamento de objetos configurado e são removidos pela limpeza periódica quando expiram.
