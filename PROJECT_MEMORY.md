# SCAD — Project Memory

**Última atualização:** 2026-11-18
**Estado:** **v2.4.0 em produção** (`scad/`, porta 4177, desde 28/11/2026 — ver seção 27) — entra o módulo **Gestão de Terceiros** (processos de validade, empresas, catálogo de requisitos, documentos com validade/atualização/retenção/descarte, vencimentos, cobrança por e-mail **e WhatsApp**) e seguem bancada sem botões de importação, "O que mudou" sempre fechado com relato de quem corrigiu, prévia do arquivo com o painel de critérios ao lado, **fluxograma do Visio desenhado** (conversão EMF→PNG no servidor, sob demanda) e textos de produção sem didática de teste. Desenvolvimento no worktree `scad-v2` (branch `fase-a`), QA isolado na porta 4188.
**Repositório/app:** `C:\Users\Citra LTDA\OneDrive\Desktop\DSH\scad` (produção) · branch em `scad-v2` (worktree)

Este documento é a fonte de verdade das decisões de produto, regras de negócio e próximos passos. Atualizar sempre que uma decisão for tomada.

---

## 1. Pessoas e papéis

| Pessoa | Papel | Observações |
|---|---|---|
| **Sergio** | Analista / operador | Autor das verificações; também pode criar documentos e critérios. |
| **Diogenes** | Revisor / autoridade | Revisa as verificações do Sergio, aprova, sinaliza e aprova dispensas. Verificações feitas por ele já nascem aprovadas. |

- Ambos alternam entre notebook e iPad; a identidade é **por nome de usuário**, sem senha (decisão consciente).
- O perfil escolhido deve ser o mesmo nos dois dispositivos da pessoa.
- Toda atividade nova deve registrar **quem fez**; atividades antigas permanecem no histórico sem autor (legado).
- A implementação de perfis, revisão e atribuição de atividade está na **Fase B**, já implementada na branch `fase-a` (deploy pendente): revisão por documento, sinalização por critério, presença por documento e autoria em toda atividade nova.

---

## 2. Operação atual

- **URL local:** `http://127.0.0.1:4177`
- **iPad:** `http://192.168.56.211:4177` (IP pode mudar; conferir em Ajustes → Acesso no iPad)
- **Iniciar:** `iniciar-scad.bat` ou `node server.mjs` (sem dependências).
- **Dados:** `data/db.json` + `data/files/` (arquivos até ~32 MB).
- **Backups manuais:** `backups/AAAA-MM-DD_HH-mm-ss/` (db + files).
- **Snapshot de referência desta memória:** processo `ISO 9001:2015 - DC`, **41 documentos, 6 critérios, 246 verificações** (41 × 6), rev 229 no fechamento deste registro. A produção evolui com o uso; conferir o estado atual em Ajustes ou `GET /api/state`.
- Critérios atuais: Descrição Geral · Reporte · Responsabilidades · Qualificação · Experiência · Treinamento.
- **Nada de dados é apagado em mudanças de interface.** Alterações de schema exigem backup + cópia de teste + migração versionada.

---

## 3. Conceitos e terminologia

```text
Coleção (ISO 9001:2015)
└── Processo (DC, POP, Organograma, Fluxogramas…)
    ├── Critérios próprios do processo
    ├── Documentos do processo
    └── Verificações (documento × critério)
```

- **Coleção** agrupa processos de um mesmo certificado/trabalho.
- **Processo** é uma parte da documentação (DC, POP…) com critérios, documentos e estatísticas próprios.
- **Critério** pertence ao processo. Se um critério não se aplica, **ele não deve existir na lista** — não haverá estado “Não se aplica”.
- **Verificação (check)** é a combinação documento × critério.
- **Situação do documento:** Ativo (padrão) ou Inativo (dispensado), com motivo obrigatório.
- **Revisão** é a análise do revisor sobre as verificações do analista.

---

## 4. Regras confirmadas

### 4.1 Verificações

- Estados possíveis: **Pendente · Conforme · Não conforme · Observação**.
- **“Não se aplica” foi removido do produto.** Critérios são por processo; se não valem, exclua o critério.
- Conforme/Não conforme/Observação encerram a pendência.
- Não conforme e Observação geram apontamento com nota.
- O documento só fica “pronto” quando **todos os checks têm resultado**.

### 4.2 Documento Ativo/Inativo (dispensa) — decidido, ainda não implementado

- Interruptor **Ativo/Inativo** no documento. Inativo exige **motivo** (observação).
- Exemplos de motivo: cargo inexistente, documento descartado, descontinuado.
- Inativo ⇒ **selo “Dispensado”**, sai da fila de análise, conta como **verificado** no progresso.
- Checks ficam **suspensos**, sem apagar resultados/histórico; se reativar, voltam ao estado anterior.
- **Revisor aprova a dispensa.** Ele pode contestar e pedir reativação; o documento volta à análise.
- Ao implementar, definir como os checks suspensos entram (ou não) nas métricas; proposta: excluir do total de checks e contar o documento como verificado.
- Implementar junto com a Fase B, para a dispensa já nascer com aprovação do revisor.

### 4.3 Revisão (Fase B) — implementada na branch `fase-a` (deploy pendente)

- Sergio produz; **Diogenes revisa**. Diogenes só **aprova ou sinaliza**; não altera as verificações do Sergio.
- Verificação feita pelo próprio **revisor** é **auto-aprovada** (inclusive nota e resultado).
- **Aprovação de documento em bloco** + possibilidade de **sinalizar critérios individualmente**.
- Ao sinalizar um critério, os demais checks com resultado são **aprovados automaticamente** (confirmado).
- **Mensagem na aprovação:** opcional. **Mensagem na sinalização:** obrigatória, por critério.
- Documento sem todos os checks preenchidos continua **pendente**, sem revisão.
- Se o Sergio altera um check já aprovado, aquele check volta para **aguardando revisão**.
- Se o Diogenes sinaliza, o documento fica **Atenção**; Sergio corrige e o documento volta para a fila de revisão.
- Documento com sinalização aberta **não pode ser aprovado** (o servidor recusa e o botão não aparece).
- **Sem revisor ativo, o documento do Sergio fica aguardando** (não há autoaprovação do analista).
- Documento aprovado: todos os checks aprovados ou feitos pelo revisor.
- **Migração dos dados atuais:** documentos com todos os checks concluídos passam a **Aguardando revisão** (checks existentes ficam com revisão pendente, sem reescrever dados).
- **Histórico:** cada check guarda `review.history` (status, autor, mensagem, data, última versão); aparece no CSV/backup.
- **Concorrência:** sinalização vinculada à versão do check (`updatedAt`); se mudou, o servidor recusa com 409 e pede para recarregar.
- **UX implementada:** sem nova aba. Selos `Aguardando revisão`, `Atenção` e `Aprovado` no documento, na matriz e na lista; na bancada o revisor tem **Aprovar documento** (diálogo com mensagem opcional) e **Sinalizar critério** em cada verificação avaliada (mensagem obrigatória). O analista vê a mensagem no próprio critério e a devolução para revisão acontece ao editar. Painel do revisor com faixa de revisão e fila “Revisão”; lista de documentos com filtros “Revisão” e “Aprovados”.
- **Faixa de revisão por papel:** “Revisão” é grifado com marca-texto de cor sólida cobrindo a palavra inteira (largura e altura); cada contador é um botão com ícone, número e seta. Revisor vê 👓 **Aguardando revisão**; analista vê ⚠ **Atenção** (corrigir); ambos veem ✓ **Aprovados** (filtra só aprovados). Os atalhos abrem a lista já filtrada, com aviso “Mostrando: …” e “ver todos”.
- **Coluna “Situação” da matriz:** **só o ícone** quando o documento está aprovado (✓), aguardando revisão (👓) ou em atenção (⚠). Nas demais linhas aparece a contagem `verificadas/total` (ou “—” para inativo), que continua servindo para saber se tudo foi preenchido. Legenda separada só com os estados de situação.
- **Presença:** mostrada apenas no **painel, na matriz de verificação**, abaixo do nome do documento (linha que cresce ~5 px e volta ao normal quando a pessoa sai). Fora da aba “Analisar”. Batimento de 12 s, validade de 45 s, sem gravar no banco; serve para evitar edição simultânea no mesmo documento.

### 4.4 Atividade

- O histórico atual **não será apagado**.
- A partir da Fase B, cada entrada registra **autor** (Sergio/Diogenes) e a interface mostra o responsável.
- Eventos: importação, exclusão/renomeação, critérios, verificações, notas, aprovações, sinalizações, dispensa/reativação, revisão.

---

## 5. Decisões de interface

- Identidade visual: papel/tinta, serifa editorial, azul institucional, cápsula escura.
- Barra flutuante em cápsula, pílula deslizante, rótulo só no ativo, 44–48 px de alvo.
- Transições de página com fade/slide (~130 ms + 210 ms), shell persistente.
- Reabertura instantânea com cache de sessão + espelho em `localStorage`; rota, filtros, escopo da fila e rolagem restaurados após recarga (iPad).
- Cabeçalho do processo: **← Voltar para processos**, sobrancelha com a tela atual e título `${coleção} - ${processo}`.
- Painel entra em cascata (blocos com 60 ms de atraso, 0,5 s cada) a cada troca de tela — sem reanimar a cada salvamento.
- Presença: linha discreta “Fulano está aqui” **na matriz de verificação do painel**, abaixo do nome do documento, em maiúsculas mono azul com ponto pulsante; a linha volta à altura normal quando a pessoa sai.
- Revisão por papel na faixa do painel: revisor vê “Aguardando revisão”, analista vê “Atenção”, ambos veem “Aprovados”; todos são atalhos clicáveis com ícone, contador e seta.
- Coluna “Situação” da matriz usa ícone para os estados de revisão (👓 ⚠ ✓) e mantém a contagem `verificadas/total`; legenda própria abaixo da matriz.
- **Nas telas de Coleções e de Processos a barra deve desaparecer** (fora do contexto do processo); ao entrar num processo ela **se expande**: a cápsula cresce de ~52% ao tamanho final em 0,7 s (`cubic-bezier(0.34, 0.9, 0.3, 1)`), ícones em cascata de 60 ms e pílula do item ativo medida em espaço de layout (divide a medida atual pela escala da animação).
- Matriz: colunas uniformes, cabeçalho de 2 linhas, ícones 22 px com fundo tingido.
- Cards-métrica: Documentos, Não conformes e Observações são filtros; **Verificações é apenas indicador**.
- Critério “Não se aplica” removido da UI, legenda, atalhos (1–3) e textos.
- Ajustes → Critérios: setas explícitas para cima/baixo (não usar arcos rotacionados).
- `PRT-A575` (código aleatório interno) **sai do cabeçalho**. Formato confirmado: **opção 1 + 2** — id interno oculto (integridade) e código legível no padrão `ISO9001-DC`, exibido apenas em exportação/auditoria, não na interface.

### Percentual da coleção — confirmado

- **Ponderado por verificações** (não média simples entre processos).
- Exemplo: 2 processos com 10 documentos cada (20 no total), 5 verificados em cada ⇒ **10/20 = 50%** na coleção; cada processo 50%.
- Documentos inativos contam como verificados; seus checks suspensos saem do denominador.

---

## 6. Modelo de dados proposto (v2 — ainda não aplicado)

```json
{
  "schemaVersion": 2,
  "profiles": [
    { "id": "usr_sergio", "name": "Sergio", "role": "analyst" },
    { "id": "usr_diogenes", "name": "Diogenes", "role": "reviewer" }
  ],
  "collections": [{ "id": "col_iso9001", "name": "ISO 9001:2015" }],
  "processes": [
    {
      "id": "prc_dc",
      "collectionId": "col_iso9001",
      "name": "DC",
      "code": "ISO9001-DC",
      "description": ""
    }
  ],
  "criteria": [{ "id": "crit_...", "processId": "prc_dc", "label": "...", "order": 0 }],
  "documents": [
    {
      "id": "doc_...",
      "processId": "prc_dc",
      "active": true,
      "inactiveReason": "",
      "name": "..."
    }
  ],
  "checks": [
    {
      "id": "chk_...",
      "docId": "doc_...",
      "criterionId": "crit_...",
      "status": "ok|nc|obs|pending",
      "note": "",
      "authorId": "usr_sergio",
      "review": {
        "state": "pending|approved|flagged",
        "by": "usr_diogenes",
        "at": "ISO",
        "message": "",
        "basedOn": "check.updatedAt"
      }
    }
  ],
  "activity": [{ "id": "act_...", "at": "ISO", "actorId": "usr_sergio", "text": "..." }]
}
```

Migração: adicionar `schemaVersion`, `profiles`, `collections`, `processes`, `processId` em critérios/documentos, `active: true`, autor/revisão nos checks; preservar ids, arquivos, notas e histórico. Backup automático antes; executar em cópia e validar contagens.

---

## 7. Roadmap

### Fase A — Coleções, processos e situação do documento (implementada em branch, deploy pendente)

Implementado no worktree `scad-v2` (branch `fase-a`), sem tocar a produção:

1. Schema v2 com `collections`, `processes`, `profiles`, `processId`, `active`/`inactiveReason`, autor em `checks` e ator em `activity`.
2. Migração automática v1 → v2 com backup em `data/backups/db-v1-*.json`; preserva ids, arquivos, checks, notas, meta e histórico; idempotente.
3. Telas de Coleções e Processos, com “Voltar” e barra flutuante oculta nas listas; ao entrar no processo a barra surge com animação.
4. Título `${COLEÇÃO} - ${PROCESSO}`; código aleatório fora da interface; código legível `ISO9001-DC` no JSON/CSV.
5. Critérios por processo, criação de critério no processo, cópia selecionável de outro processo (no cadastro do processo e em Ajustes).
6. Percentual ponderado por verificações; visão por processo e consolidado por coleção.
7. Documento Ativo/Inativo com motivo obrigatório, selo Inativo, saída da fila, checks suspensos, reativação e métricas separadas. A aprovação formal da dispensa pelo revisor fica para a Fase B.
8. Perfis Sergio (analista) e Diogenes (revisor) semeados; seleção/troca por dispositivo; toda atividade nova registra o autor (antigas ficam como legado).
9. Importação, edição, busca, filtros, matriz, apontamentos, CSV e backup funcionando no escopo do processo.
10. Cache de sessão e retomada de rota preservados.

**Validação feita**
- Cópia fresca da produção migrada: 41 documentos, 246 verificações, 6 critérios, 25 concluídas; conferência de coleção/processo e último documento.
- Navegador real (Edge headless): troca de perfil, abertura de coleção/processo, barra oculta/animada, novo processo com 5 critérios copiados, nova coleção, onboarding de instalação vazia, importação de arquivo, critério e processo pela UI, documento inativado/reativado, matriz com célula “—” e selo Inativo, atividade com autor.
- Reinício sobre estado já v2 não remigra (idempotente). Backup pré-migração presente.
- CSV validado: 246 linhas, colunas Coleção/Processo/Código/Documento/Situação do documento/Critério/Resultado/Nota/Data; nome `scad-ISO9001-DC-...csv`.
- Processo com **todos os documentos inativos** calcula 100% e conta o documento como verificado; coleção continua ponderada por verificações ativas.
- Rollback testado com o backup v1: servidor v1 abre a cópia restaurada com 41 docs/246 checks/6 critérios.
- Retomada de rota após reload e cache de sessão funcionando no escopo do processo.
- Nenhuma alteração foi feita em `data/` nem no processo 4177.

**Deploy (pendente de confirmação explícita)**
- **Prévia v2 isolada para validação:** `http://192.168.56.211:4191` (ou `http://localhost:4191`). Usa uma **cópia migrada** da produção; alterações ali não afetam a produção.
- Produção v1 continua em `http://192.168.56.211:4177` até a janela.
1. Nova cópia de segurança de `data/db.json` + `data/files` + código v1 (tag `v1.0`).
2. Parar o servidor 4177, fazer merge de `fase-a` em `master`, iniciar v2; a migração roda sozinha com backup em `data/backups`.
3. Validar `/api/state` (41/246/6), abrir o app, conferir login/perfil e um check; se falhar, restaurar tag `v1.0` + backup e reiniciar.
4. Janela estimada: menos de 1 minuto.

### Fase B — Revisão

1. Perfil revisor, autoria dos checks, estados de revisão.
2. Aprovação em bloco e sinalização por critério com mensagem.
3. Fila “Aguardando revisão”/“Atenção” na matriz/lista/painel.
4. Documento aprovado somente com todos aprovados ou feitos pelo revisor.
5. Aprovação da dispensa do documento.
6. Histórico e exportação com revisor/mensagens.

### Fase C — Relatórios e refinamentos

- Relatório PDF por processo/coleção, apontamentos com evidências, filtros na matriz, importação em lote mais robusta, PDF lado a lado.

---

## 8. Decisões em aberto

1. Fila de revisão: card no painel + filtros na lista (recomendado) ou outra navegação?
2. Nomes exatos dos perfis e como cadastrar/trocar (por dispositivo) — Sergio e Diogenes já definidos.
3. A dispensa inativa: aprovação do revisor antes ou depois de sair da fila? Proposta: sai da fila como “dispensado provisório” e o revisor aprova/contesta.
4. Documentos inativos: manter checks suspensos visíveis no detalhe (somente leitura) — confirmar.
5. Atividade antiga sem autor: exibir como “legado” ou ocultar autor? Manter, sem inventar autoria.
6. Barra nas telas de coleções/processos: ocultar e animar ao entrar no processo — **confirmado**; expansão ajustada na prática (0,7 s, revisada no iPad).
7. **Módulo A.P.R:** aguardando o Sergio estudar o fluxo real e a norma aplicável — ver seção 13.1 (está no backlog, sem desenvolvimento).

**Resolvidos:** percentual ponderado por verificações; código 1+2; barra oculta nas listas e expandindo ao entrar no processo; nome da coleção repetido no cabeçalho; recarga do iPad no meio da navegação.

---

## 9. Versionamento

- Repositório remoto: `https://github.com/Caiosad10/SCAD.git` — **publicado**: branch `master` (v1 `881e4fb` → v2 mesclada), branch `fase-a` (`a780765`) e tags `v1.0`, `v2.0-rc1` … `v2.0-rc6`, `v2.0`.
- Histórico de produção: **v2.0** (2026-11-10), **v2.1.0** (16/11), **v2.2.0** (16/11), **v2.3.0** (17/11), **v2.3.1** (18/11) e **v2.4.0** (28/11) — cada uma com tag, backup verificado e seção própria neste documento (15, 17, 21, 26 e 27).
- **v2.0 EM PRODUÇÃO** desde **2026-11-10 20:36** (merge `--ff-only` de `fase-a` em `master`, commit `a780765`, tag `v2.0`).
  - Migração automática v1 → v2 executada no start: `schemaVersion` 1 → 2, rev 255 → **256**.
  - Backup **anterior** ao deploy: `backups/2026-11-10_20-36-07/` (db.json rev 255 + 41 arquivos).
  - Backup **pré-migração** automático do servidor: `data/backups/db-v1-2026-11-11T00-36-43-397Z.json`.
  - Conferência de integridade: 41 documentos, 246 verificações e 6 critérios **idênticos** ao backup (id, situação e notas conferidos um a um); atividade 85 → 86 (só a entrada “Migração para schema v2”).
- Estado **v1.0** (produção antes da Fase A): commit `294b890`, tag `v1.0`.
- Bundles locais de segurança: `backups/scad-v1.0.bundle` e `scad-v2.0-rc6.bundle`.
- `data/`, `backups/` e cópias de QA ficam fora do Git.
- **Rollback** (se necessário): parar o servidor, `git checkout v1.0` em `scad`, restaurar `data/db.json` + `data/files` de `backups/2026-11-10_20-36-07/`, subir de novo.

## 10. Protocolo de alteração em produção

1. **Nunca** testar reset/importação/demo no banco de produção.
2. Backup de `data/db.json` + `data/files` + código (`server.mjs`, `public/`) antes de mudanças de schema.
3. Trabalhar em cópia (`SCAD_DATA=.qa-data`, porta 4188) e validar com dados reais copiados.
4. Migração idempotente, versionada, com validação de contagens e backup pré-migração.
5. Mudanças somente de interface são publicadas em `public/` sem reiniciar; mudanças de servidor/schema exigem janela curta e reinício.
6. Em caso de falha: restaurar backup e versão anterior do servidor.
7. Registrar toda decisão neste arquivo e no quadro Kanban.
8. **A partir da v2 em produção**: correções e adições seguem o mesmo rito — branch `fase-a`, validação em cópia isolada (porta separada, `SCAD_DATA` próprio), teste de leitura na produção antes de encerrar.

---

## 11. Diário de mudanças

| Data | Mudança |
|---|---|
| 2026-11-09 | Primeira versão do SCAD: processo único, documentos, critérios, checks, apontamentos, CSV/JSON. |
| 2026-11-10 | Transições suaves, pílula deslizante, cache de boot, matriz reformulada, cards-filtro, card Verificações só indicador. |
| 2026-11-10 | Fluxo de verificação: nota com foco, “Próximo critério”, fim do re-render que fechava o teclado, restauração de rota após recarga. |
| 2026-11-10 | “Não se aplica” removido; setas de critério corrigidas; decisões de coleções, revisão e dispensa registradas. |
| 2026-11-10 | Git iniciado; v1.0 commitada e tagueada (`294b890`); bundle em `backups/`; percentual ponderado e código 1+2 confirmados. |
| 2026-11-10 | Fase A v2 implementada em `fase-a`: schema coleções/processos, migração com backup, perfis/autoria, documento Ativo/Inativo, telas de coleções, critérios copiáveis e barra oculta/animada. Deploy pendente de confirmação. |
| 2026-11-10 | Correções do uso no iPad: navegação interna por `pushState` (sem recarga), sessão persistida (tela/filtros/fila/rolagem), tela de carregamento só após 220 ms com cache espelhado em `localStorage`, barra expandindo em 0,7 s e cabeçalho sem nome repetido. Validado no Edge headless em viewport de iPad (41 documentos, 240 verificações). |
| 2026-11-10 | Fase B no `fase-a` (v2.0-rc3): revisão por documento com aprovação em bloco e sinalização por critério (mensagem obrigatória), autoaprovação do revisor, devolução automática do check alterado pelo analista, bloqueio de aprovação com sinalização aberta, histórico da revisão, filtros “Revisão”/“Aguardando”/“Atenção”, faixa de revisão no painel, títulos `${coleção} - ${processo}`, cascata do painel e presença “Fulano está aqui”. 24 testes de API e 19 de interface passando. |
| 2026-11-10 | Ajustes de leitura (v2.0-rc4): faixa “Revisão” grifada com atalhos clicáveis (ícone + contador + seta), separação por papel (revisor = Aguardando revisão; analista = Atenção) e “Aprovados” clicável com filtro próprio; coluna “Situação” da matriz com ícones (👓 ⚠ ✓) mantendo `verificadas/total`; presença movida para a matriz do painel, abaixo do nome do documento, com a linha voltando ao tamanho normal ao sair. 34 verificações de interface e 13 de layout/presença passando. |
| 2026-11-10 | Refino (v2.0-rc5): marca-texto de “Revisão” passou a cobrir a palavra inteira (cor sólida, largura e altura); na coluna “Situação” os estados aprovado/aguardando revisão/atenção mostram **apenas o ícone**, e a contagem `verificadas/total` fica só nas linhas em análise (ou “—” para inativo). Coluna reduzida para 64 px. Testes rodados em instância isolada (4192) para não mexer na prévia em uso. |
| 2026-11-11 | **v2.0 EM PRODUÇÃO** (commit `a780765`, tag `v2.0`). Backup `backups/2026-11-10_20-36-07/` + pré-migração automático; merge `--ff-only` de `fase-a` em `master`; migração rev 255 → 256; conferência: 41 documentos, 246 verificações e 6 critérios idênticos ao backup; 4 documentos em “Aguardando revisão”; smoke test no navegador sem erros. Cabeçalho “Situação” corrigido para não quebrar linha (coluna 72 px, `nowrap`). |
| 2026-11-17 | **v2.3.0 EM PRODUÇÃO** (seção 21): correção com comparação antes/depois, versionamento e reabertura de revisão; backup `backups/2026-11-17_18-46-56/`; reinício com elevação (PID 6664 → 15988); dados byte a byte iguais (rev 1543). |
| 2026-11-18 | **v2.3.1 EM PRODUÇÃO** (seção 26): bancada sem botões de importação, “O que mudou” sempre fechado com o relato de quem corrigiu, prévia do arquivo com o painel de critérios ao lado, **fluxograma do Visio desenhado** (conversão EMF→PNG no servidor, 2,5 s na primeira vez e cache depois) e textos de produção sem didática de teste (seção 25). Backup `backups/2026-11-18_13-22-09/`; reinício PID 15988 → 29832; dados byte a byte iguais (rev 1719). |

---

## 12. Limitações conhecidas

- Um processo ativo por instalação (Fase A corrige).
- Sem autenticação; confiança na rede local. Não expor na internet.
- Presença vale enquanto o app está aberto (batimento de 12 s; expira em 45 s) e é só um aviso — não bloqueia edição simultânea no mesmo critério.
- Aprovação de dispensa de documento inativo (Fase B, item 5) ainda não tem tela; a dispensa continua registrando motivo e o revisor a vê pela situação do documento.
- PDF no iPad pode exigir “Abrir em nova aba”.
- Sem OCR, anexo de evidência por apontamento ou comparação de versões.
- Arquivos até ~32 MB por upload.

---

## 13. Ideias registradas no backlog (não implementadas)

Nada desta seção está aprovado para desenvolvimento. Ficam aqui para não se perderem; quando o Sergio decidir, a tarefa sai do **backlog** no quadro Kanban e vira trabalho.

### 13.1 Módulo A.P.R — Análise Preliminar de Risco

**Registrada em:** 2026-11-11 · **Origem:** levantamento do Sergio (SGQ) numa visita de preparação para auditoria.

**Ideia:** reaproveitar a base do SCAD — Coleção → Processo → itens → avaliações → revisão → progresso → exportação — para trabalhar com APR.

**O que já serve (~70% do esqueleto):** coleções e processos, perfis e autoria, histórico de atividade, revisão com aprovar/sinalizar (nome + data), progresso, presença, exportação CSV/JSON e toda a casca visual.

**Onde o modelo atual não encaixa:** o átomo do SCAD é `documento × critério = conforme/não conforme/observação`; o da APR é `perigo × (severidade, probabilidade) = nível de risco`. Faltam:

- etapa da atividade como eixo de agrupamento;
- escala numérica de severidade e probabilidade + matriz configurável (3×3, 4×4, 5×5) com faixas de classificação;
- risco inicial **e** risco residual após os controles;
- plano de ação com responsável e prazo, acompanhado (aberta / em andamento / concluída / atrasada);
- ranking por risco e filtros (“risco alto”, “ação atrasada”, “sem controle”);
- layout de impressão de APR com bloco de assinatura;
- revisão versionada da APR (rev. 00, 01…).

**Três caminhos avaliados:**

| Opção | O que é | Serve para | Custo |
|---|---|---|---|
| **A** | Usar como está: `Coleção = A.P.R`, `Processo = APR da atividade`, `Documento = PDF da APR`, `Critérios = requisitos de uma APR bem feita` | **Auditar** APRs de terceiros / antigas (checklist de conformidade) | zero |
| **B** (recomendada se a CITRA mantiver as APRs) | Processo com `tipo: riscos` + entidade “item de risco” (registro, sem arquivo) + matriz S×P + plano de ação + impressão própria. Reusa revisão, atividade, exportação e **não mexe no fluxo de documentos** | **Produzir e manter** as APRs | módulo novo (schema + 2 telas + exportação) |
| **C** | Módulo isolado em rota própria | Só se forem universos realmente distintos | alto, pouco reuso |

**Perguntas a responder antes de codificar:**

1. Produzir/gerenciar as APRs da CITRA ou auditar as de terceiros?
2. Norma/escopo: NR-1/PGR/ISO 45001 (segurança do trabalho) ou ISO 9001 item 6.1 (risco de processo)? Os campos mudam.
3. Granularidade: atividade, setor, contrato ou cliente?
4. Escalas 3×3, 4×4 ou 5×5? Faixas de classificação já definidas pela empresa/cliente?
5. Plano de ação com responsável e prazo acompanhados no SCAD, ou só colunas na APR?
6. APR revisada (rev. 00, 01…) com histórico e aprovação nominal?
7. Precisa imprimir em layout de APR com assinatura para a auditoria?
8. Volume: quantas APRs e quantas linhas por APR?

**Decisão:** o Sergio estuda o fluxo real e a necessidade, e comunica. Só então a tarefa sai do backlog; o primeiro passo técnico será o estudo de schema/telas/exportação, sem tocar na produção.

### 13.2 Acesso e mudança de IP entre redes

**Registrado em:** 2026-11-11 · Não é funcionalidade, é operação.

- O servidor escuta em `0.0.0.0:4177`, portanto responde em **todas** as interfaces ativas. O endereço muda conforme a rede: empresa `192.168.56.211`, celular/hotspot `10.243.213.50`, WSL `172.19.224.1` (este **não** funciona no iPad).
- Em 11/11 o Diogenes acessou pelo IP antigo porque: o processo ficou no ar desde 10/11 (uptime 14,9 h), o notebook voltou para a rede da empresa e o **DHCP devolveu o mesmo endereço** de antes, e o servidor aceita qualquer interface.
- **Recomendado:** reserva de DHCP por MAC (ou IP fixo fora da faixa) e/ou nome local (`scad.empresa.local`). Evita link quebrado quando o IP muda.
- **Melhoria candidata (backlog):** em Ajustes → Acesso no iPad, mostrar apenas os endereços alcançáveis de outro dispositivo (esconder WSL) e oferecer QR code.

---

## 14. Fluxo por requisitos/listagem (em validação, fora de produção)

**Estado em 2026-11-16:** implementado no worktree `scad-v2` (branch `fase-a`, servidor de teste na porta **4188**), **não publicado**. A produção em `scad` (`master`, porta 4177) segue intocada — nada desta seção existe lá. Só vai para produção depois da validação do Sergio e de um OK explícito.

**Origem:** necessidade de analisar e avaliar fornecedores/prestadores. No fluxo documental o átomo é “um arquivo, vários critérios”; nesse caso o átomo é **um fornecedor/linha, vários documentos** (alvará, CNPJ, certidões) verificados por critério.

### 14.1 Os dois fluxos

O fluxo é escolhido **na criação do processo** e não muda depois.

| Fluxo | Como funciona |
|---|---|
| `documents` (o de sempre) | Importa arquivos → cada arquivo ganha uma verificação por critério → bancada de análise. |
| `requirements` (listagem) | Cria-se uma **lista de itens** (ex.: “1 - RMC”, “2 - PERSIST SOLUÇÕES”) → cada item ganha uma verificação por critério → os **documentos de evidência** são anexados ao item e vinculados às verificações. A qualificação do item é implícita: vale o que o revisor aprovar. |

### 14.2 Modelo de dados acrescentado (schema v2, aditivo)

| Campo | Onde | Regra |
|---|---|---|
| `process.flow` | processo | `documents` (padrão) ou `requirements`. |
| `process.customStatuses[]` | processo | Até **2** resultados extras (`id: cs_<hex>`, `label` de 2–40 caracteres, sem repetir rótulo). Só vale no fluxo `requirements`; ignorado no documental. |
| `document.itemKind` | documento | `item` (linha da listagem, sem arquivo) ou `document` (arquivo; também o é no fluxo documental). |
| `document.itemId` | documento | Item ao qual a evidência pertence. |
| `check.attachments[]` | verificação | Até 12 ids de documentos de evidência **do mesmo item**. |

Numeração das linhas é automática e recalculada na tela (não fica gravada no nome).

### 14.3 API

- `POST /api/items` `{processId, name}` → cria o item **e** uma verificação por critério do processo.
- `POST /api/documents` com `itemId` → cria a evidência ligada ao item (o servidor recusa item de outro processo ou que não seja item).
- `PATCH /api/checks/:id` `{attachments:[…]}` → vincula/desvincula evidências (recusa documento que não seja filho do item).
- `PATCH /api/processes/:id` `{customStatuses:[{id?,label}]}` → cria, renomeia, remove e reordena. Rótulo sem `id` recebe um `cs_` novo; com `id` válido, preserva (as verificações continuam apontando para ele). Remover um status **em uso** devolve **409** com a explicação (“… já está em uso em verificações …”). Lista maior que 2 é truncada.
- `POST /api/processes` aceita `flow` e `customStatuses` (criação num passo só) e responde **201**.
- `DELETE /api/documents/:id` → excluir um **item** apaga em cascata suas evidências, as verificações delas e limpa referências em `attachments`. Excluir um processo com documentos continua bloqueado (409).

### 14.4 Telas

- **Criação do processo:** seletor “Fluxo do processo”; ao escolher listagem aparece o editor de status (até 2), que mostra a linha de digitação só enquanto há espaço e, no limite, troca por um aviso em vez de um campo inútil.
- **Documentos:** a listagem mostra itens e evidências, com o item identificado como “Item de listagem”.
- **Bancada do item:** cabeçalho “Bancada · item N de M · X evidências”; cada linha traz os resultados do critério, as evidências vinculadas e o botão “Adicionar item”.
- **Adicionar itens:** diálogo em forma de compositor de chips — digita e adiciona, numera 01/02/03, ignora repetidos, e tem “Colar lista” para jogar várias linhas de uma vez; o botão do rodapé diz quantos serão criados.
- **Ajustes → Status personalizados:** cartão com a contagem “N de 2”, remoção por chip (com confirmação) e adição pela mesma linguagem dos critérios. Remover algo em uso é recusado com aviso claro.

### 14.5 Correções de 2026-11-16 (feedback do usuário)

1. **Diálogo de itens** refeito: era uma caixa de texto grande, prática mas fora da estética; agora são chips numerados com colar em lote e rótulo dinâmico.
2. **“Não foi possível montar a tela” ao clicar no item**: `fileKind()` estourava com mime nulo (`mime.startsWith`), e o item caía no caminho de arquivo. Ficou tolerante a nulo e o item não mostra mais “Ver arquivo”.
3. **Status na criação**: o atributo `hidden` não funcionava porque `.field`/`.cs-add-row` definem `display:flex` (autor vence a regra do navegador) — o “x” parecia só limpar o campo. Regra global `[hidden]{display:none!important}` e o “x” agora remove o status; no limite de 2 o campo dá lugar ao aviso.
4. **Tela piscando ao anexar evidência**: o vínculo re-renderizava a página inteira. Agora só o bloco de evidência da verificação é trocado (comparando o HTML antes de substituir), a linha não é recriada e o diálogo continua aberto.
5. **Status editáveis depois**: antes só existiam na criação; agora há CRUD em Ajustes, com bloqueio de remoção do que está em uso.

### 14.6 Como foi verificado

- `node --check` nos 14 arquivos alterados.
- Suíte de API: 409 ao remover status em uso, renomear preservando `id`, fluxo documental ignorando `customStatuses`, criação de processo (201), truncamento em 2, remoção e exclusão do processo de teste — sem sobra no banco.
- Suíte de UI (Chrome headless por CDP, DOM real, na 4188): bancada do item, diálogo de itens (chips, duplicado, remoção, colar em lote, criação real), evidência vinculada/desvinculada **com a mesma linha antes e depois** (prova de que não recria e não pisca), Ajustes (contagem, adicionar/remover, aviso de limite, 409 em uso) e criação de processo (campo de status sumindo no limite).
- Dados ao final: 4 documentos e 6 verificações no processo de teste, ids e rótulos dos status iguais aos do início; produção com `git status` limpo.

**Pendente:** validação visual do Sergio em `http://localhost:4188`, commit no `fase-a` e, só depois, decisão de deploy.

### 14.7 Ajustes de 2026-11-16 (segunda rodada de feedback)

1. **Botão de adicionar saiu do topo.** O “+ item” do masthead e o “Adicionar item”/“Importar” do cabeçalho da página saíram; agora há um único botão dentro da sessão de análise (`.checks__head`), ao lado da barra de progresso, escolhido pelo fluxo do processo: **“Importar mais”** no fluxo por documentos, **“Adicionar item”** no fluxo por itens. Vale para processos já existentes também. No celular ele passa a ocupar a linha inteira (36 px de altura).
2. **“Importar mais” continua disponível.** Antes o botão de importar só existia na tela vazia; agora fica sempre visível na sessão de análise, mesmo depois de verificações concluídas.
3. **Ajustes → Dados e backup ganhou dois cartões separados.**
   - **“Excluir este processo”**: remove só o processo aberto (critérios e verificações dele), pedindo confirmação com o nome; se houver documentos, recusa com aviso em vez de apagar. Testado ponta a ponta: o processo sai do servidor e os outros continuam.
   - **“Apagar todos os dados”** (antes “Reiniciar tudo”): o texto agora diz que apaga **todas** as coleções, processos, critérios, documentos, verificações e arquivos, e aponta o caminho certo para remover um só.
4. **Fim do último redesenho de página.** `removeEvidence()` ainda chamava `renderAll()` quando não recebia `refreshList`; agora atualiza só as linhas e o diálogo. Nenhum caminho de status/anexo reconstrói a página.
5. **Sincronia de 12 s sem piscar.** Quando outro dispositivo escreve, o estado novo era aplicado com `renderAll()`. Agora, se a estrutura não mudou (mesmos documentos, mesmos critérios, mesmos status personalizados e linhas na tela), o app aplica o estado **linha por linha** (`patchRemoteState`), atualizando cabeçalho, resumo e contadores; só reconstrói quando muda documento/critério.
6. **Teclado no toque.** Ao marcar “não conforme”/“observação” o campo de nota recebia foco, o que no iPad abre o teclado e parece uma recarga da tela. O foco automático foi desligado em dispositivos de toque (`pointer: coarse`) e sempre usa `preventScroll`.

### 14.8 Verificação da segunda rodada

- Suíte de UI (Chrome headless/CDP, 1280 e 390 px): 18 asserções de comportamento + 20 de layout + 6 de exclusão de processo, todas passando.
- Medições de “piscar”: clique em status = 16 mutações e **nenhuma** troca de página; vincular/desvincular anexo = 2 mutações; escrita externa + sincronia de 12 s = linha atualizada, página intacta, rolagem preservada.
- Exclusão real: processo vazio “TESTE VAZIO” criado, excluído pela interface, sumiu da lista e do servidor (5 processos restantes, nenhum outro afetado).

### 14.9 Ajustes de 2026-11-16 (terceira rodada de feedback)

1. **Excluir processo agora apaga tudo dele — em cascata.** Antes o servidor recusava com “Exclua ou mova os documentos antes de excluir o processo”, o que prendia o usuário. `DELETE /api/processes/:id` passou a levar junto, numa única gravação atômica: documentos do processo, verificações, critérios, os arquivos em `data/files/` (apagados depois do commit, em `try/catch`), os `check.attachments` de **outros** processos que apontavam para documentos removidos, `meta.lastDocByProcess[id]`, `meta.lastCheckId` órfão e as chaves de presença `id:…`. A resposta traz `{ rev, state, removed: { documents, checks, criteria } }`.
2. **“Apagar tudo” saiu do produto.** O cartão “Apagar todos os dados”, a função `resetAll()` e a ação `reset-data` foram removidos. Em Ajustes sobrou só **“Excluir este processo”**, que age apenas no processo aberto (critérios, documentos, verificações e arquivos dele) e diz isso na confirmação: “sai do SCAD com N documento(s), N verificação(ões)… Nenhum outro processo da coleção é afetado. Não há desfazer.” Contagens zeradas são omitidas do texto.
3. **O botão de adicionar vive na sessão de análise, em qualquer estágio.** Antes ele sumia quando as verificações começavam. Agora aparece na “Sessão de análise” ao lado da barra de progresso em todos os estados do analista (não iniciado, em andamento, concluído, com apontamentos): **“Importar mais”** no fluxo por documentos, **“Adicionar item”** no fluxo por itens. Só não aparece para o revisor, que não adiciona conteúdo.
4. **Fim do piscar no PC.** O que redesenhava a tela a cada ação era a substituição de nós: `syncAfterCheck()` trocava o cabeçalho da sessão por `outerHTML` (o que reiniciava a transição da barra e dos contadores) e `updateCheckRow()` trocava a linha inteira por `replaceWith`. Agora existem dois “remendos cirúrgicos”:
   - `patchChecksHead(state, doc)` atualiza `.checks__num` e a barra só quando o HTML muda de fato, respeitando documento inativo;
   - `patchCheckRow(row, state, check, options)` atualiza classe, `aria-label`, selo, `aria-pressed`, insere/remove o bloco de nota e sincroniza o `<textarea>` **apenas se ele não estiver em edição**; devolve `false` quando a linha é de outro tipo (`data-review`/`data-opts`) e aí sim vale redesenhar.
   Medido: digitar na observação, marcar status e anexar/remover evidência **não trocam nenhum nó** (0 substituições), então nada pisca nem perde o cursor.
5. **Foco automático na nota de volta.** O foco ao marcar “não conforme”/“observação” havia sido desligado por causa do iPad; voltou para todos os dispositivos, sempre com `preventScroll: true` (não rola a tela e não reposiciona a página).

### 14.10 Verificação da terceira rodada

- 95 asserções de UI (Chrome headless via CDP, 1600/1280/390 px), todas passando: 27 de comportamento da rodada (`_round3`), 20 da suíte de telas (`_ui2`), 6 de exclusão de processo vazio (`_ui4`), 20 de layout (`_ui5`), 15 de varredura de status/anexo nas três telas (`_sweep`) e 7 de “piscar” (`_flick`).
- Exclusão em cascata exercitada pela interface com um processo de fixture (“TESTE CASCATA …”) contendo 1 documento real, 2 verificações e 2 critérios: a gaveta mostrou as contagens, o processo sumiu do servidor, o documento e as verificações não sobraram no escopo, o **arquivo foi apagado do disco** e o processo vizinho continuou com seus 1 documento e 2 verificações.
- Limite conhecido do teste: no Chrome headless a janela não recebe foco do sistema, então `focus()` é ignorado pelo navegador. A asserção verifica que o app **pede** o foco no `textarea` certo (`HTMLElement.prototype.focus` instrumentado); a confirmação visual do cursor fica com o usuário no iPad e no PC.
- Nada foi commitado nem levado para produção: tudo continua em `scad-v2` (branch `fase-a`) na porta 4188, aguardando validação.

### 14.11 Preparação do deploy da v2.1 (2026-11-16)

1. **Excluir processo pede o nome digitado.** `confirmSheet()` ganhou `requireText`: a gaveta mostra “Para confirmar, escreva **NOME**” e o botão “Excluir processo” nasce desabilitado (`[disabled]`, opacidade 0.45), liberando só quando o texto digitado casa com o nome do processo (comparação sem diferenciar maiúsculas e ignorando espaços nas pontas). Enter confirma quando liberado; digitar o prefixo do nome não libera. Só a exclusão de processo usa o recurso — as outras confirmações (critério, documento, restaurar backup) continuam num clique.
2. **Versão visível.** `VERSION` do servidor passou de `2.0.0` para **`2.1.0`**, para o `/api/health` provar qual código está no ar. O cartão de Ajustes deixou de dizer “Sobre este experimento · v0.1” e agora diz “Sobre este programa” com a versão lida do próprio servidor (`ui.health.version`).
3. **Compatibilidade verificada antes do deploy** (produção intocada, rev 1223): o banco de produção **já está em schema 2**, então não há migração no boot; `normalizeState` só acrescenta campos, e o `db.json` não é reescrito no boot (só na primeira alteração). As 40 verificações sem objeto `review` ganham `{status:'pending'}` e isso não altera a fila do revisor, que é por documento e só inclui documento com todas as verificações respondidas. `public/` tem os mesmos 19 arquivos nos dois lados (nenhum arquivo novo ou removido). O cliente tolera `localStorage` de versão anterior (leitura em `try/catch`, com validade de 7 dias).
4. **Servidor de produção roda como SYSTEM** (sessão 0, `cmd.exe` filho do `svchost` do Agendador de Tarefas), provavelmente por tarefa de boot que não aparece sem elevação. Consequência prática: uma sessão sem elevação **não consegue encerrar** o processo, então a janela de deploy precisa de alguém com administrador (Gerenciador de Tarefas) ou de um reinício da máquina — a tarefa de boot sobe o código novo.


### 15. Deploy da v2.1 em produção (2026-11-16, executado)

- **Backup pré-deploy verificado**: `backups\2026-11-16_11-41-18\` — `db.json` com sha256 `3057D215745A4836DE8E986693F4DA4B1568E741DA1F7BDA5B33019219AB914A` (255.529 bytes), os 82 arquivos de `data/files` conferidos um a um por hash (10,0 MB) e `sha256.txt` com as 83 linhas.
- **Código**: `fase-a` commitado (`e8b45ab`) e enviado; `master` recebeu o merge `e810afe`; runbook novo em `DEPLOY_V2.md` (`32d6854`); tags **`v2.0.0`** (= `553a1fe`, estado anterior) e **`v2.1.0`** (= `32d6854`), ambas empurradas para o GitHub junto com `master`.
- **Reinício**: o processo de produção rodava como SYSTEM e não podia ser encerrado por uma sessão sem elevação; o usuário finalizou o `node.exe` do SYSTEM pelo Gerenciador de Tarefas. O servidor foi então subido nesta sessão (`node server.mjs`, PID 9120, órfão e vivo, log em `logs\servidor.log`). A tarefa de boot volta a assumir no próximo reinício da máquina.
- **Conferência pós-deploy**: `/api/health` com `version: 2.1.0`, `schemaVersion: 2`, porta 4177; **rev 1223** (a mesma de antes), 1 coleção, 3 processos, **82 documentos, 287 verificações** (117 ok · 59 nc · 70 obs · 41 pendentes), **9 critérios**, 82 arquivos e as **6 revisões decididas** (5 aprovadas, 1 sinalizada) — idênticos à linha de base.
- **Prova de que nada foi reescrito no boot**: `db.json` continuou com o mesmo sha256 do backup depois de o servidor novo subir. A primeira gravação de verdade (quando alguém alterar algo) acrescenta os campos novos e só então o hash muda.
- **Interface conferida em 4177** por Chrome headless, só leitura: Painel e Coleções carregam, Ajustes mostra “Sobre este programa · **v2.1.0**”, “Apagar tudo” não existe e “Excluir este processo” está no lugar; **nenhum erro de JavaScript**. Os três endereços respondem: `127.0.0.1`, `100.121.75.29` (Tailscale, o do iPad) e `192.168.56.211`.
- **Pendências para a próxima rodada**: (a) `fase-a` ficou atrás de `master` (merge e runbook) — ao voltar a mexer no dev, `git merge origin/master` antes de começar; (b) `/api/reset` continua existindo no servidor sem botão na interface (remover de vez é decisão do usuário); (c) enquanto não houver reinício da máquina, o SCAD roda na sessão do usuário — se ele fizer logoff, o servidor para e o caminho é abrir `iniciar-scad.bat`.

### 16. Previa de documentos dentro do proprio SCAD (2026-11-16)

1. **Word nao serve como conversor nesta maquina.** A automacao do Word (COM) abre e edita qualquer arquivo, mas trava em **qualquer tentativa de gravar** - ExportAsFixedFormat, SaveAs2 em PDF e em HTML, arquivo novo de uma pagina, com Microsoft Print to PDF, com o PDFMaker desligado e com janela visivel. Nao ha dialogo escondido (EnumWindows so mostrou janelas internas do Word) e o spooler esta rodando. Alem disso, o servidor roda como SYSTEM depois do reboot, onde automacao de Office e ainda menos confiavel. Caminho abandonado.
2. **Como a previa funciona.** O proprio navegador desenha o arquivo, sem servidor, sem conversao e sem instalar nada: public/vendor/docx-preview.min.js (Apache-2.0) + jszip.min.js (MIT), baixados em public/vendor com LICENCIAS.md, carregados **sob demanda** (public/js/preview.js) apenas quando alguem abre uma previa. O .docx e um ZIP de XML, entao nada sai da maquina de quem esta olhando.
3. **Onde a previa aparece.** Gaveta "Ver arquivo" na pagina do documento; botao por linha **na lista de documentos e na listagem de itens**; chip da evidencia dentro de cada criterio; e a lista de evidencias do item (abre direto quando ha uma so, mostra escolha quando ha varias). Em todos os casos a largura da pagina e reduzida para caber na tela (medido em 1440, 820 e 390 px, sem transbordo).
4. **.doc antigo continua aceito, sem bloqueio.** Decisão do usuário: nada de impor ou bloquear formato na alimentação. O .doc ganhou prévia em texto (item 7), então ninguém fica sem acesso ao conteúdo; quem importa em .docx ganha a prévia fiel ao layout, e é esse benefício que puxa a padronização, sem regra nenhuma no servidor.
5. **Medicoes (dev 4188, Chrome headless via CDP).** .docx de 577 KB desenha em ~308 ms com 4.583 caracteres, 2 tabelas e 1 imagem; .docx de 1,1 MB em ~310 ms com 3.160 caracteres e 3 imagens; .doc mostra o texto (5.265 caracteres em 75 linhas); zero erro de JavaScript em todas as rotas dos dois fluxos (documentos e listagem).
6. **Situação.** (a) .doc em texto - **feito** (itens 7 e 8); (b) teste no iPad físico pelo Sergio; (c) merge com master resolvido (conflito só no fim deste arquivo) e deploy da v2.2 na produção feito nesta rodada.
7. **O .doc antigo agora mostra o texto.** public/js/doc-text.js lê o próprio arquivo no navegador: contêiner OLE/CFB (FAT, diretório, mini fluxo), cabeçalho do Word (FIB) e a tabela de trechos (CLX/PlcPcd), com trechos de 8 bits em CP1252 e de 16 bits em UTF-16LE; campos (0x13–0x15) saem, fim de célula/linha viram quebra e o resultado é arrumado em parágrafos. Sem dependências. A gaveta mostra o texto numa folha branca de leitura (.doc-text__sheet, 794 px, serifada) com a nota de que é prévia em texto. Casos tratados: senha, arquivo só de imagem, formato danificado e **.doc que por dentro é .docx** (na produção existem 4 — esses caem na prévia completa do .docx, com aviso na nota).
8. **Conferência nas 52 cópias de .doc da produção** (cópias em C:\Temp\scad-docs, produção intocada): 45 lidas inteiras, razão entre **0,92 e 1,24** contra o ccpTexto que o próprio arquivo declara (acima de 1 pelo cabeçalho/rodapé, abaixo só porque o texto dos campos é descartado), 4 são .docx renomeados, **nenhuma leitura parcial**, ~4 ms por arquivo. No navegador (4188): POP 0027 com 5.265 caracteres em 75 linhas, sem transbordo em 1440/820/390 px.

### 17. Deploy da v2.2.0 em produção (2026-11-16, executado)

- **Backup verificado**: `backups\2026-11-16_16-57-19\` — `db.json` de 298.379 bytes com sha256 `71357B8020AB7CC98AA6BDD82CAF9A342B3F7AB5F45F694A8E3F531FAC13F2E6`, os 95 arquivos de `data/files` conferidos um a um por hash (11,87 MB, 96 linhas em `sha256.txt`), mais `server.mjs.antes` e `public.antes\` para rollback imediato.
- **A produção tinha sido usada desde a v2.1**: rev 1223 → **1543**, 3 → **4 processos** (o usuário criou o **AAF**, com fluxo de itens), 82 → **108 documentos**, 287 → **327 verificações**, 82 → **95 arquivos**, 9 → 11 critérios. Inventário dos arquivos: **52 .doc, 36 .docx, 7 .pdf** e 13 itens sem arquivo.
- **Código**: `fase-a` recebeu o merge de `master` (o único conflito foi no fim deste arquivo — as duas seções se mantiveram), `VERSION` passou a **2.2.0**, tag **`v2.2.0`**; `master` fez fast-forward e foi empurrado junto com a tag e o `fase-a`.
- **Publicação sem parada**: os arquivos estáticos são servidos do disco sem cache, então o `git merge --ff-only fase-a` no clone de produção já colocou a prévia no ar com o servidor antigo rodando (`/js/preview.js` e `/vendor/*.js` responderam 200 antes do reinício).
- **Reinício**: o `node.exe` da produção (PID 9120) era o que esta sessão subiu na v2.1 — **pôde ser encerrado** (ao contrário do processo do SYSTEM do v2.1). Parada e nova subida na mesma janela: `node server.mjs` = **PID 11272**, log em `logs\servidor-2.2.log`, `/api/health` com `version: 2.2.0`.
- **Conferência**: `db.json` **byte a byte igual** ao backup depois do reinício (mesmo sha256, rev 1543) — o boot continua sem reescrever nada; DC com 41 documentos e 246 verificações antes e depois; Ajustes mostra **V2.2.0**.
- **Prévia conferida na própria produção**, Chrome headless e só leitura: POP 0001 (.docx) desenha 1 página com 4.039 caracteres; POP 0013 (.doc) mostra 4.464 caracteres em 92 linhas; na listagem do AAF (13 itens) os 3 com evidência abrem a escolha e o PDF vai para a moldura; as 41 linhas do POP têm botão de prévia; **zero erro de JavaScript** e **nenhuma escrita** (hash do db.json idêntico, rev 1543).
- **Resultado**: todo arquivo da produção tem alguma prévia — 36 .docx com layout, 52 .doc em texto e 7 .pdf na moldura do navegador.

### 18. Varredura: o que dá para acrescentar na prévia (2026-11-16, propostas)

Levantamento feito no código já em produção (nada implementado ainda):

1. **Apontamentos não abre o arquivo.** `views/findings.js` só oferece "editar nota" (`data-action="finding-edit"`): a linha mostra documento, critério e observação, e daí não há como ver o arquivo — nem prévia, nem link. É o buraco mais visível, porque o revisor lê o apontamento e quer conferir o documento na hora. Correção barata (botão "Ver arquivo" reaproveitando `doc-preview`). — **FEITO em 17/11** (v2.3-dev, ver 20.9).
2. **Buscar dentro do documento.** Hoje a gaveta não tem busca: num POP de 10 páginas ou num .doc de 92 linhas o revisor rola até achar. Dá para destacar ocorrências no texto já renderizado (docx e .doc em texto), com contador e "próxima" — tudo no cliente, sem tocar no arquivo.
3. **Tabelas no .doc viram texto corrido.** As células terminam em 0x07 no fluxo do Word; hoje viram quebra de linha e a tabela perde a forma (dá para reconstruir com `<table>` quando houver células na mesma linha). Vale porque 52 dos 95 arquivos da produção são .doc e quase todos têm tabela de responsabilidades/prazo.
4. **Formato aceito sem prévia.** `.txt`, `.rtf` e `.odt` são aceitos na importação, mas caem no aviso "este formato não tem pré-visualização". `.txt` é uma linha de código; `.odt` é ZIP (mesmas bibliotecas do .docx, com outro nome de arquivo interno); `.rtf` exigiria conversor — deixar como está e explicar.
5. **Primeira prévia espera as bibliotecas** (172 KB de jszip + docx-preview). Baixá-las em segundo plano (`requestIdleCallback`) depois que a lista carrega deixa a abertura instantânea no PC; em acesso remoto custa dados, então só faz sentido com a otimização de gzip que está no backlog.
6. **Zoom e tela cheia na prévia do .docx.** Hoje a página é reduzida automaticamente para caber (zoom mínimo 0,25); não há como ampliar nem usar a gaveta inteira. Em iPad, "expandir" resolve leitura de documento denso.
7. **Prévia ao lado da verificação (ideia maior).** O fluxo real é ler o POP e responder os critérios; hoje a prévia abre por cima e cobre a tela. Um modo dividido (documento de um lado, critérios do outro) é o ganho grande de produtividade, mas é mudança de tela, não de prévia.

### 19. Servidor fora do ar ao ligar a máquina (2026-11-17, corrigido)

- **Sintoma.** Ao ligar a máquina de manhã, nada escutava na 4177: nenhum `node.exe`, porta vazia e `/api/health` sem resposta nos três endereços. O usuário tinha "acessado" pelo iPad e desconfiou de cache — era cache mesmo: o Safari mantém a página desenhada e o app espelha o último estado no `localStorage`, então a tela parece viva enquanto o servidor está morto. A prova rápida é recarregar e olhar a versão em Ajustes.
- **A tarefa existia — invisível para quem não é administrador (lição que custou uma conclusão errada).** `Get-ScheduledTask` e `schtasks /query` sem elevação **mascaram** tarefas cuja ACL nega leitura: a varredura "204 tarefas, nenhuma citando scad" foi falso negativo. A resposta por nome é a que vale: `schtasks /query /tn "SCAD Servidor"` devolve **"ERRO: Acesso negado"**, que significa *existe, você não pode ler* — e não "não existe". A prova de que o servidor voltou a rodar como SYSTEM (17/11 08:42): o `node` na 4177 está em **sessão 0** e o `cmd.exe` pai tem como pai o **svchost do Agendador de Tarefas** (PID 7936 → 2176). **Regra: nunca concluir "não existe tarefa" sem consultar por nome; e o dono do processo aparecendo como "?" não prova nada, porque `GetOwner()` de processo de SYSTEM simplesmente é negado ao usuário comum.**
- **Por que não subiu de manhã:** a tarefa existe desde antes, mas com ação quebrada ou apontando para lugar errado (não deu para inspecionar sem elevação). O `-Acao instalar` re-registrou com `cmd /c <raiz>\scripts\servico-scad.cmd`, em `$Raiz`, como SYSTEM, ao iniciar a máquina, reinício automático a cada 1 min, e subiu na hora. O gatilho de boot só se comprova no próximo desligar/ligar — a conferência detalhada (ação, gatilho, última execução) agora sai no próprio menu do controle, porque ele roda elevado.
- **O atalho da área de trabalho** ("SCAD - iniciar servidor", criado em 16/11 13:29) aponta para `iniciar-scad.bat` e é manual por definição — não estava na inicialização.
- **Solução pedida pelo usuário (17/11):** voltar ao que era antes — servidor como **SYSTEM**, fora da sessão, e com parar/subir manual simples para troca de versão em produção. A inicialização por login que eu havia instalado foi **removida** (atalho da pasta Inicializar apagado; `scad-silencioso.vbs` e `instalar-inicio-automatico.ps1` saíram do repositório).
- **Como o controle ficou:** `scad-servidor.cmd` (duplo clique, pede elevação sozinho) abre um menu com *instalar · parar · iniciar · reiniciar · remover*, sempre mostrando a situação no topo (tarefa, porta, PID, dono, versão). Por baixo, `scripts\servidor.ps1 -Acao status|parar|iniciar|reiniciar|instalar|remover` — `status` roda sem administrador. O `instalar` chama `scripts\instalar-servico-scad.ps1` (tarefa "SCAD Servidor": SYSTEM, ao iniciar a máquina, reinício automático a cada 1 min, sem janela) e sobe em seguida. Atalho na área de trabalho: **"SCAD - servidor (administrador)"**.
- **Detalhe que morde:** `.ps1` sem BOM é lido como ANSI pelo PowerShell 5.1 e um travessão (—) vira aspas tipográficas, que ele trata como delimitador de texto — o parser quebra em erro longe da causa real. Os scripts novos são **ASCII puro** de propósito (tem comentário avisando).
- **`iniciar-scad.bat`** ganhou guarda: se a 4177 já estiver ouvindo, ele apenas abre o navegador em vez de falhar na porta.
- **Estado no fim da manhã de 17/11:** servidor no ar em v2.2.0 **como SYSTEM** (sessão 0, tarefa "SCAD Servidor"), dados intactos (sha256 `71357B80…`, rev 1543, 108/327/95). O caminho para o futuro: atalho **"SCAD - servidor (administrador)"** → menu → *instalar/parar/iniciar/reiniciar/remover*, com a situação (tarefa, porta, PID, sessão, versão) sempre no topo. Na troca de versão: pará-lo, `git merge --ff-only`, subir de novo (DEPLOY_V2 item 3).

### 20. Correção com versionamento e reabertura de revisão (v2.3, em validação — 2026-11-17)

**Numeração:** a seção 19 (incidente do servidor fora do ar em 17/11) veio da `master` no merge de 17/11 e ficou imediatamente antes desta.

**Estado:** implementado no worktree `scad-v2` (branch `fase-a`, servidor de teste na **4188**, dados copiados da produção em `.qa-correcao/`). A produção em `scad` (`master`, 4177) recebeu esta seção na **v2.3.0** (deploy de 17/11, ver 21).

**Origem (CAPA):** quando a auditoria ou o próprio revisor encontra algo num documento já aprovado, hoje sobram dois caminhos ruins: excluir e reimportar (perde histórico) ou "dar a autoridade de revisar ao analista" (não é o papel dele). A decisão do usuário foi manter a autoridade no revisor: **o analista envia a versão corrigida e o revisor aprova a nova versão**; e o revisor pode **reabrir** um documento aprovado dizendo o motivo.

#### 20.1 Como o fluxo ficou

| Passo | Quem | O que acontece |
|---|---|---|
| 1. Enviar correção | analista | Na página do documento (ou na bancada), "Adicionar correção" abre uma gaveta com arrastar-e-soltar. O arquivo novo fica **pendente**; o vigente continua no ar e o documento passa a "aguardando". |
| 2. Comparar e aprovar | revisor | "Visualizar correção" abre a **gaveta de comparação** com o antes, o depois e os critérios da última análise (dá para sinalizar um critério dali mesmo, com mensagem). O botão "Aprovar documento" promove a correção a versão nova e arquiva a anterior. |
| 3. Reabrir revisão | revisor | Em documento **aprovado**, "Reabrir revisão" exige **motivo** (até 1000 caracteres); as verificações voltam a "aguardando" mantendo os resultados, e a faixa mostra quem reabriu, quando e por quê. O analista ajusta e o revisor aprova de novo. |

O arquivo antigo **nunca é apagado**: fica em `versions[]` e continua abrível pela gaveta "Versões" (`v1`, `v2`, … com a vigente marcada como "Atual").

#### 20.2 Modelo de dados (schema v2, aditivo)

| Campo | Onde | Regra |
|---|---|---|
| `document.correction` | documento | `{stored, name, mime, size, addedAt, by, byName}` — no máximo **uma** pendente. |
| `document.versions[]` | documento | Arquivos substituídos: mesmos campos + `replacedAt`, `replacedBy`, `replacedByName`. Guardados em `data/files` como `${docId}-v${n}-${hex}.${ext}`. |
| `document.reopen` | documento | `{at, by, byName, reason}` — motivo obrigatório; some na aprovação seguinte. |
| `review` (derivado) | documento | `docReview` passou a devolver `correction`, `reopened` e `versions`; documento com correção pendente ou reaberto aparece como **`awaiting`**. |

Ordem do selo na lista e no documento: inativo → aprovado → atenção → **corrigido · vN** → **reaberta** → aguardando → apontado → verificado. Versionamento derivado: `currentVersion = 1 + versions.length`, `correctionVersion = 2 + versions.length`.

#### 20.3 API

- `POST /api/documents/:id/correction` `{name, data}` (base64) → **201** `{rev, state, correction, review, activity}`; recusa item de listagem (400), documento inativo (409) e correção já pendente (409).
- `DELETE /api/documents/:id/correction` → só **quem enviou** remove (403 caso contrário); apaga o arquivo do disco.
- `POST /api/review/approve` → quando há correção, na mesma gravação: empurra o arquivo vigente para `versions` com `replacedAt/replacedBy/ByName`, promove a correção a vigente e limpa `correction` + `reopen`. A atividade diz "… correção vN promovida e versão anterior arquivada".
- `POST /api/review/reopen` `{docId, reason}` → **só revisor**, **só documento aprovado** (409), motivo obrigatório (400). Zera `review` das verificações não pendentes (o resultado `ok/nc/obs` é preservado) e registra a atividade.
- `GET /files/:stored` → passou a resolver o arquivo **atual, a correção pendente e as versões arquivadas** (`fileOwner`); antes só o arquivo vigente era servido, então o histórico daria 404.
- `DELETE /api/documents/:id` → apaga também o arquivo da correção e todas as versões.

#### 20.4 Telas

- **Página do documento:** faixa de correção (arquivo, tamanho, autor, data + dica para o revisor) e faixa de reabertura (motivo + autor + data); ações "Visualizar correção"/"Adicionar correção", "Reabrir revisão" (revisor) e "Versões: v1, v2".
- **Gaveta de comparação** (`sheet--compare`, até 1320 px): três painéis — **original**, **corrigido** e **critérios** com o selo e a mensagem da última análise; rodapé com Fechar, "Remover correção" (autor), "Abrir corrigido" e "Aprovar documento" (revisor). Abaixo de 1100 px os painéis viram **abas** (`Original · Corrigido · Critérios`).
- **Painel "O que mudou"** (dentro da comparação, entre a barra do topo e os painéis): lista recolhível com os trechos de texto que mudaram entre a versão vigente e a corrigida — resumo em `N trechos alterados · N adições · N remoções · N alterações`, âncora (o parágrafo igual anterior) e as palavras marcadas (`del`/`ins`). **Vem sempre fechado** (o revisor compara lado a lado primeiro e abre se quiser o detalhe); o rodapé do painel lembra que os trechos vêm do texto dos arquivos. Só apoio à leitura: o registro continua sendo o arquivo aprovado.
- **Gaveta "Adicionar correção":** dropzone com anexo por clique, prévia local antes de enviar, nome pré-preenchido e botão "Enviar correção vN" bloqueado até haver arquivo.
- **Gaveta "Versões":** cada versão abre na prévia (PDF, .docx, .doc em texto, imagem); a vigente aparece como "Atual".
- **Bancada:** com correção pendente o cartão de conclusão muda para "Correção enviada" com a ação "Visualizar correção".
- **Lista de documentos:** selo "Corrigido · vN" e "Reaberta".

#### 20.5 Como foi verificado (4188, dados copiados da produção)

- `node --check` em `server.mjs` e nos 9 módulos do cliente.
- **API** (`scripts/correctiontest.mjs`): **54 asserções**, todas passando — envio, bloqueio de segunda correção, remoção só pelo autor, 403 de revisor/analista nos papéis trocados, promoção com versão arquivada servida (200), versões em ordem, reabertura sem motivo (400), reabertura por analista (403), checks voltando a "aguardando" com o resultado preservado, reaprovação limpando `reopen`, documento inativo (409), item de listagem (400) e exclusão com arquivos apagados (404). O script cria o próprio documento de trabalho, então roda repetido sem depender do estado deixado pela rodada anterior.
- **Interface** (`scripts/correctionui.mjs`, Edge headless por CDP): **42 asserções**, todas passando — selo na lista, faixas, comparação com as três colunas (1440 px), abas e troca de painel (820 px), gaveta de versões fechando, gaveta de correção com envio bloqueado, aprovação pela comparação, reabertura com motivo e selo "Reaberta", aviso de "sem texto para comparar" no par de PDFs e o painel "O que mudou" no par de .docx (abre **fechado**, aviso de que o texto é do arquivo, resumo, âncoras, palavras destacadas, parágrafo novo, prazo trocado e recolher/reabrir). **Zero exceção de JavaScript.**
- **Motor de comparação** (`scripts/difftest.mjs`): **28 asserções** unitárias sobre `public/js/diff.js`, rodando no Node sem navegador (o módulo entra por `data:` URL) — parágrafos, adição, remoção, alteração de palavra, parágrafo reescrito (vira remoção + adição), repetidos, espaçamento, ordem do documento, documento vazio e texto de 1.200 linhas.
- **Layout medido no navegador** (1440 px, 834 px e 390 px): o painel fica entre a barra e os painéis, com a mesma largura deles; sem estouro horizontal da página; o resumo quebra em vez de cortar no estreito; a lista rola por dentro (máx. 34vh, 46vh no estreito).
- **Regressão:** `scripts/reviewtest.mjs` (24 asserções do fluxo de revisão e presença) passou inteiro sobre um documento com correção pendente; `scripts/reviewui.mjs` passou 26 de 28 — as duas falhas são as de **presença na matriz**, que dependem da sincronia de 12 s (o teste faz o POST e lê a matriz antes do próximo batimento); código de presença não foi tocado nesta rodada.
- Limpeza: `scripts/qapreparecorrecao.mjs` deixa o cenário pronto (uma versão arquivada + uma correção pendente + um documento aprovado extra + um par de .docx com diferenças conhecidas, gerado por `scripts/mkdocx.mjs`).

#### 20.6 Pendências desta rodada

1. Validação visual do Sergio em `http://localhost:4188` (as capturas estão em `shots/correcao-*.png`; o painel novo é `shots/correcao-11-diff.png`).
2. Commit no `fase-a` (feito nesta rodada); merge/deploy só com OK explícito.
3. `scripts/smoke.mjs` e `scripts/qa.mjs` são da v1 (`/api/process`, `/api/state` sem processo) — não servem de rede de segurança para a v2; ou atualizam, ou saem do repositório.
4. O módulo **Controle de Validade** (contagem de validade de documentos, decidido em 17/11) continua no backlog do Kanban, fora desta entrega.

#### 20.7 Painel "O que mudou" — comparação de texto (commit separado, 2026-11-17)

Decidido depois de a correção com versionamento já estar validada: o diff entrou como **etapa separada**, em **commit próprio**, para poder ser revertido sozinho.

- **Onde roda:** só no navegador. **Nenhuma mudança no servidor, na API ou no schema** — se o diff incomodar, `git revert` do commit devolve exatamente o estado validado antes dele.
- **Módulos novos:** `public/js/diff.js` (motor) e a leitura de texto em `public/js/preview.js` (`textoDoArquivo`); desenho do painel em `public/js/views/correction.js` (`diffBodyHtml`, `diffAvisoHtml`); ligação em `app.js` (`montarDiffCorrecao`).
- **Como compara:** alinhamento por **parágrafos** (LCS) e, dentro do parágrafo alterado, marca **palavra por palavra**. Parágrafo sem nada em comum com o par vira "remoção + adição" (não tenta parecer "alteração"). Cada trecho vem com a âncora do último parágrafo igual, para o revisor achar o ponto no documento.
- **Apresentação (ajustada no teste do Sergio, DC 0008):** o painel **começa fechado** — a comparação lado a lado é o que o revisor veio ver; o resumo fica no cabeçalho e quem quiser o detalhe abre. No corpo, a única mudança é a frase do rodapé, que já existia: agora ela diz que os trechos são **copiados do texto dos dois arquivos** e que aquilo é o conteúdo do documento, não informação do sistema (o bloco "Elaborado/Aprovado/Revisado por" do próprio formulário aparece ali como texto do documento). Uma primeira tentativa pôs um quadro de aviso no topo do painel e mudou o estilo da âncora — o Sergio reprovou a estética ("ficou feio, a primeira versão combinava mais com o SCAD") e o visual foi **devolvido ao original**.
- **O que compara:** o **texto**. Imagens, tabelas, cabeçalho, numeração automática e formatação não entram — e o painel diz isso ao revisor. `.docx` e `.doc` são lidos; **PDF digitalizado não tem texto** e recebe um aviso explícito ("PDF digitalizado não tem texto para comparar") em vez de um resultado falso vazio. Os 7 PDFs da produção são formulários assinados/digitalizados — neles a comparação continua sendo lado a lado, como antes.
- **Limite conhecido do `.doc`:** como o `.doc` é extraído como texto corrido, o cabeçalho do formulário pode aparecer deslocado dentro da lista (no teste do DC 0008, o bloco do cabeçalho caiu junto do item 7). É artefato da conversão, não do documento; o `.docx` mantém a ordem dos parágrafos.
- **Custo:** guardas de tamanho (`LIMITE_BLOCOS`, `LIMITE_PALAVRAS`) para documento gigante não travar a aba; a lista mostra até 80 trechos e avisa quantos ficaram de fora.
- **Testes:** `scripts/difftest.mjs` (28, no Node), `scripts/correctionui.mjs` (43 no navegador, 12 delas do painel) e `scripts/mkdocx.mjs` para gerar o par de .docx do cenário.

#### 20.8 Ordem da lista de documentos (2026-11-17)

Pedido do Sergio depois de validar o diff: ao abrir "Aguardando revisão" ele quer poder ver primeiro **o que acabou de chegar** — a verificação ou a correção mais recente.

- **O que tem:** um seletor `Ordem` na barra da lista de documentos, com quatro opções — **Padrão (importação)**, **Atividade recente**, **Parado há mais tempo** e **Nome (A–Z)**.
- **O que é "atividade":** a mexida mais recente do documento (`docActivity` em `store.js`) entre verificação (`updatedAt`, `review.at`), correção enviada (`correction.addedAt`), reabertura (`reopen.at`), versão arquivada (`versions[].replacedAt`) e a importação (`addedAt`) como piso.
- **Vale nos dois lugares:** a lista (via `filterDocuments`) e a fila de revisão do "Analisar" (`reviewQueueItems`) usam o mesmo comparador (`orderComparator`), então o revisor vê a mesma sequência nos dois.
- **A linha acompanha:** ordenando por atividade, a linha troca a data de importação por **"última atividade há X"** — senão a ordem pareceria aleatória.
- **Onde fica:** só na sessão do navegador (`ui.docOrder`), salvo junto dos outros filtros: recarregar mantém a escolha. Nenhuma mudança no servidor.
- **Numeração:** o `01`, `02`… continua sendo a posição de importação, para o revisor não perder a referência do acervo.
- **Testes:** `scripts/ordertest.mjs` (12 no navegador, só leitura — não cria nem altera documento): ordem padrão, atividade recente, parado há mais tempo, nome, filtro de revisão, data na linha, memória da escolha e largura do iPad.

#### 20.9 Abrir o arquivo direto de Apontamentos (2026-11-17)

Era o item 1 da varredura (18.1) e o Sergio escolheu entre as sugestões rápidas.

- **O que tem:** cada grupo de apontamento (que é um documento) ganhou um botão no cabeçalho, na mesma margem direita das ações da linha — abre a **mesma gaveta de prévia** da lista de documentos (`doc-preview`), sem sair da tela: o revisor lê a nota e confere o arquivo, e ao fechar a lista continua onde estava.
- **Item de listagem:** grupo cujo "documento" é um item do fluxo por itens usa `item-preview` (a gaveta das evidências), que é o caminho certo ali — o ícone muda para o de lista.
- **Impressão:** o botão não vai para o papel (`@media print` esconde `.finding-group__head .iconbtn`); o nome do documento continua.
- **Nada no servidor:** só `views/findings.js` e uma linha de CSS de impressão.
- **Testes:** `scripts/findingstest.mjs` (17 no navegador): grupo com botão, gaveta abre com o nome do documento e mostra o arquivo, não troca de tela, fecha, "editar nota" intacto, medidas da caixa (dentro do cabeçalho, sem sobrepor o contador, 16 px da margem, toque ≥ 26 px), iPad sem estouro e botão fora da impressão.

### 21. Deploy da v2.3.0 em produção (2026-11-17, executado)

- **Ordem do usuário:** "Ok pode fazer fazer deploy", depois da validação do fluxo de correção, do painel "o que mudou", da ordem da lista e da prévia em Apontamentos no QA (4188).
- **Backup verificado antes de tocar em nada:** `backups\2026-11-17_18-46-56\` — `db.json` de 298.379 bytes com sha256 `71357B80…` (o mesmo da v2.2.0, ou seja: **nenhuma escrita em produção desde 16/11 16:57**), os 95 arquivos de `data/files` conferidos **um a um** por hash (11,87 MB, 96 linhas em `sha256.txt`), mais `server.mjs.antes` e `public.antes\` (24 arquivos) para rollback.
- **O que entrou:** `server.mjs` (rotas de correção e reabertura, promoção da correção na aprovação, normalização de `versions`/`reopen`), 11 arquivos do cliente (`api, app, diff, preview, store, ui, views/{checks,correction,documents,findings,workbench}`, `app.css`), 8 scripts de teste e as capturas. **Nada de dados.** O diff `master..fase-a` foi conferido: nenhum arquivo de `data/`, nenhum estado de QA.
- **Publicação sem parada:** os estáticos são servidos do disco sem cache, então o `git merge --ff-only fase-a` já colocou o cliente novo no ar com o servidor antigo rodando (`/js/diff.js` e `/js/views/correction.js` responderam 200 antes do reinício).
- **Reinício exige administrador** (o servidor é SYSTEM na sessão 0): a primeira tentativa com `-Verb RunAs` não foi aprovada na tela e nada mudou — o processo antigo continuou. A segunda, com `start-Process -Verb RunAs -Wait` chamando `scripts\servidor.ps1 -Acao reiniciar`, deu certo: `Tarefa 'SCAD Servidor' parada` → `Servidor parado: a porta esta livre` → `No ar: v2.3.0 na porta 4177`. **PID 6664 → 15988**; tarefa `Running`, gatilho Boot, conta SISTEMA, reinício automático. Log da janela em `backups\deploy-v2.3.0-reinicio.log`.
- **Conferência de dados (idêntica à linha de base):** `db.json` **byte a byte igual** ao backup (sha256 `71357B80…`, rev 1543) antes e depois de todas as telas abertas; 1 coleção, 4 processos; DC com **41 documentos, 6 critérios, 246 verificações** (117 ok · 59 nc · 70 obs · 0 pendentes); **95 arquivos** (11,87 MB).
- **Rotas novas provadas sem escrever:** `POST /api/review/reopen` e `POST /api/documents/:id/correction` respondem `{"error":"Documento não encontrado."}` (a rota existe e validou), enquanto rota inexistente responde `{"error":"Rota de API não encontrada."}`. Comparado com a 4188, resposta idêntica.
- **Testes de leitura rodados na própria produção:** `ordertest.mjs` (12) e `findingstest.mjs` (17), ambos **TUDO OK**, zero exceção de JavaScript — inclusive abrindo `DC 0001. Assistente de Logística - CITRA.doc` (64 KB) pela tela de Apontamentos, que aparece como bloco de texto (`.preview-doc`), e a ordem "atividade recente" funcionando nos dados reais.
- **Dois furos da suíte `findingstest.mjs`, achados só na produção** (no QA passavam por sorte): ela media o corpo da gaveta **no mesmo instante do clique** (o `.docx` desenha depois, via docx-preview) e o seletor de "arquivo na tela" não cobria o `.doc` em texto (`.preview-doc`) nem enxergava texto dentro da moldura do PDF. Corrigido: clicar → esperar → medir; e a asserção passou a aceitar página desenhada, bloco de texto **ou** moldura (iframe/object/embed) sem texto. Verde nos dois ambientes depois da correção.
- **Rollback:** `git checkout v2.2.0` no clone de produção (ou `git revert` do merge), `Copy-Item` do `db.json` e de `files\` do backup **se** algo tiver sido perdido, e reiniciar pelo mesmo script. O código antigo preserva campos desconhecidos, então voltar a versão não estraga banco já tocado pela v2.3.
- **Pendente:** `git push` (master, fase-a e a tag `v2.3.0`) e a conferência do iPad no endereço novo da rede local.

### 22. Bancada de análise: menos botão, "O que mudou" sempre fechado e com relato (2026-11-18, v2.3.1 no QA)

O Sergio usou a v2.3.0 em produção na manhã de 18/11 e trouxe três pontos; ele pediu verificação **antes** de qualquer código, e o diagnóstico provou os três (painel só abria no ramo sem texto; "Importar mais" criava documento novo no processo; o diff não roda em PDF). Depois ele decidiu o desenho — inclusive recusando um campo de notas novo.

#### 22.1 "Importar mais" saiu da barra de verificações

- **O que era:** em `checksHeadHtml`, o fluxo de documentos desenhava um botão "Importar mais" (`data-action="open-import"`) na barra de verificações do Analisar. Ele chamava o **mesmo** `openImportDialog()` do Painel/Acervo, ou seja: criava documentos novos no processo — não anexava nada ao documento nem ao critério.
- **Por que saiu (palavras dele):** "esse botão de importar mais na barra de verificações não tem nexo, ele já existe no painel, já existe no acervo/Documentos. Dentro do documento/Bancada, fazendo as verificações, eu não vou querer adicionar um documento novo ao processo". Trocar o arquivo **deste** documento é "Adicionar correção", no topo da bancada.
- **O que ficou:** o fluxo por itens (`requirements`) mantém "Adicionar item" (`open-item-dialog`) — ali a lista cresce pelo próprio item, e ele não reclamou desse. O "Importar mais" do Painel do processo (`views/dashboard.js`) e do Acervo **continua igual**.
- **Consequência técnica:** sem botão, o `div.checks__actions` não é desenhado (senão sobrava margem vazia); `.checks__head` é flex e o medidor encosta na direita sozinho. Nenhum CSS novo.

#### 22.2 O painel "O que mudou" começa fechado — sempre

- **O defeito:** no ramo em que o diff não roda (PDF digitalizado, imagem), `montarDiffCorrecao` chamava `mostrar(true)` para o revisor descobrir o motivo. Com `.doc`/`.docx` já vinha fechado — daí a impressão de comportamento inconsistente.
- **Agora:** `mostrar(false)` em todos os caminhos. O motivo continua visível no resumo do cabeçalho ("sem texto para comparar" / "relato de Sergio"), e o corpo só abre no clique.

#### 22.3 Quando o diff não roda, quem corrigiu conta o que mudou

- **Ideia dele:** "se o diff consegue executar, ok, ele preenche sozinho. Agora, quando o diff não consegue por conta da limitação, o 'O que mudou' pode ser manual. Quem corrigiu o documento irá preencher, pontuar para o revisor, e o revisor não vai precisar ficar caçando o que mudou". **Nada de campo de notas novo** — o relato é o próprio "O que mudou".
- **Onde se escreve (dois caminhos, mesmo dado):**
  1. **No envio da correção** — ao escolher o arquivo, o app testa a leitura das duas versões com `textoDoArquivo`. Se as duas têm texto, nada muda (o diff preenche). Se uma não tem (PDF/imagem), aparece o campo **"O que mudou"** e o envio **só libera com o relato**. Arquivo com texto não mostra o campo — não se pede o que o diff já resolve.
  2. **Depois de enviar** — no painel da comparação, quem enviou a correção vê "Descrever o que mudou" / "Editar o que mudou" e salva dali (`PATCH /api/documents/:id/correction`). É o que resolve as correções que já estavam pendentes antes da v2.3.1, sem reenviar arquivo.
- **Quem pode escrever:** só quem enviou a correção (`actor.id === correction.by`, senão 403). **O revisor só lê** — o botão não existe para ele; o pedido era justamente poupar o revisor.
- **Onde fica guardado:** `correction.changeNote` (texto ≤ 1200, opcional). Nenhum campo novo em documento, critério ou verificação; correção antiga sem relato continua válida (o painel mostra "ninguém descreveu").
- **Na aprovação:** o relato acompanha a versão que foi substituída — `versions[].changeNote` — e o histórico de versões mostra **"O que mudou (v1 → v2): …"** na linha da versão arquivada. A atividade registra `o que mudou: "…"`. Quem lê seis meses depois entende a troca sem abrir os dois arquivos.
- **Sem relato salvo,** o painel não fica mudo: avisa que ninguém descreveu e que a comparação ao lado continua valendo.
- **Servidor:** `changeNoteOf` (normalização de `correction` e de `versions`), `optionalText(body.changeNote, 1200, 'o que mudou')` no `POST` e no novo `PATCH`, e a promoção copiando o relato para o registro arquivado. `api.setChangeNote`.
- **Testes:** `correctiontest.mjs` **65** checagens (relato junto ao envio, PATCH do autor, 403 para terceiro, 400 para texto inválido/longo, 409 sem correção pendente, relato na versão arquivada e na atividade); **`scripts/changenotes.mjs` novo, 30 checagens de navegador** (barra sem "Importar mais", "Adicionar item" intacto na listagem, painel fechado no PDF, relato escrito/salvo pelo autor, revisor lê e não edita, campo exigido só para arquivo sem texto — via `DOM.setFileInputFiles`); `correctionui.mjs` atualizado para o painel fechado (**48** checagens). `ordertest.mjs` teve uma asserção corrigida ("última atividade **agora**" é rótulo válido quando a atividade é de segundos atrás).
- **Estado:** tudo verde na 4188 (v2.3.1). **Produção continua na v2.3.0** — o deploy precisa do reinício elevado e é decisão do Sergio.

### 23. Barra sem botão, prévia com critérios e o fluxograma do Visio (2026-11-18, ainda no QA)

Depois de aprovar a v2.3.1 no teste dele, o Sergio pediu três coisas na mesma linha de "não sair da tela".

#### 23.1 A barra de verificações não tem mais nenhuma ação

- Ele mesmo: "Tire o 'Adicionar item' da barra de verificação, ele não faz sentido lá se já está na bancada e no acervo/documentos". Agora `checksHeadHtml` só desenha progresso (número, medidor), nos dois fluxos. O `open-item-dialog` continua existindo e é usado pelo Acervo, pelo Painel do processo e pelo estado vazio da bancada.
- CSS morto removido: `.checks__actions`, `.checks__add` e as duas regras da media query estreita. Nada de margem sobrando, porque `.checks__head` é flex.

#### 23.2 Prévia do arquivo com o painel de critérios ao lado

- **O problema de fluxo:** "Ter que entrar no 'Ver arquivo', sair, ver as verificações e checar de novo em Ver arquivo pesa no fluxo".
- **O que entrou:** a gaveta da prévia (Ver arquivo, do documento) ganhou a **mesma coluna de critérios da comparação** — arquivo à esquerda, critérios à direita (1320 px de gaveta), cada critério com nome, selo de status, a observação escrita e o selo de revisão. No iPad/estreito vira duas abas ("Arquivo" · "Critérios"), igual à comparação.
- **Revisor trabalha ali:** vê "Sinalizar critério" em cada verificação e "Aprovar documento" no rodapé quando a revisão está esperando (`review.status === 'awaiting'`) — sinalizar não fecha a gaveta, só atualiza a coluna; aprovar fecha a gaveta depois do diálogo de confirmação. Analista continua só lendo.
- **Rodapé:** "Fechar" · "Ver na bancada" (fecha e troca a tela) · "Abrir em nova aba" · "Baixar".
- **Onde vale:** toda prévia de **documento do processo** (`openPreview`) — Acervo, bancada e Apontamentos. Evidência avulsa e item de listagem continuam sem painel (não têm verificações próprias).
- **Reaproveitamento:** `criteriaPanelHtml` (a mesma função da comparação) e as classes `.compare__*` com `.compare__grid--rail`; só o CSS da grade é novo. `openStoredPreview` aceita `doc` e monta o painel; correção e versões continuam chamando sem `doc`.

#### 23.3 O fluxograma do RP não é falha do SCAD (limite do formato)

- **Diagnóstico (arquivo real, `RP 02- Realização de Demanda.docx`):** o "2. FLUXOGRAMA" **não é imagem nem tabela** — é um **desenho do Visio colado**. Dentro do `.docx`: `word/media/image3.emf` (562 KB) + `word/embeddings/Desenho_do_Microsoft_Visio.vsdx` (63 KB), referenciados por `w:pict`/`v:imagedata` (rId10) e declarados em `[Content_Types].xml` como `image/x-emf`.
- **Por que some:** EMF/WMF é formato vetorial do Windows; **nenhum navegador desenha**, e a biblioteca `docx-preview` não trata o tipo (não há uma ocorrência de "emf"/"wmf" no arquivo dela). Não é o SCAD apagando nada: o texto do resto do documento está todo lá.
- **O que já foi feito (sem servidor):** a prévia reabre o pacote com JSZip, conta as figuras `word/media/*.emf|wmf` e mostra um **aviso no topo** — "N figura(s) deste documento não aparecem na prévia… desenho do Visio em EMF… abra o arquivo" — com botão para abrir o original. Se em algum caso o navegador deixar um `<img>` quebrado, o aviso entra no lugar da figura.
- **Caminho para desenhar de verdade (implementado — ver 24):** converter o EMF para PNG **no servidor, uma vez**, usando o GDI+ do próprio Windows (PowerShell + `System.Drawing`). O original nunca é alterado — a conversão alimenta apenas a prévia.
- **Testes:** `scripts/previewcriteria.mjs` (novo, só leitura, ver 24.5 para a contagem atual): painel ao lado do arquivo com as duas colunas medidas, critérios na ordem certa, observação presente, placar no cabeçalho, "Ver na bancada" fechando a gaveta e trocando de tela, revisor com sinalizar/aprovar conforme o estado, abas no estreito, fluxograma desenhado, aviso no topo quando a conversão não acontece, zero exceção. Regressões no QA: `findingstest` (16), `changenotes` (30), `correctionui` (44), `ordertest` (12), `difftest` (28), `reviewtest` (24), `correctiontest` (65) — todos verdes.

### 24. O fluxograma do Visio agora aparece na prévia (2026-11-18, no QA)

A pergunta do Sergio era simples — "no documento real existe, na prévia não aparece" — e a resposta não era o que o diagnóstico da seção 23 supunha.

#### 24.1 A causa real: o desenho não é imagem solta, é objeto OLE

- **O que o `.docx` guarda (`RP 02- Realização de Demanda.docx`):** um `<w:object>` com `o:OLEObject ProgID="Visio.Drawing.15"` — o Visio colado como **objeto vinculado**, com a prévia dentro (`<v:shape style="width:446.4pt;height:258pt">` → `<v:imagedata r:id="rId10"/>` → `word/media/image3.emf`).
- **Por que sumia:** não era só o EMF. A biblioteca da prévia entende `w:pict` (imagem VML comum — a logomarca de 63,6 pt desenha normal), mas **não trata `w:object`**: o objeto inteiro é descartado sem aviso. Trocar EMF por PNG sozinho não resolveria — a prova está em 24.2, a figura continuou invisível depois da primeira conversão.
- **Consequência do diagnóstico errado:** a primeira versão entregava só um aviso ("N figura(s) não aparecem"). Funcionava como explicação, mas o usuário queria ver o desenho. Com a causa certa, dá para desenhar.

#### 24.2 O que o servidor faz agora (só quando a prévia pede)

- **`POST /api/preview/derive` `{ stored }`** → `{ converted, cached, figures, reason, url }`. A prévia chama isso **somente** quando encontra figura `word/media/*.emf|wmf` no pacote (a leitura é feita no cliente com o JSZip que já estava lá).
- **`/derived/<stored>`** serve a cópia pronta (mesmo dono do arquivo é conferido, `Cache-Control: no-store`).
- **A conversão** (`scripts/emf2png.ps1`, PowerShell 5.1 + GDI+): abre o pacote, converte cada EMF/WMF em PNG (fundo branco, no máximo 2200 px de largura), **troca as referências nos `.rels`**, garante `Extension="png"` em `[Content_Types].xml` e **transforma `w:object` em `w:pict`** (a imagem passa a ser um desenho VML que a prévia sabe ler; o `o:OLEObject` sai, porque fora do Word ele não serve para nada).
- **O original nunca é tocado:** a cópia vive em `data/derived/<stored>`, em cache por mtime + marca `{version: 2}` — mudou a origem ou a rotina, converte de novo. Some junto com o documento (exclusão, limpeza de versão, correção descartada) e é apagada no `/api/reset`.
- **Se não der (servidor fora do Windows, PowerShell bloqueado, formato estranho):** `converted: false` com motivo, e a prévia volta ao aviso da seção 23 — figura ausente explicada, com o botão de abrir o original. Nada quebra.
- **Custo medido no arquivo real:** 2,6 s na primeira abertura (989×573, PNG de 63 KB); depois é cache, sem custo. O `spawn` usa `stdio: 'ignore'` e relatório por arquivo — pipe de filho é bloqueado no ambiente isolado do agente, e assim também não depende disso.

#### 24.3 O que muda na tela

- A figura aparece **no lugar certo do documento**, no tamanho do Word (596 px de largura = 446,4 pt), dentro do fluxo da página — não é anexo no rodapé.
- Nada de nota de rodapé explicando a conversão: a figura desenhada fala por si (a nota que existia na primeira versão foi removida na revisão de textos — ver 25).
- O aviso da seção 23 continua existindo, mas virou **caminho de exceção** (só quando a conversão falha) e agora é curto: *"Uma figura deste documento não aparece nesta prévia. Abra o arquivo para ver a figura."*

#### 24.4 Decisões que ficaram registradas

- **Converter na abertura, não na importação.** A importação é o momento mais sensível (usuário esperando, arquivo em disco), e a maioria dos documentos não tem Visio. Converter sob demanda, com cache, deixa o custo só nos 1 ou 2 arquivos que precisam.
- **Cópia derivada, nunca o original.** Se a conversão sair errada, o pior caso é uma prévia feia — o arquivo do acervo continua bit a bit igual. Baixar e abrir no Word não muda nada.
- **Só Windows.** Depende do GDI+ do próprio sistema; em outro sistema o recurso simplesmente não existe (aviso volta). Não é portável e não vale a pena fingir que é.

#### 24.5 Testes (QA 4188)

- `previewcriteria.mjs`: **45 checagens**. As novas: fluxograma desenhado (SVG ≥ 400 px), tamanho de documento (596 px), **a figura vem do PNG convertido (989×573, conferido lendo o blob desenhado)**, nenhuma nota de rodapé sobre a conversão, e — com `fetch` do pedido de conversão forçado a falhar — aviso curto no topo, **o resto do documento continua desenhado** e o painel de critérios continua funcionando. Capturas: `shots/preview-07-fluxograma.png` e `shots/preview-06-sem-conversao.png`.
- Regressões no QA, todas verdes: `findingstest` (16), `correctionui` (44), `changenotes` (30), `ordertest` (12), `difftest` (28), `reviewtest` (24), `correctiontest` (65).
- **Pegadinha anotada:** `ordertest.mjs` recebe **`porta processId`** (não o PID do processo do servidor) e `reviewtest.mjs` quer a **URL completa** — passar errado dá "lista vazia" e parece defeito de ordenação.

### 25. O que é texto de teste e o que é texto de produção (2026-11-18)

Regra definida pelo Sergio antes do deploy da v2.3.1: **texto de explicação longa é ferramenta de teste, não interface**. O que ajudou a conferir o comportamento durante o desenvolvimento não deve sobrar para quem usa.

#### 25.1 A régua

- **Fica:** o que o usuário não pode descobrir sozinho na hora de decidir — consequência de uma ação, aviso de perda, exemplo no *placeholder*, atalho de teclado, e a apresentação de primeira vez (`onboarding`).
- **Sai:** explicação de como o sistema funciona, justificativa de implementação ("o original não é alterado", "a cópia é independente"), didática do tipo "abra a bancada e comece por…" quando o botão já diz isso, e repetição do que o título do bloco já informa.
- **Encurta:** consequência real que precisa aparecer — uma frase, sem "porque", sem "assim você".
- **Teste não dita texto.** Quando uma checagem depende da frase, ela passa a verificar o **sentido** (o aviso existe? diz o que falta? não virou tutorial?), não a redação exata. Caso contrário, melhorar a mensagem quebra teste sem quebrar nada.

#### 25.2 O caso que ele apontou

No painel "O que mudou" (comparação de correção), o cabeçalho já diz o que é, e o resumo já credita quem escreveu ("relato de Sergio"). A frase "*Este arquivo não guarda texto para comparar (PDF digitalizado, imagem ou planilha). O que mudou:*" explicava o mecanismo para quem só quer ler o relato.

- Antes: lead de duas frases + rodapé de três linhas no diff ("trechos copiados do texto dos dois arquivos… imagens, tabelas e formatação não entram… serve para o revisor achar o que mudou…").
- Depois: **sem lead**; sem relato, uma linha — "Quem corrigiu não descreveu o que mudou."; o diff termina nos trechos, sem nota de rodapé.

#### 25.3 O que mudou nesta rodada (32 textos, 6 arquivos)

| Onde | Antes | Depois |
|---|---|---|
| Prévia de figura ausente | "N figura(s) deste documento não aparecem na prévia. O arquivo guarda um desenho do Visio em EMF (com o arquivo do Visio embutido), um formato do Windows que o navegador não abre. No arquivo original ela aparece — o resto do texto e das tabelas está aqui." | "**Uma figura deste documento não aparece nesta prévia.** Abra o arquivo para ver a figura." + botão |
| Prévia de .docx | "Prévia montada no seu navegador a partir do arquivo original — o layout pode variar um pouco em relação ao Word, e o arquivo em si não é alterado." | "Prévia aproximada — o layout pode diferir do Word." |
| Prévia de .doc | "Prévia em texto — o formato .doc não guarda o layout para o navegador. O texto é o do documento inteiro, na ordem; imagens e tabelas não aparecem como no Word." | "Prévia em texto — este formato não guarda o layout." |
| Conversão do Visio | nota de rodapé "as figuras aparecem aqui convertidas em imagem — o arquivo original não foi alterado" | **nenhuma** (a figura desenhada fala por si) |
| Adicionar correção | "Envie a nova versão… A versão atual continua disponível para comparação — nada é apagado." | "Envie a nova versão do arquivo corrigido." |
| Renomear | "O arquivo em si não é alterado — apenas o nome que aparece no processo." | removido |
| Inativar | "…conta como verificado; as verificações ficam suspensas e podem ser retomadas ao reativar. A dispensa entra na revisão do Diogenes." | "O documento sai da fila e as verificações ficam suspensas até reativar." |
| Adicionar itens | "Cada item é uma linha desta listagem (por exemplo, um prestador)…"; "A numeração (01, 02…) é automática." | "Cada item recebe uma verificação por critério e guarda suas evidências."; dica removida |
| Ajustes → processo | "O código interno não aparece na interface; as exportações trazem a identificação legível do processo." | removido |
| Ajustes → critérios | "…além de Pendente, Conforme, Não conforme e Observação. Aparecem nas verificações de cada item." | "Resultados extras desta listagem, além dos quatro padrão." |
| Painel (início) | "3 documentos × 12 critérios = 36 verificações. Abra a bancada e comece pelo primeiro documento." | "3 documentos × 12 critérios = 36 verificações." |
| Matriz sem documentos | "Sem documentos. Depois da importação, cada arquivo aparece aqui com a coluna por critério." | "Sem documentos." |
| Apontamentos vazio | "Ao marcar uma verificação como 'Não conforme', 'Observação' ou outro estado…" | "'Não conforme', 'Observação' e os status personalizados aparecem aqui com a nota e o critério." |

Ficaram de propósito (são aviso, não tutorial): "a correção pendente será promovida a v3 e a versão atual fica arquivada"; "o critério fica em atenção; a mensagem vai para o analista"; placeholders com exemplo; dica de teclado; `onboarding`.

#### 25.4 Testes

`previewcriteria` ganhou a checagem oposta (a nota de conversão **não** deve existir), o aviso curto com link, e — o ponto que o Sergio levantou — **"sem conversão: o resto do documento continua desenhado"**: com a conversão forçada a falhar, a prévia segue mostrando o documento inteiro (texto e páginas), só a figura não aparece. `correctionui` deixou de exigir o rodapé explicativo do diff e passou a exigir que ele **não** esteja lá.

### 26. Deploy da v2.3.1 em produção (2026-11-18, executado)

- **Ordem do usuário:** "Ok, vou confiar em voce. Pode subir pra produção" (18/11 13:21), depois da validação dele na 4188 das três rodadas da v2.3.1 (previa com painel, fluxograma do Visio, textos de produção) e da regra de texto registrada em 25.
- **Backup verificado antes de tocar em nada:** `backups\2026-11-18_13-22-09\` - `db.json` de 316.541 bytes com sha256 `4BB1643E...` (o mesmo arquivo dos dois lados), **101 arquivos** de `data/files` conferidos um a um (14,03 MB, zero divergencias), `sha256.txt` com 129 linhas, mais `server.mjs.antes` e `public.antes\` (26 arquivos, todos identicos).
- **Linha de base da produção (antes do deploy):** rev **1719**, 1 colecao, **5 processos**, 13 criterios no catalogo, 101 arquivos.
- **O que entrou:** fast-forward `master` <- `fase-a` (`bc9976c` -> `564fcae`), 47 arquivos: `server.mjs` (+275 linhas: rota `/derived/`, `POST /api/preview/derive`, conversao com cache), 10 arquivos do cliente (`api, app, preview, views/{checks, correction, dashboard, findings, settings}`, `app.css`), 2 scripts novos (`emf2png.ps1`, `previewcriteria.mjs`), `changenotes.mjs`, `PROJECT_MEMORY.md` e capturas. **Nenhum arquivo de `data/`** (conferido no diff; `data/` e ignorado pelo git desde a v1).
- **Publicacao sem parada:** os estaticos sao servidos do disco sem cache, entao o merge ja colocou o cliente novo no ar (`/js/preview.js` respondendo com a chamada `preview/derive` e com o aviso curto) enquanto o servidor em memoria ainda respondia `2.3.0`.
- **Reinicio (precisa de administrador):** o servidor roda como SYSTEM na sessao 0. `Start-Process -Verb RunAs -Wait` chamando `scripts\servidor.ps1 -Acao reiniciar`; a janela do UAC ficou aberta por ~11 min ate o Sergio clicar em **Sim**. Log: `backups\deploy-v2.3.1-reinicio.log` -> "Tarefa 'SCAD Servidor' parada" / "Servidor parado: a porta esta livre" / "No ar: v2.3.1 na porta 4177". **PID 15988 -> 29832**; tarefa `Running`, gatilho Boot, conta SISTEMA, reinicio automatico.
- **Conferencia de dados (identica a linha de base):** `db.json` **byte a byte igual** ao backup (sha256 `4BB1643E...`, rev 1719) **depois** de abrir a previa, trocar paineis e rodar dois testes de UI; 101 arquivos; 1 colecao, 5 processos, 13 criterios.
- **Conversao do Visio provada nos dados reais:** `POST /api/preview/derive` em `doc_32a0f8a526.docx` (RP 02 - Realizacao de Demanda) respondeu `{"converted":true,"figures":1}` em **2.494 ms** na primeira vez e **29 ms** com cache; `GET /derived/doc_32a0f8a526.docx` devolveu 200 com 162.578 bytes, **`word/media/image3.png` no lugar do EMF** e **zero** `<w:object>` no `document.xml`. Caminhos de excecao conferidos: docx sem desenho -> "este documento nao tem desenho para converter"; PDF -> "so converto .docx"; inexistente -> 404 "Arquivo nao encontrado.".
- **O risco anotado em 24 foi resolvido na pratica:** a conversao por GDI+ **funciona tambem** no servico rodando como SYSTEM na sessao 0 (2,5 s para uma figura). Se falhasse, o pior caso continuaria sendo o aviso curto, nunca arquivo quebrado.
- **Previa conferida na producao, so leitura** (Edge headless, 13 checagens, TUDO OK): documento desenhado, texto presente, "FLUXOGRAMA" no texto, **figura desenhada a partir do PNG convertido** (SVG de 595 px com `image href=blob:`), nenhum aviso de figura ausente, nenhuma nota de rodape sobre conversao, painel de criterios a direita listando os criterios, zero excecao de JavaScript. Captura: `backups\2026-11-18_13-22-09\prod-01-previa-rp.png`.
- **Testes de leitura rodados na propria producao:** `ordertest.mjs` (12) e `findingstest.mjs` (16), ambos **TUDO OK**.
- **Rollback:** `git checkout v2.3.0` no clone de producao (ou `git revert`), `Copy-Item` do `db.json` e de `files\` do backup **se** algo tiver sido perdido, e reiniciar pelo mesmo caminho (atalho "SCAD - servidor (administrador)"). O codigo v2.3.0 preserva campos desconhecidos, entao voltar a versao nao estraga banco ja tocado pela v2.3.1. A pasta `data\derived\` e so cache: pode ser apagada sem consequencia.
- **Pendente:** `git push` (master, fase-a e a tag `v2.3.1`) e a conferencia do iPad no endereco atual da rede local.

### 27. Deploy da v2.4.0 em produção — módulo Gestão de Terceiros (2026-11-28, executado)

- **Ordem do usuário:** "Ok, parei o servidor manualmente, pode fazer o deploy" (28/11 14:52), depois de aprovar no QA (4188) as rodadas 6 a 9. É o **primeiro deploy do módulo**: produção não tinha nenhum arquivo dele.
- **Escopo:** o módulo inteiro (processos de validade, empresas, catálogo de requisitos, documentos com validade/atualização/retenção/descarte, vencimentos, cobrança, trilha e planilha) + o que saiu da análise crítica independente: faixa como eixo único de contagem com "em cobrança" como atributo (B1), os 4 filtros do Painel que batem com a lista, a cobrança como 7ª célula da régua, campos de formulário a 16px no iPad, trilha sem jargão (`situação: Vigente → Em cobrança`), telefone/WhatsApp por empresa e a célula "Em aberto".
- **Backup pré-deploy verificado:** `backups\2026-11-28_14-54-32\` — `db.json` com sha256 `95757C80EC7D27CE493AC4EAA9752D6D15DDF86701F5E0144539463A9C819A28` (352 KB), os **101 arquivos** de `data/files` conferidos por hash (14.709.297 bytes, `sha256.txt` com 101 linhas), mais `server.mjs.antes`, `public.antes\` e `LINHA-DE-BASE.txt`.
- **Linha de base da produção (antes):** rev **1732**, 1 coleção, **5 processos**, 112 documentos, 499 verificações, 101 arquivos.
- **Código:** `master` `d0b60ab` → **`928b268`** por `--ff-only` de `fase-a` (commits `57f4fbf`, `360e829` e `928b268`) — **17 arquivos**, 10.992 inserções, **nada de `data/`**; tag **`v2.4.0`**. Descoberta operacional desta rodada: `scad/` e `scad-v2/` são **worktrees do mesmo repositório** (`git worktree list`: `scad` = `master`, `scad-v2` = `fase-a`), então o merge roda **na pasta de produção** — não há fetch/clone a fazer entre elas.
- **Publicação:** `master`, `fase-a` e a tag `v2.4.0` no `origin` (`github.com/Caiosad10/SCAD.git`), todos em `928b268`.
- **Conferência pós-deploy:** `/api/health` com `version: 2.4.0`, `schemaVersion: 2`, porta 4177; **rev 1732** (a mesma), 1 coleção, 5 processos, **112 documentos, 499 verificações** (nc 63 · obs 82 · ok 129 · pendente 225), 101 arquivos e **`db.json` byte a byte igual ao backup** (sha256 inalterado depois de navegar por todas as telas) — prova de que nada foi reescrito. Perfis: **3** (Sergio, Diogenes e o novo **Gestão de Terceiros**, acrescentado pelo `normalizeState` sem tocar nos existentes). O módulo nasce **vazio** (`/api/validity/state` → 0 processos), como deve: o demo do QA não viaja.
- **Verificação de interface em produção:** o seletor de perfis mostra os 3 cartões; `#/terceiros` abre em "0 processos · 0 empresas · 0 documentos · 0 requisitos no vocabulário" com o botão "Novo processo"; console sem erro (`_critica-terceiros\shots\99-producao-perfis.png` e `100-producao-modulo-vazio.png`).
- **Reinício (precisa de administrador) — e um problema da tarefa que ficou aberto:** `Start-ScheduledTask` como usuário comum dá **Acesso negado**, e o `servidor.ps1 -Acao iniciar` (que eleva) disparou a tarefa, mas ela **não escreveu nada em `logs\servidor.log`** (última escrita 18/11 13:55) e a API não respondeu nos 12 s do script. Os arquivos do serviço estão intactos (`scripts\servico-scad.cmd`, `scripts\servico.env.cmd` com `NODE_EXE=C:\Program Files\nodejs\node.exe` e `PORT=4177`) e **o código novo boota normalmente**: subido à mão (`node server.mjs 4177`, PID 44976) a produção está no ar em v2.4.0. **Contorno imediato:** para a produção não ficar fora do ar, o agente subiu o servidor à mão (`node server.mjs 4177`, PID 44976, usuário comum) — o que também provou que o código novo boota normalmente.

  **Resolvido no mesmo dia (28/11 15:19):** o Sergio rodou o atalho elevado → **[1] Instalar/atualizar a tarefa e subir** e o servidor voltou ao estado documentado. Conferido: porta 4177 com **PID 39672, sessão 0, processo filho de `cmd.exe`** (a árvore da tarefa), `logs\servidor.log` escrito às **15:19:18** com o banner `v2.4.0 · schema 2` — prova de que o wrapper rodou, porque antes ele não escrevia nada —, `/api/health` = **v2.4.0** com uptime novo, e o `servidor.ps1` reportando "Tarefa do Windows : SIM" e "sessão 0 | SYSTEM". Dados intactos no mesmo instante: `db.json` com o **mesmo sha256**, 101 arquivos, rev 1732, 112 documentos, 499 verificações. O processo manual (44976) foi encerrado pelo próprio [1].

  **Lição para a próxima vez:** quando a tarefa não sobe, o sinal decisivo é o **silêncio em `logs\servidor.log`** (o wrapper escreve nele antes de chamar o node); e `-Acao instalar` — que re-registra a tarefa com `-Force` — limpa instância presa ou ACL estragada, que foi o caso aqui.
- **Rollback:** `git checkout v2.3.1` na pasta de produção (ou `git revert`), `Copy-Item` do `db.json` e de `files\` do backup **se** algo tiver sido perdido, e reiniciar pelo atalho. O código novo preserva campos desconhecidos. `data\derived\` é só cache.
- **Pendente:** (1) a validação do módulo no iPad físico pelo Sergio; (2) os modelos de catálogo (v2.5.0) e as ideias registradas no quadro.
