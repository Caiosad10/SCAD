# Módulo Gestão de Terceiros (controle de validade) — revisão 3

**Estado:** servidor pronto e semeado no **dev** (`scad-v2`, porta **4188**). Telas na revisão 3,
com a rodada de correção de **26/11/2026** aplicada (ver §8).
**Produção (4177): intocada.**
Definição confirmada pelo usuário em 25/11/2026 (revisão 2) e revisão 3 confirmada em 26/11/2026,
com as decisões tomadas depois do teste dele nas capturas do dev.

---

## 1. O que o módulo é

Ambiente do setor de **Gestão de Terceiros**, **irmão de Coleções**. Cada **processo** de validade contém as **suas empresas**; cada empresa tem um **catálogo de requisitos documentais** e **documentos** com **validade (data), atualização (prazo), retenção** e **descarte** (calculado).

O sistema responde: **o que vence** (e com que urgência), **o que falta entregar**, **o que falta anexar**, **o que foi cobrado** e **o que foi renovado** — com trilha.

Substitui o Excel e o app PySide6 **como ferramenta**; o conteúdo das planilhas não é migrado (não há importação).
Não faz parecer, critério nem verificação por conformidade: isso é o fluxo documental, que este módulo **não toca**.

### O ambiente vem do PERFIL, não de um seletor

| Perfil | `area` | Onde entra |
|---|---|---|
| Sergio | `sgq` | Coleções, no último processo (como sempre) |
| Diogenes | `sgq` | Coleções, no último processo (como sempre) |
| Gestão de Terceiros | `terceiros` | Área de Gestão de Terceiros |

Perfil antigo sem o campo `area` é tratado como `sgq`. Sem senha ainda: trocar de perfil permite ver o outro ambiente — é o que o passo da senha fecha depois.

---

## 2. Modelo de dados

Chave `state.validity` em `data/db.json` (aditiva; o fluxo documental nunca a lê). Schema **2**.

```jsonc
{
  "schemaVersion": 2,
  "requirements": [        // vocabulário do MÓDULO (compartilhado entre processos)
    { "id": "req_x", "label": "CND Municipal", "hint": "", "validityMonths": 1, "retentionMonths": 60, "order": 0, "createdAt": "..." }
  ],
  "processes": [           // processos de validade (irmãos dos processos de coleção)
    { "id": "vpr_x", "kind": "validade", "name": "Controle de Validade — Contratos 2026",
      "description": "...", "createdAt": "...", "updatedAt": "..." }
  ],
  "companies": [           // CADA EMPRESA PERTENCE A UM PROCESSO
    { "id": "emp_x", "processId": "vpr_x", "name": "Construtora Aurora Ltda", "cnpj": "...",
      "contactName": "", "contactEmail": "", "notes": "",
      "requirementIds": ["req_x"],   // o catálogo desta empresa — é daqui que sai "o que falta"
      "createdAt": "...", "updatedAt": "..." }
  ],
  "docs": [                // documentos são filhos do par empresa × requisito
    { "id": "vdc_x", "companyId": "emp_x", "requirementId": "req_x", "name": "CND Municipal 10/2026",
      "responsible": "Marina Prado",
      "file": { "stored": "vdc_x.pdf", "name": "...", "mime": "application/pdf", "size": 454, "addedAt": "...", "by": "...", "byName": "..." },
      "hasValidity": true, "validade": "2026-11-19", "atualizacaoMeses": 1, "retencaoMeses": 60,
      "statusRenovacao": "vigente",   // ou "em_cobranca"
      "cobradoEm": null,
      "charges": [ { "at": "...", "by": "...", "byName": "...", "to": "...", "subject": "..." } ],
      "events":  [ { "at": "...", "by": "...", "byName": "...", "type": "renovacao", "campo": "validade", "de": "...", "para": "...", "note": "..." } ],
      "createdAt": "...", "updatedAt": "..." }
  ]
}
```

### Campos calculados (nunca gravados)

| Campo | Regra |
|---|---|
| `diasRestantes` | dias entre hoje e `validade` (negativo = passou) |
| `faixa` | `vencido` (<0) · `emergencia` (≤30) · `urgencia` (≤60) · `atencao` (≤90) · `regular` · `sem_vencimento` |
| `status` | `em_cobranca` quando `statusRenovacao === 'em_cobranca'`; senão a `faixa` |
| `pendenteAnexo` | sem `file` |
| `descarteEm` / `descarteVencido` | `validade` + `retencaoMeses` / já passou |
| `company.stats` | `docs`, `faixas{}`, `faltando`, `pendentesAnexo`, `criticos`, `pendencias` |
| `process.stats` | `companies`, `docs`, `criticos`, `emCobranca`, `pendencias` |

---

## 3. API — tudo sob `/api/validity/…`

| Método | Rota | Efeito |
|---|---|---|
| GET | `/api/validity/state` | **Sem** `processId`: só a lista de `processes` (com `stats`) + `requirements` — payload leve. **Com** `?processId=`: o processo, as empresas dele, os documentos, `counts` e `criticos`. Com `&companyId=` também devolve `company` e restringe `docs` àquela empresa |
| GET | `/api/validity/docs/:id` | Documento **completo** (`events`, `charges`) + `company` e `requirement` |
| POST | `/api/validity/processes` | `{name, description?}` → 201; 409 se nome repetido |
| PATCH | `/api/validity/processes/:id` | `{name?, description?}` |
| DELETE | `/api/validity/processes/:id` | cascata em empresas, documentos e arquivos |
| POST | `/api/validity/requirements` | `{label, hint?, validityMonths?, retentionMonths?}` → 201; 409 se repetido |
| PATCH / DELETE | `/api/validity/requirements/:id` | DELETE dá 409 se estiver em uso |
| POST | `/api/validity/companies` | `{processId, name, cnpj?, contactName?, contactEmail?, notes?, requirementIds?[]}` → 201. **`processId` é obrigatório** (404 se não existir); nome é único dentro do processo |
| PATCH / DELETE | `/api/validity/companies/:id` | DELETE cascateia documentos e arquivos |
| POST | `/api/validity/companies/:id/copy-requirements` | `{fromCompanyId}` → copia o catálogo (funciona entre processos) |
| POST | `/api/validity/docs` | `{companyId, requirementId?, name, responsible?, validade?, hasValidity?, atualizacaoMeses?, retencaoMeses?}` → 201 |
| PATCH / DELETE | `/api/validity/docs/:id` | **em cobrança, trocar a validade devolve 409** |
| POST | `/api/validity/docs/:id/file` | `{name, data}` (base64) → anexa/substitui |
| POST | `/api/validity/docs/:id/charge` | marca **Em cobrança**, grava a cobrança, devolve `email: {to, subject, body}` |
| POST | `/api/validity/docs/:id/renew` | `{validade, name, data}` → **409 se não vier arquivo** |

### Regras que o servidor faz cumprir

1. **Renovação só com anexo** (`POST /renew` sem `data` → 409).
2. **Não dá para burlar em cobrança** (`PATCH` de `validade` → 409, "use Renovar").
3. **Trilha** em criação, anexo, renovação, cobrança e mudanças de campo.
4. **Descarte** = validade + retenção, calculado.
5. **Arquivos** em `data/files`, servidos pelo `/files/` que já existe.
6. **Isolamento**: cada processo só enxerga as suas empresas e os seus documentos.

---

## 4. Como rodar o dev

```powershell
cd "C:\Users\Citra LTDA\OneDrive\Desktop\DSH\scad-v2"
node server.mjs 4188                 # banco próprio em .\data
node scripts/validity-demo.mjs       # semeia 2 processos / 11 requisitos / 5 empresas / 13 documentos
```

O seed limpa **apenas o módulo** e re-semeia; o fluxo documental do dev não é tocado. Ele mesmo confere: isolamento entre processos, renovação sem anexo (409), burla de validade em cobrança (409), trilha e cópia de catálogo.

| Endereço | O que é |
|---|---|
| http://127.0.0.1:4188 | **dev** — este módulo, dados fictícios |
| http://127.0.0.1:4177 | **produção** — Sergio e Diogenes. Não tocar |

**Estado semeado:** processo A ("Contratos 2026") com 3 empresas e 9 documentos; processo B ("Obra TIM 114") com 2 empresas e 4 documentos.

---

## 5. Telas (revisão 3 + rodada de 26/11) — implementadas

- **Entrada pelo perfil**: `profile.area` decide o ambiente. `terceiros` abre `#/terceiros`; `sgq`
  abre Coleções no último processo, como sempre. Sem perfil lembrado o app abre a **tela de escolha**
  (`#/perfil`, nome + ambiente de cada perfil) — não mais a gaveta silenciosa do chip.
- `#/terceiros` — **lista de processos** + criar processo. Sem cápsula (como Coleções).
- `#/terceiros/<processId>` → redireciona para `/painel` (endereço sempre canônico). Dentro do
  processo aparece a **cápsula de 4 itens**, cada um com rota própria:
  - `/painel` — contadores das 7 faixas, seletor de pendências, **lista de empresas que abre no
    lugar** (resumo + etiquetas de requisito) e "Vencendo agora". **A matriz empresa × requisito
    saiu** — ver §8;
  - `/empresas` — filtros e busca com os **cartões de empresa** (`.validity-empresas`);
  - `/empresas/<companyId>` — a ficha da empresa em **duas colunas** (padrão da bancada
    documental): à esquerda o **catálogo é o seletor** de requisitos (entregue/faltando em cada
    linha, e no fim os grupos "Fora do catálogo" e "Sem requisito"); à direita o **documento do
    requisito escolhido**, com as ações e a **prévia atrás de um clique** dentro do cartão. O
    cabeçalho da empresa (nome, CNPJ, contato, notas, contagens) fica acima das colunas;
  - `/vencimentos` — **lista agrupada por empresa**, no padrão da tela de Apontamentos: um cartão
    por empresa com as linhas de documento dentro (prazo e selo da faixa) e as ações **prévia,
    cobrar e renovar na própria linha**. Os filtros (7 faixas, empresa, requisito e busca) seguem
    no endereço, copiável — **a bancada de duas colunas foi aposentada** (a ficha absorveu o
    detalhe do documento);
  - `/ajustes` — **duas colunas de cartões empilhados** (`.settings`/`.settings__col`, a mesma
    estruturação do Ajustes da verificação documental): coluna larga com Dados do processo e o
    vocabulário de requisitos; coluna estreita com Faixas de alerta, Exportar CSV e Excluir
    processo. A aba `/requisitos` deixou de existir: o vocabulário mora aqui.
- Não existem "Documentos", "Analisar" nem "Apontamentos": documento aqui é filho de empresa.
- O **cabeçalho de contexto** do processo usa o mesmo desenho do processo de Coleções (voltar,
  sobrancelha "Gestão de Terceiros", nome do processo e a linha de números), alimentado pelo payload
  do módulo — por isso nenhuma aba repete título grande de página.
- **Densidade**: uma tela, um assunto; contadores são células de um cartão só (não sete cartões);
  2–3 cartões por linha com 16px de respiro; atualização/retenção/descarte atrás de um clique
  (`<details>` no cartão do documento); alvos de toque ≥ 34px.
- **Regra de ambiente** (em `public/js/routes.js`, testada sem navegador): o perfil de terceiros
  nunca alcança Coleções (volta para `#/terceiros`) e o documental nunca alcança o módulo (volta
  para `#/`). `#/perfil` é de todos: é a porta de entrada.

### Onde mora cada coisa (frontend)

| Arquivo | Papel |
|---|---|
| `public/js/routes.js` | rotas, ambientes, cápsula do processo e a guarda de ambiente (funções puras) |
| `public/js/validity.js` | estado do módulo, carga por escopo, cabeçalho e as ações (gavetas) |
| `public/js/views/validity.js` | telas do módulo (renderização pura) |
| `public/js/views/profiles.js` | tela de escolha do perfil |
| `public/js/api.js` | rotas `/api/validity/…` que o frontend consome |
| `scripts/validity-check.mjs` | verificação sem navegador: contrato, grafo de imports, telas, densidade, gavetas |
| `scripts/validity-boot.mjs` | verificação sem navegador: boot do `app.js` e rotas por ambiente |

---

## 6. O que mudou no `server.mjs` (auditoria)

Aditivo, em blocos: `emptyState`/`normalizeState` (chave `validity`), perfis com `area`, funções do módulo (faixas, datas, descarte, trilha, estado) e rotas `/api/validity/…`, mais `fileOwner` reconhecendo os arquivos do módulo. **Não existe `process.flow = 'validity'`**: o frontend trata fluxo como booleano e `/api/items` recusa outro valor — o módulo é área própria.

**Nota (revisão 2, sem tocar no servidor):** as respostas de `POST /docs/:id/file`, `/renew` e
`DELETE /docs/:id` devolvem `state: validityState(<companyId>)` — com o id da empresa na posição de
`processId`, o payload que volta é a lista de processos, não o processo. O frontend detecta isso
(`syncAfterMutation` compara o escopo devolvido com o escopo da tela) e refaz a leitura. Fica
registrado como correção de uma linha para quando o `server.mjs` for mexido por outro motivo.

## 7. Pendente

- **Validação visual do usuário** em `http://127.0.0.1:4188` (bancada de Vencimentos, cartões de
  Empresas, lista expansível do Painel, Ajustes em duas colunas, prévia) — é a única aprovação que falta.
- Regressão `qa.mjs`/`routes.mjs` no dev exigem navegador com CDP. O `scripts/validity-boot.mjs`
  cobre o boot e as rotas sem navegador, e a rodada de 26/11 foi conferida com Chrome headless por
  CDP (medidas de geometria; capturas em anexo na conversa).
- Criação real (POST) de processo, empresa e requisito **pela UI** não foi executada: só a gaveta e o
  contrato da API foram conferidos.
- Promoção para produção: **somente com o OK explícito do usuário** sobre as telas.
- Fora de escopo: importar planilha, envio automático de e-mail, senha/isolamento por setor, ponte com Coleções, exportar para planilha.

---

## 8. Rodada de correção de 26/11/2026

Quatro defeitos relatados pelo usuário depois de testar as capturas do dev. **Três deles tinham a
mesma causa: marcação escrita e folha de estilo nunca atualizada.**

| # | Sintoma | Causa | Correção |
|---|---|---|---|
| 1 | "Prévia abre vazia" pelo ícone de óculos | O gerador de PDF do seed (`pdfFalso`) escrevia o PDF **sem tabela `xref` e sem `startxref`** — nenhum visualizador desenha isso. **Era o dado de teste, não o código da prévia.** | `pdfFalso` agora monta o PDF com offsets reais, `xref` e `startxref`; o seed foi rodado de novo |
| 2 | "Ver arquivo" na ficha abria no navegador | O link `<a target="_blank" href="/files/…">` nunca foi trocado pela prévia interna | virou botão `data-action="validity-preview"` (a mesma gaveta do ícone de óculos) |
| 3 | Vencimentos "feia, grande, espaçada": data colada no texto (`05/11/2026venceu há 21 dias`), nome cortado, três ações empilhadas | As classes `venc__*` e `.docrow--venc` existiam no HTML desde a fatia A e **não tinham nenhuma regra de CSS** | a linha virou **bancada de duas colunas**: colunas fixas, ações movidas para o painel da direita |
| 4 | Matriz do Painel com rolagem lateral | `.segmented--wrap` (o controle de 8 faixas) também estava **sem CSS**: não quebrava linha e impunha 746px de largura mínima, estourando a coluna e invadindo o painel vizinho | `.segmented--wrap` ganhou `flex-wrap`; a matriz foi substituída pela **lista expansível** com etiquetas de requisito |

Também nesta rodada: a nota técnica do endereço ("O recorte fica no endereço…") saiu da tela, e o
nome do documento na lista de Vencimentos passou a **quebrar linha** em vez de sair cortado.

**Achado que vale para as próximas fatias:** dois blocos de CSS nasceram no HTML e nunca chegaram na
folha — vale grepar as classes novas em `app.css` antes de fechar uma fatia. O `validity-check.mjs`
não pega isso (ele lê o HTML, não o CSS); a conferência de layout foi feita medindo a página
(`scrollWidth` × `clientWidth` e largura mínima de cada caixa) com Chrome headless por CDP.

**Nota de sessão:** a sessão anterior travou por falha da rota do modelo, não do SCAD — ver a
conversa. Nada aqui depende disso: o código ficou verificado por `validity-check.mjs` (165/165) e
`validity-boot.mjs` (29/29, nos perfis `terceiros` e `usr_sergio`).

---

## 9. Rodada 2 de 26/11/2026 — alinhar às estruturas que já existem

O usuário reprovou o desenho de três telas de uma vez, e todas pelo **mesmo motivo**: eu inventei
estrutura onde o SCAD já tinha uma. A correção foi **ler a Verificação documental e reusar**.

| Tela | O que era (invenção minha) | O que passou a ser (o que já existe) |
|---|---|---|
| Ficha da empresa | catálogo e documentos empilhados em cartões | `div.workspace` (292px + 1fr): a **fila da bancada** vira o **seletor de requisitos**; à direita, o documento do requisito escolhido |
| Vencimentos | bancada de duas colunas própria | **tela de Apontamentos**: cabeçalho + toolbar + resultados agrupados em cartões |
| Ajustes | menu de seções à esquerda (inventado) | **`.settings`/`.settings__col`**: duas colunas de cartões empilhados, como o Ajustes documental |

Mais dois ajustes finos no Painel: a lista deixou de esticar os 1132px do cartão (agora 880px de
largura máxima) e as etiquetas de requisito ganharam respiro (13px acima, 17px abaixo) — antes
ficavam grudadas na linha.

Detalhes de implementação que valem registro:

- **A prévia entrou no cartão do documento**, atrás de um `<details>` ("Ver a prévia do arquivo").
  Fechado ele não custa layout; aberto desenha o PDF/imagem embutido. O botão "Ver arquivo"
  continua abrindo a gaveta ampliada (com "Abrir em nova aba" e "Baixar"). Para `.docx` e `.doc`,
  que precisam de JavaScript depois do HTML entrar na tela, a gaveta é o único caminho — está
  escrito no próprio cartão.
- **Documento sem requisito não fica órfão:** o seletor da ficha ganha o item "Sem requisito" no
  fim, e o mesmo vale para "Fora do catálogo" (documento cujo requisito saiu do vocabulário). Sem
  eles, o documento existiria no banco e não apareceria em lugar nenhum.
- **Trocar de requisito redesenha só a coluna da direita** (`#validity-ficha-doc`), como a bancada
  faz com o documento atual: o cabeçalho, o seletor e qualquer gaveta aberta ficam onde estão.
- **"Novo documento" sabe o requisito:** o botão no cartão abre a gaveta já com o requisito do
  contexto escolhido no formulário.
- **Removido:** `painelDoVencimento`, `matrizVencimentos`, `MATRIZ_ESTADOS`, `catalogoRow`, a ação
  `validity-ajuste`, o estado `view.vencDoc` e todo o CSS `.venc-bancada*`, `.venc-doc*` e
  `.ajustes*`. Nada de código morto das duas telas que mudaram de desenho.

**Verificação:** `validity-check.mjs` **174/174** (9 asserções novas para as telas que mudaram) e
`validity-boot.mjs` **30/30**. No navegador (Chrome headless por CDP), medida em cinco telas:
zero transbordo horizontal; Painel com lista de 880px e o `<details>` crescendo 138px ao abrir;
Vencimentos com 3 grupos e 10 linhas; Ajustes com as duas colunas em 627/489px; ficha em
292/824px com a troca de requisito mexendo só na coluna da direita.

---

## 10. Rodada 3 de 26/11/2026 — o que o teste do usuário apontou

| # | Sintoma relatado | Causa | Correção |
|---|---|---|---|
| 1 | Painel: "os status perto demais da empresa, deixando um vácuo do lado direito" | A lista tinha **teto de 880px** dentro de um cartão de 1132px: o resto do cartão ficava vazio e os selos encostavam no nome | a lista volta a ocupar o cartão e o **resumo vira coluna própria** (`display: contents` no desktop): `empresa · resumo · selos · seta`. Em tela estreita volta ao empilhado |
| 2 | "Vencendo agora": clicar num item não abria aquele requisito | A linha levava para a ficha **sem dizer qual requisito**, então a coluna da direita abria no primeiro item do catálogo | cada linha carrega a **chave do requisito** (o requisito, `__fora__` ou `__sem__`) e a ação `validity-open-req` a escolhe antes de navegar |
| 3 | Vencimentos: filtros "quebrados", dropdown cru, busca com largura total | A barra morava dentro de um cartão **sem padding** e os `<select>` nunca receberam estilo | padding de 13/20/16px, select de 34px com a borda da casa e busca contida em 300px |
| 4 | Ficha: "o preview devia já ficar amostra"; "Ver prévia" + "Ver arquivo" era redundante | A prévia estava atrás de um `<details>` e o botão dizia "Ver arquivo" | a prévia **vem à mostra** (PDF/imagem embutidos; `.docx`/`.doc` montados por `montarPreviasDaFicha`, um gancho de pós-render no `renderAll`) e o botão passou a ser **"Ampliar"** |
| 5 | Modal de novo documento: checkbox ocupando a linha toda; faltava vincular o arquivo | O `label.check-option` é flex dentro de um `.field` de coluna, então esticava; o diálogo não tinha campo de arquivo | checkbox `inline-flex` + `align-self: flex-start`; o diálogo ganhou o **dropzone** (`campoArquivo`) e vincula o arquivo ao documento assim que ele nasce |
| 6 | Ajustes: textos de Vocabulário/Faixas/Exportar "visivelmente quebrados" | `.validity-hint` era `display: flex` — **cada `<b>` do meio da frase virava uma coluna** | `.validity-hint` e `.validity-panel__foot` viraram bloco com ícone inline, e os textos foram reescritos em linguagem de quem usa (saiu "409", "data/files", "/files/") |

**Verificação:** `validity-check.mjs` **182/182** e `validity-boot.mjs` **30/30** (8 asserções
novas, incluindo as de CSS — os defeitos 1, 5 e 6 só apareciam na folha de estilo). No navegador:
lista do Painel em **1130px dentro de um cartão de 1132px** (sem vácuo), resumo em coluna própria;
barra de Vencimentos com padding e select de 34px; as quatro dicas do Ajustes em `display: block`;
ficha com a prévia carregada **sem clique** (`iframe` presente e desenhado) e o diálogo com checkbox
de 269px num sheet de 556px, com campo de arquivo. O clique do "Vencendo agora" foi conferido ponta
a ponta: clicar em `req_7c5aa4eaf5` ("CND Municipal") abriu a ficha da empresa com **esse** requisito
selecionado.

**Padrão que vale para quem for mexer:** a mesma classe de defeito apareceu três vezes nesta sessão —
marcação/estilo escrito e o CSS faltando, ou um container flex que transforma marcação inline em
coluna. O `validity-check.mjs` agora lê a folha de estilo e cobra essas regras; ao criar classe nova,
acrescente a asserção junto.

---

## 11. Rodada 4 de 26/11/2026 — refinamento depois do teste do usuário

| # | Sintoma relatado | Causa | Correção |
|---|---|---|---|
| 1 | Painel: "aquela informação adicional fica ruim na linha — *6 de 12 entregues · 6 faltando*" | O resumo (e o "N sem arquivo") era a **coluna do meio da linha fechada** — texto que só faz sentido ao lado dos requisitos que ele conta | os dois desceram para a **parte que expande**, acima das etiquetas (`.validity-reqline__resumo`, alinhado às etiquetas). A linha fechada ficou com 4 colunas: índice · empresa · selos · seta |
| 2 | Ficha: o "+ Novo documento" do cabeçalho do requisito não fazia sentido (redundante no vazio, inútil com documento) | Ele disparava **a mesma ação, com o mesmo `data-req`**, do botão do estado vazio (`validity-new-doc`): dois caminhos para a mesma coisa | o botão saiu do cabeçalho do requisito. Ficou **um ponto de criação, contextual**: requisito vazio → "Cadastrar documento" (estado vazio); requisito com documento → **"Cadastrar outro documento"** no pé do cartão (`.validity-docs__foot`), que preserva o segundo documento no mesmo requisito e o documento sem requisito. O cabeçalho da empresa segue com Editar empresa / Excluir |
| 3 | Ajustes: botão do Exportar "grudado" e fora do padrão da tela | O pé do Exportar era o único dos três **sem o invólucro `.validity-form`** — sem `padding` e sem o `gap` de 14px, o botão encostava no texto; e era o único secundário | o bloco entrou no mesmo invólucro e o botão virou `btn btn--primary`, igual a "Salvar alterações" e "Salvar faixas" |
| 4 | **Defeito:** criar documento com o arquivo já escolhido não vinculava o arquivo — nascia pendente | O cliente lia o id do documento novo em `resposta.dados.document.id`, e a criação devolve `{ rev, state, document }` **no topo**. O caminho não existia: caía no aviso "não achei o documento para vincular o arquivo" e o arquivo escolhido era descartado. Anexar depois funcionava porque aí o id vem da tela | `resposta?.document?.id` |

**Duas regras que faltavam na folha** (mesma família do §10): `.validity-hint--inline` era classe usada
**sem regra nenhuma**, e o `.validity-hint` dentro do `.validity-form` somava o padding do invólucro ao
próprio (40px de recuo contra os 20px dos campos). As duas viraram `padding: 0`, com asserção.

**Verificação:** `validity-check.mjs` **194/194** (12 asserções novas para a rodada, incluindo as de CSS
e uma de contrato entre cliente e servidor) e `validity-boot.mjs` **30/30**. Medido no navegador
(Chrome headless por CDP, 1440px):

- Painel: linha fechada sem nenhuma das duas frases; grade em 4 colunas; com a linha aberta, o resumo
  `6 de 12 entregues · 6 faltando · 1 sem arquivo` desenhado a **53px** da borda (as etiquetas, a 52px);
  lista de 1130px dentro de um cartão de 1132px; zero transbordo horizontal.
- Ficha: **0** botões de criar documento no cabeçalho do requisito (só "Tirar do catálogo"), **1** ponto
  de criação na coluna — "Cadastrar outro documento" no pé com documento, "Cadastrar documento" no
  estado vazio; `.page__actions` com exatamente `Editar empresa`, `Excluir`.
- Ajustes: 14px entre a dica e o botão, `btn btn--primary` como o "Salvar faixas", mesmo
  `.validity-form__foot`, mesmo alinhamento à direita.
- **Defeito 4, ponta a ponta:** gaveta de criação com `PROVA-R4.txt (64 B)` escolhido no dropzone →
  aviso **"Documento cadastrado com o arquivo."** → cartão do documento com `ARQUIVO PROVA-R4.txt`,
  ação "Substituir arquivo" (não "Anexar") e nenhum aviso → no servidor, `temArquivo: true`,
  `pendenteAnexo: false`, 64 bytes. Documento de teste apagado depois (a contagem do processo voltou
  ao que era).

**Lição do verificador:** ele roda contra o **servidor de desenvolvimento** e exigia números fixos
("processo A com 10 documentos"). O próprio teste do usuário criou dois documentos (`ART TESTE`, sem
arquivo; `TESTE`, com `UNIDADE 1.pdf` anexado depois) e derrubou cinco asserções **sem nenhum defeito
no código**. Agora as contagens são conferidas contra o próprio payload, com piso de semeadura.

---

## 12. Rodada 5 de 26/11/2026 — pré-deploy: cor do filtro, "Complemento (opcional)" e transições

| # | Sintoma relatado | Causa | Correção |
|---|---|---|---|
| 1 | Filtro de pendências: "Pendências" nascia com a cor do escolhido e nunca voltava ao branco | A célula **total** tinha fundo próprio (`.validity-pend__item--total`) com **a mesma cor** do estado selecionado (`.validity-pend__item[aria-pressed="true"]`) — duas regras disputando o mesmo fundo | fundo pintado passou a ser **só** o do escolhido; a classe saiu do CSS *e* do HTML (inclusive de um comentário que ficou mentindo) e a célula ganhou `transition: background`, para a troca não piscar |
| 2 | "Nome do documento" era redundante com o requisito ("escolho CNPJ e ainda digito CNPJ") | O requisito **é** o documento, mas o título era digitado do zero — e é ele que identifica o documento no cartão, no CSV e no **e-mail de cobrança** | com requisito, o campo virou **"Complemento (opcional)"** e o título é `Requisito — complemento`; **sem** requisito ele volta a ser "Nome do documento" e obrigatório. O diálogo foi reordenado (requisito primeiro) e a dica mostra o título que será gravado (`Vai ficar: CND Municipal — competência 11/2026`). `complementoDeDocumento` deriva o complemento dos títulos que já existem, sem reescrever dado nenhum |
| 3 | "A lista muda instantaneamente; sinto falta de algo fluido" (6 transições pedidas) | A fluidez só existia na **troca de rota** (`handleRouteChange`); filtro, mutação e troca de requisito passavam por `renderAll({preserveScroll:true})`, que era troca seca | uma receita só (`animarTroca`, 160ms) + o marcador `data-anima-lista` nos hosts de lista, consumido pelo `renderAll`; `semAnimacao` na repintura dos dados; abrir/fechar a linha do Painel com **altura real** (`montarLinhasExpansivas`); cascata de entrada nas telas de Terceiros |

**O que continua instantâneo de propósito:** busca digitada (animar a cada tecla vira tremor), contadores/badges, e a repintura quando os dados chegam do servidor (senão a tela inteira entraria em cascata *e* a lista animaria em seguida).

**Defeito que a verificação pegou e teria ido para produção:** `TELAS_COM_CASCATA` (a lista de telas com cascata) estava declarada **depois** de `boot();` — e o `boot()` pinta a tela antes de o corpo do módulo terminar, então a primeira pintura quebrava com `ReferenceError: Cannot access 'TELAS_COM_CASCATA' before initialization`. A constante foi para o topo e o verificador passou a **cobrar a ordem** (índice da declaração < índice da chamada).

**Sobre o item 6 (trocar de documento em Analisar):** já era animado. A fila usa `href="#/analisar/<id>"` e o `id` está na chave da rota, então a troca passa pelo fade de tela — medido: `main` com 130ms + 210ms. Não foi somada uma segunda animação por cima.

**Verificação:** `validity-check.mjs` **205/205** (13 asserções novas, incluindo a de CSS que separa "fundo do escolhido" de "fundo da célula total") e `validity-boot.mjs` **30/30**. Medido no navegador (Chrome headless por CDP, com `Element.prototype.animate` instrumentado — cada animação registrada sem corrida de tempo):

- Filtro de pendências: os três fundos iguais (`rgb(251,249,242)`) com só o escolhido em `rgb(244,241,231)`, e a célula "Pendências" **volta ao branco** ao escolher outro; clique anima a lista (`validity-criticos`, 160ms).
- Linha do Painel: abrir anima a altura (190ms, 139px → 169px) e fechar anima até zero (170ms) antes de tirar o `open`.
- Ficha: trocar de requisito anima só a coluna da direita (`validity-ficha-doc`, 160ms). Lista se refazendo depois de salvar: mesma animação.
- Cascata: 4 cartões na carga fria do Painel de Terceiros e 2 blocos na navegação dentro do app; no Painel **documental** seguem os 4 blocos de sempre (`card hero`, `metrics`, `card`, `dash-lower`).
- Digitação (busca de Empresas e de Documentos): **zero** animações e o foco permanece no campo.
- Movimento reduzido: **zero** animações e a interação continua funcionando (filtro troca, linha abre).
- Diálogo: com requisito → rótulo "Complemento", dica `Vai ficar: CND Municipal`; sem requisito → "Nome do documento"; com texto → `Vai ficar: CND Municipal — competência 11/2026`; gravou `name = "CND Municipal — competência 11/2026"` no requisito certo (documento de teste apagado depois).
- Regressão do fluxo documental (servidor descartável em :4199, semeado pela API): as cinco telas (Painel, Documentos, Apontamentos, Analisar, Ajustes) renderizam com **zero exceções de console**, sem "undefined"/"NaN" e sem ficar em "Carregando".

**Dívida de ferramenta registrada:** `scripts/make-demo.mjs` está desatualizado (usa `POST /api/process`, hoje `/api/processes`) e devolve 404 — por isso `qa.mjs` e `layoutcheck.mjs` não conseguem semear o servidor de teste ("Sem processo no servidor de QA"). Não é do módulo, mas atrapalha a verificação do fluxo documental; o conserto é trocar a rota no script.

---

## 13. Rodada 6 de 27/11/2026 — correção do laudo crítico

Uma sessão independente analisou o módulo **cego** (sem ler código nem decisões) e produziu
`_critica-terceiros/LAUDO.md`: 1 bloqueador, 3 graves e 19 incômodos. Eu conferi cada achado contra o
código e contra o payload, concordei com o essencial — e o bloqueador era **defeito meu**. A análise
completa, item a item, com prova e com os três falso positivo que eu reproduzi, está em
`_critica-terceiros/RESPOSTA.md` (escrita para a sessão do laudo reanalisar).

| # | Achado do laudo | Causa | Correção |
|---|---|---|---|
| B1 | Documento vencido contado como "Em cobrança" e "Vencido" em 0 | `decorarValidityDoc` gravava `status = 'em_cobranca'` trocando a faixa, as contagens particionavam por `status` e o frontend lia `status` no lugar da faixa | `status` **saiu do payload**; entrou `emCobranca` (booleano). A faixa (dias) é o único eixo; cobrança é atributo × selo. Faixa de contadores com 6 células; **toggle "Em cobrança (N)"** em Vencimentos que se combina com a faixa (`?cobranca=1`); CSV diz "Vencido · em cobrança" |
| G4 | "5 críticos" no card × 8 itens na lista | Três definições de "crítico": `faixa` (processo), soma de `faixas` particionada por `status` (empresa) e `status` (array) | Uma regra: vencido + emergência + urgência, escrita no `title` da célula e no pé da tela do módulo. O card e a lista concordam (5 = 5) |
| G3 | Cadência do vocabulário não chega ao documento | O formulário mandava `null` e o servidor só caía no padrão do requisito com `undefined` (a retenção tinha o mesmo defeito; `atualizacaoDias`, que o form não envia, sempre funcionou) | Formulário pré-preenche atualização e retenção do requisito e re-sugere ao trocar o requisito; servidor trata vazio/nulo como "não informado" |
| G1 | "18 pendências" e "25 pendências" na mesma tela | Duas contas com a mesma palavra | O card mantém "pendências" (18); a seção diz "25 itens" |
| G2 | Lista "Vencendo agora" com itens REGULAR/SEM VENCIMENTO | A união é decisão do usuário; o errado era o título | Seção renomeada para **"Pedindo ação"** |
| I4 | Campos de 14px no iPad (zoom do iOS) | A base era 16px; um `@media (min-width: 760px)` baixava para 14px — e 760px é o iPad de pé | Regra removida: 16px em qualquer largura |
| I12 | Jargão "409" no texto do usuário | Sobrou da limpeza da rodada 3 | Os dois textos (excluir requisito e renovar) reescritos |

**Recusados com prova** (detalhe e medição em `RESPOSTA.md` §2): **I6** (o modal usa `showModal()` e tem
`::backdrop`; o Esc fecha e o `onKeydown` sai cedo quando há diálogo aberto), **I11** (o CSV **tem** BOM:
`ef bb bf` nos bytes — o `blob.text()` remove o BOM por especificação, e é por isso que a leitura de texto
do laudo mostrou aspas na primeira posição) e **I13** (a frase e o botão "Abrir em nova aba" estão na
mesma gaveta de prévia).

**Verificação:** `validity-check.mjs` **205/205** e `validity-boot.mjs` **30/30**, com as asserções
atualizadas para o contrato novo (nada de contornar: as asserções negativas que ficariam vacuamente
verdadeiras com o nome antigo foram reapontadas). Medido no navegador com documento de prova (criado e
apagado): `counts.vencido` 1→2 ao cobrar, faixa `vencido` mantida, `emCobranca` à parte, selos
"VENCIDO" + "EM COBRANÇA" na linha, chip de cobrança combinando com a faixa, CSV
`"Vencido · em cobrança";"-7"`, card 5 = lista 5, campo a 16px, documento nascendo com a periodicidade do
requisito, zero exceção de console.

**Nota operacional:** o servidor de dev (Node) carrega o módulo no boot — depois de mexer em `server.mjs`
é preciso **reiniciar** `node server.mjs 4188`, senão o payload antigo continua sendo servido e o
verificador acusa falhas do código novo medindo o servidor velho. (Aconteceu de novo em 28/11: as
asserções de telefone/canal falharam medindo o servidor velho, e passaram no primeiro restart.)

## 14. Rodadas 7 a 9 de 27–28/11/2026 — correção assumida, trilha legível e v2.4.0

Depois de uma **análise crítica independente** (`_critica-terceiros/LAUDO.md`, 45 capturas), uma sessão
diferente assumiu a correção. Rodada 6 fechou o bloqueador; as rodadas 7 a 9 fecharam o resto e
prepararam o deploy.

**Rodada 7 — o filtro do Painel descreve a lista.** O bloco de baixo virou partição da união em quatro
células (Em aberto / Vencendo / Falta entregar / Falta anexar) e cada célula abre exatamente o número que
mostra, com a soma escrita na nota. A regra de exclusividade: **falta anexar ganha de vencendo** na
contagem (documento vencido *sem arquivo* é "falta anexar"), e a linha continua com o selo da faixa.
O filtro de cobrança **não** é uma quinta célula: é a **7ª célula da régua de contadores** — a grade é
`repeat(7, …)` e as seis faixas deixavam a sétima coluna vazia. Ela é atributo (`emCobranca`), não faixa,
e abre `#/terceiros/<pid>/vencimentos?cobranca=1`.

**Rodada 8 — trilha sem jargão e versão.** `server.mjs` → `VERSION = '2.4.0'` (era 2.3.1, igual à
produção). A trilha passou a traduzir o campo e os valores que o servidor grava crus
(`campo: 'status'`, `de: 'vigente'`, `para: 'em_cobranca'` → "situação: Vigente → Em cobrança"), com
**datas em dd/mm/aaaa** e o valor cru preservado no `title` — a prova não se perde.

**Rodada 9 — telefone/WhatsApp e o canal da cobrança.** Campo aditivo `contactPhone` na empresa
(`optionalText` 40; serializer, criar e editar), mostrado clicável (`tel:`) na ficha ao lado do e-mail.
A cobrança ganhou **dois caminhos**: `GET /api/validity/docs/:id/charge-preview` devolve
`{ to, phone, subject, body }` **sem registrar nada**, e o `POST .../charge` aceita
`X-SCAD-Charge-Channel: whatsapp | email` (sem o cabeçalho é e-mail — o caminho de sempre). O registro
guarda `channel` e `to` (telefone quando WhatsApp) e o evento da trilha sai como
"Cobrança **por WhatsApp** para …". No cliente, o link é montado por `linkWhatsApp` (só dígitos; 10–11
ganham `55`; 12–13 com `55` vão como estão; o resto **não abre** e avisa) e fica visível no
`data-wa` do botão. A primeira célula do seletor virou **"Em aberto"** (era "Tudo que pede ação", nome de
dev) — as três irmãs seguem nomeando naturezas.

**Decidido para o v2.5.0 (não implementado):** *Modelos de catálogo* — lista nomeada de requisitos,
**global do módulo**, aplicada na empresa como **cópia que soma** (editar o modelo não mexe em empresa
nenhuma; nada é apagado do que foi marcado à mão). **Não** se chama "perfil": no SCAD "perfil" é o perfil
de usuário/setor (`#/perfil`, `state.profiles`, `X-SCAD-Actor`) e o nome colidiria na tela e no código.

**Verificação desta rodada:** `validity-check.mjs` **227/227** (asserções novas: célula "Em aberto",
telefone ida-e-volta pela API, `data-wa` com DDI + assunto, `channel` no registro e na trilha, canal
presente em toda cobrança e o campo aditivo provado no serializador) — rodado **duas vezes seguidas** para
provar que é idempotente, porque o verificador grava uma cobrança de prova a cada execução (a primeira
versão da asserção de compatibilidade dependia do histórico e quebrava na segunda rodada). Também
`validity-boot.mjs` **30/30**. No navegador: célula "Em aberto"
= 20 com a nota intacta; ficha `… · documentos@aurora.example.com · (67) 99123-4567 · 6 documentos…`;
gaveta "Cobrar documento" com E-MAIL, WHATSAPP, assunto e mensagem; trilha com "por WhatsApp ·
(67) 99123-4567". A empresa de demonstração **Aurora** ficou com um telefone de exemplo
(`(67) 99123-4567`) para o caminho do WhatsApp poder ser testado — é descartável.

