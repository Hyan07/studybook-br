# StudyBook BR — versão experimental 0.1.0

Caderno digital offline para Obsidian, em português brasileiro. O arquivo de trabalho é **o próprio PDF**, com anotações nativas /Ink e /FreeText (não é necessário exportar para gravar a tinta). Sem conta, servidor, API paga ou dependência de CDN.

> Versão inicial: use uma cópia de seus materiais. Testes em Windows/Linux, Android, caneta S Pen e Google Drive Sync ainda são necessários. Não é uma versão homologada do Obsidian.

## Recursos implementados

- Abrir PDFs do cofre por comando, ícone lateral ou menu de contexto.
- Criar caderno PDF; importar diversos PDFs do cofre ou dispositivo; acrescentar aulas ao fim do caderno.
- Inserir folhas A4 em branco, pautadas, quadriculadas ou pontilhadas.
- Navegar, mover e excluir páginas.
- Caneta com pressão quando fornecida pelo dispositivo, marca-texto, borracha por traço, mover traço do StudyBook, linha, retângulo, texto.
- Modo caneta/mouse com toque reservado à navegação; opção para escrever com dedo.
- Zoom, ajuste à largura e salvamento após 700 ms de inatividade; salva também ao navegar.
- Desfazer/refazer por lote de gravação, com limite de memória de 64 MB por pilha e até 8 snapshots.
- Cópia PDF editável para compartilhar; mantém anotações nativas.
- Folha manuscrita anexada à nota Markdown (PDF vinculado/editável; não desenha por cima do texto Markdown).
- Verificação do conteúdo do PDF antes de gravar; se mudou, salva uma cópia de conflito em vez de substituir a versão observada no Drive.

## Instalação manual

Baixe os três arquivos **main.js**, **manifest.json** e **styles.css** de uma compilação bem-sucedida (GitHub Actions, artefato studybook-br). Extraia-os em:

```text
SeuCofre/.obsidian/plugins/studybook-br/
```

No Obsidian, habilite plugins da comunidade e ative StudyBook BR. Para Android copie a mesma pasta no cofre e reinicie o aplicativo. Não dependa da sincronização automática da pasta .obsidian para instalar o plugin.

## Compilação local

Node.js 22 e npm:

```bash
npm install
npm run check
```

O arquivo main.js será criado na raiz; copie-o junto com manifest.json e styles.css. Nenhum download de worker é necessário durante o uso do plugin: PDF.js é empacotado localmente.

## Uso

1. Faça uma cópia da sua apostila antes de experimentar.
2. Execute StudyBook BR: Abrir PDF para escrever ou clique no ícone de livro.
3. Use Caneta ou Marca-texto. A escrita é salva como anotação PDF, não como imagem nem JSON auxiliar.
4. Use + Aula para anexar vários PDFs do cofre na ordem em que os selecionar. Importar permite selecionar PDFs externos (dependente do seletor do sistema).
5. Use + Folha, mover e excluir para organizar páginas. Cópia PDF grava uma segunda versão editável.
6. Para escrever em uma nota Markdown, execute Adicionar folha manuscrita à nota Markdown. O PDF fica embutido na nota.
7. Aguarde o indicador Salvo no PDF antes de iniciar a sincronização. Feche a sessão de edição antes de editar em outro dispositivo. Recarregue o PDF após o Pull do Drive.

## Segurança e limitações

- O armazenamento é local. O plugin não implementa um serviço de sincronização. O Google Drive Sync deve sincronizar PDFs; não precisa sincronizar JSON de tinta do StudyBook. Não há bloqueio distribuído entre dispositivos: há uma pequena janela de corrida entre a leitura e a gravação. Não edite simultaneamente em dois aparelhos.
- Cópias de conflito têm sufixo -conflito- e data. Compare as duas versões manualmente.
- PDF criptografado/protegido não é editado. Alterar PDFs assinados digitalmente invalida a assinatura. Formulários interativos, links internos, marcadores, tags de acessibilidade, fontes CJK e estruturas avançadas não têm preservação garantida ao copiar páginas; mantenha os originais. O texto da apostila não é rasterizado na gravação.
- O visualizador é de uma página por vez. Não há OCR, pesquisa de texto nem miniaturas nesta versão. A borracha remove traços /Ink inteiros; o movimento é para traços criados no StudyBook. O texto inserido é uma anotação nativa, mas a edição do texto existente dentro do StudyBook não está implementada; pode ser editado em leitores compatíveis. Pressão por segmento é registrada no fluxo de aparência e em uma chave auxiliar dentro do PDF; leitores externos podem simplificar a aparência quando editam.
- Regravação do arquivo completo pode ficar lenta em apostilas muito grandes; agrupe em arquivos por assunto, mantenha backups e aguarde o salvamento. O desfazer depende do tamanho do PDF, não persiste após fechar e é limitado.
- Não há importação automática da tinta JSON do Handwriting. Preserve a pasta de dados antiga.
- Palm rejection depende do sistema e da caneta. Toque com dedo é ignorado para desenho por padrão; quando habilitado, o dedo também desenha.
- Compatibilidade de anotação e aparência varia entre leitores de PDF. O suporte móvel precisa de teste real.

## Testes

`npm run check` verifica a sintaxe, executa testes de round-trip das anotações, união, ordem de páginas, movimento, borracha e texto e compila o plugin. Testes manuais: ver TESTES.md.

## Dependências e licenças

PDF.js (Apache-2.0), pdf-lib (MIT), esbuild (MIT). Consulte os arquivos LICENSE das dependências no npm. Código do StudyBook: MIT.
