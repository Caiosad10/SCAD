/**
 * Telas do módulo **Gestão de Terceiros** (controle de validade) — revisão 3.
 *
 * Renderização pura: recebe o payload de `GET /api/validity/state` e devolve
 * HTML. Quem guarda o estado, carrega os dados e executa as ações é
 * `../validity.js` — aqui não existe `fetch` nem estado global.
 *
 * Estrutura da revisão 3 (as abas são as de `routes.js`):
 *   `#/terceiros`                       → lista de processos (uma tela, um assunto);
 *   `#/terceiros/<pid>/painel`          → contadores-filtro, seletor de pendências,
 *                                         a **matriz empresa × requisito** e o que vence;
 *   `#/terceiros/<pid>/empresas`        → **lista de linhas** (uma por empresa);
 *   `#/terceiros/<pid>/empresas/<cid>`  → a ficha da empresa;
 *   `#/terceiros/<pid>/vencimentos`     → **lista filtrada de documentos** (faixa,
 *                                         empresa, requisito e busca) — é onde se
 *                                         trabalha em cima do que vence;
 *   `#/terceiros/<pid>/ajustes`         → dados do processo, faixas de alerta,
 *                                         vocabulário de requisitos e exportar CSV.
 *
 * Densidade — a régua que continua valendo:
 *   - **uma tela, um assunto**: a ficha não carrega a lista, a lista não carrega
 *     o catálogo;
 *   - contadores são **células dentro de um cartão**, não sete cartões;
 *   - o secundário (atualização, retenção, descarte) fica atrás de um clique
 *     (`<details>` no cartão do documento), não aberto na lista;
 *   - a matriz e a lista de empresas reusam a linguagem do painel documental
 *     (`.matrix*` e a espinha `.doclist`/`.docrow`), sem inventar outra.
 *
 * O cabeçalho de contexto (nome do ambiente + nome do processo + voltar) vem do
 * masthead do app — por isso nenhuma aba repete título grande de página.
 *
 * Os campos calculados (`diasRestantes`, `faixa`, `status`, `pendenteAnexo`,
 * `descarteEm`, `stats`) vêm do servidor e são usados como estão: o frontend
 * não recalcula faixa nem vencimento.
 */
import { esc, plural, fmtInt, fmtDate, relTime, stamp, emptyState } from '../ui.js';
import { icon, statusMark } from '../icons.js';
import { filtrosDoVencimento, hashVencimentos } from '../routes.js';
import { previaDoArquivo } from '../preview.js';

/** As sete faixas, na ordem em que o setor lê: do mais grave ao mais brando. */
// As **seis faixas** de vencimento, do mais grave ao mais brando — o eixo de
// contagem. "Em cobrança" saiu daqui na rodada 6: é atributo do documento
// (`emCobranca`), mostrado como selo, e não uma faixa que compete com "Vencido".
const FAIXAS = [
  'vencido',
  'emergencia',
  'urgencia',
  'atencao',
  'regular',
  'sem_vencimento',
];

/**
 * Régua de alerta padrão, em dias — só o ponto de partida. Cada processo pode
 * ter a sua (`process.limites`, configurada no Ajustes) e é ela que o servidor
 * usa para calcular `faixa`/`status`: o frontend nunca recalcula vencimento,
 * apenas escreve o número certo no rótulo.
 */
const LIMITES_PADRAO = { emergencia: 30, urgencia: 60, atencao: 90 };

const FAIXA_INFO = {
  vencido: { label: 'Vencido', tone: 'nc', stampTone: 'nc', mark: 'nc' },
  emergencia: { label: 'Emergência', tone: 'nc', stampTone: 'nc', mark: 'nc' },
  urgencia: { label: 'Urgência', tone: 'obs', stampTone: 'obs', mark: 'obs' },
  atencao: { label: 'Atenção', tone: 'obs', stampTone: 'obs', mark: 'pending' },
  regular: { label: 'Regular', tone: 'ok', stampTone: 'ok', mark: 'ok' },
  sem_vencimento: { label: 'Sem vencimento', tone: 'docs', stampTone: 'na', mark: 'na' },
  em_cobranca: { label: 'Em cobrança', tone: 'docs', stampTone: 'custom', mark: 'custom' },
};

const faixaInfo = (key) => FAIXA_INFO[key] || FAIXA_INFO.sem_vencimento;

/** Limites do processo, com o padrão no lugar do que faltar. */
const limitesDoProcesso = (process) => ({ ...LIMITES_PADRAO, ...(process?.limites || {}) });

/**
 * A explicação de cada faixa ("vence em até N dias") sai da **régua deste
 * processo**: com a régua configurada em 45/75/105, dizer 30/60/90 seria mentira
 * — e era exatamente o que a revisão 3 corrigia.
 */
function faixaSub(key, limites = LIMITES_PADRAO) {
  const l = { ...LIMITES_PADRAO, ...(limites || {}) };
  const subs = {
    vencido: 'o prazo já passou',
    emergencia: `vence em até ${l.emergencia} dias`,
    urgencia: `vence em até ${l.urgencia} dias`,
    atencao: `vence em até ${l.atencao} dias`,
    regular: `acima de ${l.atencao} dias`,
    sem_vencimento: 'sem data informada',
    em_cobranca: 'cobrança registrada',
  };
  return subs[key] || '';
}


/**
 * Faixa do documento — **o único eixo de contagem** (rodada 6).
 *
 * Antes isto era `doc?.status || doc?.faixa`, e o servidor devolvia em `status`
 * a faixa trocada por "em cobrança" quando havia cobrança registrada: um contrato
 * vencido e cobrado saía de "Vencido" e ia para "Em cobrança" — no selo, na
 * linha, no filtro, na contagem e no CSV. A cobrança virou atributo
 * (`doc.emCobranca`) e é mostrada como selo à parte.
 */
export const faixaDoDoc = (doc) => doc?.faixa || 'sem_vencimento';

/** Selo da faixa — mesma família visual dos selos do resto do SCAD. */
function faixaStamp(key, label = null) {
  const info = faixaInfo(key);
  return (
    `<span class="stamp stamp--${info.stampTone}">` +
    `${statusMark(info.mark, 11)}${esc(label || info.label)}</span>`
  );
}

/* ------------------------------------------------- endereços do módulo */

/** Ficha da empresa dentro do processo — o mesmo endereço que a lista usa. */
function fichaHref(processId, companyId) {
  return `#/terceiros/${encodeURIComponent(processId)}/empresas/${encodeURIComponent(companyId)}`;
}

/**
 * Aba Vencimentos já recortada. O endereço é o canônico de `routes.js`
 * (`hashVencimentos`): faixa no terceiro segmento e empresa/requisito/busca na
 * query do hash — assim o recorte inteiro sobrevive ao `parseRoute`, que
 * reescreve o endereço pelo canônico, e continua copiável.
 */
function vencimentosHref(processId, filtros = {}) {
  const alvo = typeof filtros === 'string' ? { faixa: filtros } : filtros || {};
  return hashVencimentos(processId, alvo);
}

/* ------------------------------ empresas e requisitos (lista do Painel) */

/* A matriz empresa × requisito que vivia aqui foi substituída por
   `listaDeRequisitos`: com 11 requisitos ela virava rolagem lateral num
   tablet, e o usuário reprovou. `colunasDaMatriz` continua em uso (o filtro de
   requisito em Vencimentos) e `docDoPar` segue sendo o "documento mais urgente
   do par empresa × requisito". */

/** Dias restantes para ordenar: sem data vai para o fim, como no servidor. */
const diasDoDoc = (doc) =>
  doc?.diasRestantes === null || doc?.diasRestantes === undefined ? 99999 : Number(doc.diasRestantes);

/**
 * Colunas da matriz: os requisitos que alguma empresa do processo usa, na ordem
 * do vocabulário (o servidor já manda ordenado por `order`). Requisito que saiu
 * do vocabulário mas segue no catálogo de alguém entra no fim — a coluna existe
 * porque o dado existe.
 */
function colunasDaMatriz(companies, requirements) {
  const usados = new Set();
  for (const company of companies || []) {
    for (const id of company.requirementIds || []) usados.add(id);
  }
  const colunas = (requirements || []).filter((req) => usados.has(req.id));
  const conhecidos = new Set(colunas.map((req) => req.id));
  for (const id of usados) {
    if (!conhecidos.has(id)) colunas.push({ id, label: 'Requisito removido do vocabulário', hint: '' });
  }
  return colunas;
}

/**
 * Documento que a célula mostra quando o par empresa × requisito tem mais de um:
 * o mais urgente (menos dias restantes), como a ficha e a lista de críticos.
 */
function docDoPar(docs, companyId, requirementId) {
  const meus = (docs || []).filter((doc) => doc.companyId === companyId && doc.requirementId === requirementId);
  if (!meus.length) return null;
  return meus
    .slice()
    .sort((a, b) => (diasDoDoc(a) !== diasDoDoc(b) ? diasDoDoc(a) - diasDoDoc(b) : String(a.name).localeCompare(String(b.name), 'pt-BR')))[0];
}

/**
 * Painel — **lista de empresas que abre no lugar**, no lugar da matriz.
 *
 * A linha fechada traz só o essencial — número, empresa e os selos das faixas.
 * Ao clicar, abre ali mesmo as etiquetas de requisito (cheia = a empresa tem o
 * documento, tracejada = falta entregar) e, acima delas, a confirmação de
 * quantidade (`7 de 12 entregues · 5 faltando · 2 sem arquivo`). Sem rolagem
 * lateral e com a mesma informação que a matriz dava — quais requisitos a
 * empresa precisa, quais tem e quais faltam.
 */
function listaDeRequisitos(data) {
  const companies = data?.companies || [];
  const processId = data?.process?.id || '';
  if (!companies.length) {
    return (
      `<div class="validity-panel__empty">` +
      `<p>Nenhuma empresa neste processo de validade.</p>` +
      `<a class="btn btn--primary btn--sm" href="#/terceiros/${encodeURIComponent(
        processId
      )}/empresas">${icon('plus', 14)} Cadastrar a primeira</a></div>`
    );
  }
  return (
    `<ul class="validity-reqlist">` +
    companies.map((company, index) => linhaDeRequisitos(company, data, index)).join('') +
    `</ul>`
  );
}

/** Uma empresa da lista do Painel: nome e selos à mostra, requisitos e a confirmação de quantidade atrás de um clique. */
function linhaDeRequisitos(company, data, index) {
  const processId = data?.process?.id || '';
  const docs = data?.docs || [];
  const reqById = new Map((data?.requirements || []).map((req) => [req.id, req]));
  const catalogo = (company.requirementIds || []).map(
    (id) => reqById.get(id) || { id, label: 'Requisito removido do vocabulário' }
  );
  const stats = company.stats || {};
  const faixas = stats.faixas || {};
  const selos = FAIXAS.filter((key) => faixas[key]).map((key) =>
    faixaStamp(key, `${faixaInfo(key).label} ${faixas[key]}`)
  );
  // "Em cobrança" é atributo, não faixa: entra como selo à parte, do lado dos
  // selos de faixa (revisão de 27/11 — a linha não dizia nada sobre cobrança).
  if (stats.emCobranca) selos.push(stamp('custom', { label: `Em cobrança ${stats.emCobranca}` }));
  const comDoc = catalogo.filter((req) => docDoPar(docs, company.id, req.id)).length;
  const faltando = catalogo.length - comDoc;
  // A confirmação de quantidade **não fica na linha fechada**: ela descreve o que
  // está lá dentro (quantos requisitos estão atendidos de todos, quantos faltam,
  // quantos documentos estão sem arquivo). Fechada, a linha fica só com o
  // essencial — número, nome e os selos das faixas.
  const confirmacao = [
    catalogo.length ? `${comDoc} de ${catalogo.length} entregues` : '',
    catalogo.length ? (faltando ? `${faltando} faltando` : 'nada faltando') : '',
    stats.pendentesAnexo ? `${fmtInt(stats.pendentesAnexo)} sem arquivo` : '',
  ].filter(Boolean);
  const chips = catalogo
    .map((req) => chipDeRequisito(req, docDoPar(docs, company.id, req.id), company))
    .join('');
  return (
    `<li class="validity-reqline" data-company="${esc(company.id)}">` +
    `<details class="validity-reqline__box">` +
    `<summary class="validity-reqline__head">` +
    `<span class="docrow__index">${String(index + 1).padStart(2, '0')}</span>` +
    `<span class="validity-reqline__copy">` +
    `<span class="validity-reqline__name">${esc(company.name)}</span>` +
    `</span>` +
    `<span class="validity-reqline__selos">${
      selos.length ? selos.join('') : `<span class="stamp stamp--quiet">Sem documentos</span>`
    }</span>` +
    `<span class="validity-reqline__go" aria-hidden="true">${icon('chevronRight', 15)}</span>` +
    `</summary>` +
    // O invólucro existe para o abrir/fechar poder animar a altura de verdade
    // (`montarLinhasExpansivas`, no controlador): `<details>` sozinho mostra o
    // conteúdo de uma vez.
    `<div class="validity-reqline__body">` +
    (confirmacao.length
      ? `<p class="validity-reqline__resumo">` +
        confirmacao.map((texto) => `<span>${esc(texto)}</span>`).join('<i aria-hidden="true">·</i>') +
        `</p>`
      : '') +
    (catalogo.length
      ? `<ul class="validity-reqline__chips">${chips}</ul>`
      : `<p class="validity-reqline__vazio">Nenhum requisito no catálogo desta empresa.</p>`) +
    `<a class="btn btn--sm btn--secondary validity-reqline__ficha" href="${fichaHref(
      processId,
      company.id
    )}">${icon('arrowRight', 14)} Abrir a ficha da empresa</a>` +
    `</div>` +
    `</details></li>`
  );
}

/**
 * Etiqueta de requisito da empresa. Três tons:
 *   `is-falta`   — preciso entregar (sem documento);
 *   `is-alerta`  — tenho, mas está vencido, na emergência/urgência ou em cobrança;
 *   `is-atencao` — tenho, vence em até 90 dias;
 *   `is-ok`      — tenho e está regular (ou sem vencimento informado).
 */
function chipDeRequisito(requisito, doc, company) {
  const rotulo = esc(requisito.label || 'Requisito');
  if (!doc) {
    return (
      `<li class="chip validity-reqline__chip is-falta" ` +
      `title="Falta entregar ${rotulo} em ${esc(company.name)}">${rotulo}</li>`
    );
  }
  const key = faixaDoDoc(doc);
  const tom = ['vencido', 'emergencia', 'urgencia'].includes(key)
    ? 'alerta'
    : key === 'atencao'
      ? 'atencao'
      : 'ok';
  return (
    `<li class="chip validity-reqline__chip is-${tom}" ` +
    // O tom é o da faixa; a cobrança entra no rótulo de contexto (rodada 6).
    `title="${rotulo}: ${esc(faixaInfo(key).label)} (${esc(diasTexto(doc))}) — ${esc(doc.name)}${
      doc.emCobranca ? ' · em cobrança' : ''
    }">${rotulo}</li>`
  );
}

/* ------------------------------------------------------------------ datas */

const DATA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * `validade` e `descarteEm` são datas puras ("2026-11-19"). Passar isso por
 * `new Date()` interpreta como meia-noite UTC e, em Manaus (UTC-4), mostra o dia
 * anterior — por isso a data pura é formatada por texto.
 */
export function dataBR(valor) {
  const m = DATA_ISO.exec(String(valor || ''));
  if (!m) return valor ? fmtDate(valor) : '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function pluralMes(n) {
  if (n === null || n === undefined || !Number(n)) return 'não definida';
  return n === 1 ? '1 mês' : `${fmtInt(n)} meses`;
}

export function diasTexto(doc) {
  if (!doc?.hasValidity || doc.diasRestantes === null || doc.diasRestantes === undefined) {
    return 'sem vencimento informado';
  }
  const dias = Number(doc.diasRestantes);
  if (dias < 0) return `venceu há ${plural(-dias, 'dia', 'dias')}`;
  if (dias === 0) return 'vence hoje';
  if (dias === 1) return 'vence amanhã';
  return `vence em ${plural(dias, 'dia', 'dias')}`;
}

/* --------------------------------------------------------- periodicidade */

/**
 * Periodicidade como vocabulário fechado, e não como número solto: os três
 * primeiros prazos são **em dias** (o servidor tem `atualizacaoDias` /
 * `validityDays` para eles) e os demais **em meses** (`atualizacaoMeses` /
 * `validityMonths`). "Indeterminada" é a ausência de prazo e "outro" mantém o
 * campo numérico livre em meses.
 */
export const PERIODICIDADES = [
  { valor: 'dias:1', label: 'Diária (1 dia)' },
  { valor: 'dias:7', label: 'Semanal (7 dias)' },
  { valor: 'dias:15', label: 'Quinzenal (15 dias)' },
  { valor: 'meses:1', label: 'Mensal (1 mês)' },
  { valor: 'meses:2', label: 'Bimestral (2 meses)' },
  { valor: 'meses:3', label: 'Trimestral (3 meses)' },
  { valor: 'meses:6', label: 'Semestral (6 meses)' },
  { valor: 'meses:12', label: 'Anual (12 meses)' },
  { valor: 'meses:24', label: 'Bienal (24 meses)' },
  { valor: 'meses:36', label: 'Trienal (36 meses)' },
  { valor: 'meses:60', label: 'Quinquenal (60 meses)' },
  { valor: 'indeterminada', label: 'Indeterminada (sem prazo)' },
  { valor: 'outro', label: 'Outro prazo em meses' },
];

const OPCAO_POR_VALOR = new Map(PERIODICIDADES.map((item) => [item.valor, item]));

/**
 * Opção do select → os dois campos que o servidor aceita. É aqui que a decisão
 * "dias ou meses" acontece, em um lugar só (o formulário de documento e o de
 * requisito usam a mesma função).
 */
export function prazoDaOpcao(valor, mesesLivres = null) {
  const texto = String(valor || '');
  if (texto === 'outro') return { dias: null, meses: Number(mesesLivres) || null };
  if (!texto || texto === 'indeterminada') return { dias: null, meses: null };
  const numero = Number(String(texto).split(':')[1]) || null;
  if (texto.startsWith('dias:')) return { dias: numero, meses: null };
  if (texto.startsWith('meses:')) return { dias: null, meses: numero };
  return { dias: null, meses: null };
}

/** Os dois campos gravados → a opção que o select mostra. */
export function valorDaPeriodicidade({ dias = null, meses = null } = {}) {
  const d = Number(dias) || null;
  const m = Number(meses) || null;
  if (d) return `dias:${d}`;
  if (m) return `meses:${m}`;
  return 'indeterminada';
}

/** "7 dias" · "12 meses" · "sem prazo definido" — o texto da planilha e da lista. */
export function prazoTexto(dias, meses) {
  const d = Number(dias) || null;
  const m = Number(meses) || null;
  if (d) return plural(d, 'dia', 'dias');
  if (m) return pluralMes(m);
  return 'sem prazo definido';
}

/**
 * `<option>`s do select de periodicidade. Prazo gravado fora da lista (18 meses,
 * digamos, vindo de "outro" ou de um backup) ganha a sua própria linha: o select
 * nunca mente sobre o que está gravado.
 */
export function opcoesPeriodicidade({ dias = null, meses = null } = {}) {
  const atual = valorDaPeriodicidade({ dias, meses });
  const fora = !OPCAO_POR_VALOR.has(atual);
  const numero = Number(String(atual).split(':')[1]) || null;
  const extras = fora
    ? [
        {
          valor: atual,
          label: String(atual).startsWith('dias:')
            ? `A cada ${plural(numero, 'dia', 'dias')}`
            : `A cada ${pluralMes(numero)}`,
        },
      ]
    : [];
  return [...PERIODICIDADES, ...extras]
    .map(
      (opcao) =>
        `<option value="${esc(opcao.valor)}"${opcao.valor === atual ? ' selected' : ''}>${esc(
          opcao.label
        )}</option>`
    )
    .join('');
}

/**
 * Campo de periodicidade: o select e o número livre de meses, que só aparece em
 * "Outro prazo em meses" (o `wirePeriodicidade` do `validity.js` liga os dois).
 */
export function campoPeriodicidade({ id, mesesId, label, dias = null, meses = null, dica = '' }) {
  return (
    `<div class="field"><label for="${id}">${esc(label)}</label>` +
    `<select id="${id}" data-periodicidade>${opcoesPeriodicidade({ dias, meses })}</select>` +
    `<p class="field__hint">${esc(
      dica || 'Diária, semanal e quinzenal contam em dias; as demais, em meses.'
    )}</p></div>` +
    `<div class="field" data-periodo-outro${valorDaPeriodicidade({ dias, meses }) === 'outro' ? '' : ' hidden'}>` +
    `<label for="${mesesId}">Prazo em meses</label>` +
    `<input id="${mesesId}" type="number" min="1" max="1200" inputmode="numeric" ` +
    `value="${esc(meses ? String(meses) : '')}" placeholder="ex.: 18">` +
    `</div>`
  );
}

/* --------------------------------------------------------------- pedaços */

function head({ title, meta = '', action = '' }) {
  return (
    `<div class="section-head"><h2 class="section-head__title">${esc(title)}</h2>` +
    (action || (meta ? `<span class="section-head__meta">${meta}</span>` : '')) +
    `</div>`
  );
}

const secoes = (...partes) => `<div class="page page--validity">${partes.join('')}</div>`;

/**
 * A definição de "críticos", num lugar só (rodada 6). O laudo crítico apontou o
 * número sem legenda: aqui ele fica escrito na tela e no `title` da célula.
 */
const LEGENDA_CRITICOS =
  'Documentos vencidos, em emergência ou em urgência — as três faixas que pedem ação hoje';

/* ------------------------------------------------ tela 0: lista de processos */

function processCard(process) {
  const stats = process.stats || {};
  // "Críticos" tinha três definições diferentes no módulo (rodada 6). Agora é
  // uma só — vencido + emergência + urgência —, a mesma do `stats.criticos` por
  // empresa e do primeiro bloco da lista do Painel; a regra está escrita no pé
  // desta tela (LEGENDA_CRITICOS), porque número sem definição vira decorativo.
  const cells = [
    { label: 'empresas', value: stats.companies || 0 },
    { label: 'documentos', value: stats.docs || 0 },
    { label: 'críticos', value: stats.criticos || 0, risk: true, title: LEGENDA_CRITICOS },
    { label: 'pendências', value: stats.pendencias || 0, title: 'Requisito do catálogo sem documento + documento sem arquivo' },
  ];
  return (
    `<a class="card validity-process" href="#/terceiros/${encodeURIComponent(process.id)}/painel">` +
    `<span class="validity-process__head">` +
    `<span class="eyebrow eyebrow--bare">Processo de validade</span>` +
    `<span class="validity-process__go" aria-hidden="true">${icon('arrowRight', 15)}</span>` +
    `</span>` +
    `<span class="validity-process__name">${esc(process.name)}</span>` +
    (process.description ? `<span class="validity-process__desc">${esc(process.description)}</span>` : '') +
    `<span class="validity-process__stats">` +
    cells
      .map(
        (cell) =>
          `<span class="validity-process__stat${cell.risk && cell.value ? ' is-risk' : ''}"${
            cell.title ? ` title="${esc(cell.title)}"` : ''
          }>` +
          `<b>${fmtInt(cell.value)}</b><em>${esc(cell.label)}</em></span>`
      )
      .join('') +
    `</span>` +
    `</a>`
  );
}

export function renderValidityProcesses(data) {
  const processes = data?.processes || [];
  const counts = data?.counts || {};
  const total = {
    companies: processes.reduce((t, p) => t + (p.stats?.companies || 0), 0),
    docs: processes.reduce((t, p) => t + (p.stats?.docs || 0), 0),
  };

  const cabeca =
    `<div class="page__head">` +
    `<div class="page__head-copy"><p class="eyebrow">Setor</p>` +
    `<h2 class="page__title">Gestão de Terceiros</h2>` +
    `<p class="page__sub">` +
    `<span>${plural(processes.length, 'processo', 'processos')}</span>` +
    `<span aria-hidden="true">·</span><span>${plural(total.companies, 'empresa', 'empresas')}</span>` +
    `<span aria-hidden="true">·</span><span>${plural(total.docs, 'documento', 'documentos')}</span>` +
    `<span aria-hidden="true">·</span><span>${plural(counts.requisitos || 0, 'requisito no vocabulário', 'requisitos no vocabulário')}</span>` +
    `</p></div>` +
    `<div class="page__actions">` +
    `<button type="button" class="btn btn--primary" data-action="validity-new-process">${icon('plus', 16)} Novo processo</button>` +
    `</div></div>`;

  if (!processes.length) {
    return secoes(
      cabeca,
      emptyState({
        iconName: 'clock',
        title: 'Nenhum processo de validade',
        text: 'Um processo reúne as empresas de um mesmo trabalho — por exemplo, os prestadores com contrato vigente em 2026.',
        action: `<button type="button" class="btn btn--primary" data-action="validity-new-process">${icon(
          'plus',
          16
        )} Novo processo</button>`,
      })
    );
  }

  return secoes(
    cabeca,
    `<div class="validity-processes">${processes.map(processCard).join('')}</div>`,
    `<p class="validity-foot">${icon('info', 13)} Críticos = ${esc(LEGENDA_CRITICOS.toLowerCase())}. ` +
      `Pendências = requisito do catálogo sem documento + documento sem arquivo.</p>`
  );
}

/* ---------------------------------------------------- tela 1: painel (aba) */

/**
 * Linha do que vence. O endereço continua sendo o da ficha da empresa, mas a
 * linha leva a **chave do requisito** escolhido: quem clica cai na ficha já com
 * aquele documento aberto na coluna da direita, não no primeiro da lista.
 */
function criticoRow(doc, processId, reqKey) {
  const key = faixaDoDoc(doc);
  const destino = doc.companyId
    ? `#/terceiros/${encodeURIComponent(processId)}/empresas/${encodeURIComponent(doc.companyId)}`
    : '#/terceiros';
  return (
    `<a class="validity-critico" href="${destino}" data-action="validity-open-req" ` +
    `data-req="${esc(reqKey)}">` +
    `<span class="validity-critico__stamp">${faixaStamp(key)}${
      doc.emCobranca ? stamp('custom', { label: 'Em cobrança' }) : ''
    }</span>` +
    `<span class="validity-critico__copy">` +
    `<span class="validity-critico__name">${esc(doc.name)}</span>` +
    `<span class="validity-critico__meta">` +
    `${esc(doc.companyName || '')}<i aria-hidden="true">·</i>` +
    `validade ${esc(dataBR(doc.validade))}<i aria-hidden="true">·</i>` +
    `${esc(diasTexto(doc))}` +
    (doc.pendenteAnexo ? `<i aria-hidden="true">·</i>sem arquivo` : '') +
    `</span></span>` +
    `<span class="validity-critico__go" aria-hidden="true">${icon('chevronRight', 15)}</span>` +
    `</a>`
  );
}

/**
 * Modos do seletor do Painel: a união primeiro, cada natureza depois. As três
 * naturezas **particionam** a união (cada linha tem exatamente uma), então a soma
 * das células fecha com o total — que era a incoerência apontada na revisão de
 * 27/11: a célula dizia 15 ("falta entregar + falta anexar") e abria uma lista
 * de 20, porque a lista sempre foi a união com o que está vencendo.
 */
const MODOS_PENDENCIA = ['tudo', 'vencendo', 'entregar', 'anexar'];

/**
 * "Falta entregar" é **empresa × requisito sem documento** — não existe
 * documento para listar, então a linha nasce do catálogo da empresa
 * (`stats.faltandoIds`, que o servidor já calcula).
 */
function pendenciasDeEntrega(companies, reqById) {
  const linhas = [];
  for (const company of companies || []) {
    for (const id of company.stats?.faltandoIds || []) {
      linhas.push({
        company,
        requisito: reqById.get(id) || { id, label: 'Requisito removido do vocabulário' },
      });
    }
  }
  return linhas;
}

/** Linha de "falta entregar": leva para a ficha da empresa já no requisito que falta. */
function faltaRow({ company, requisito }, processId) {
  return (
    `<a class="validity-critico validity-critico--falta" href="${fichaHref(processId, company.id)}" ` +
    `data-action="validity-open-req" data-req="${esc(requisito.id)}">` +
    `<span class="validity-critico__stamp">${stamp('pending', { label: 'Falta entregar' })}</span>` +
    `<span class="validity-critico__copy">` +
    `<span class="validity-critico__name">${esc(requisito.label)}</span>` +
    `<span class="validity-critico__meta">` +
    `${esc(company.name)}<i aria-hidden="true">·</i>requisito do catálogo sem documento cadastrado` +
    `</span></span>` +
    `<span class="validity-critico__go" aria-hidden="true">${icon('chevronRight', 15)}</span>` +
    `</a>`
  );
}

export function renderValidityPanel(data, options = {}) {
  const counts = data?.counts || {};
  const process = data?.process || {};
  const processId = process.id || '';
  const companies = data?.companies || [];
  const docs = data?.docs || [];
  const criticos = data?.criticos || [];
  const reqById = new Map((data?.requirements || []).map((item) => [item.id, item]));
  const entregas = pendenciasDeEntrega(companies, reqById);
  const semArquivo = docs
    .filter((doc) => doc.pendenteAnexo)
    .sort((a, b) => (diasDoDoc(a) !== diasDoDoc(b) ? diasDoDoc(a) - diasDoDoc(b) : String(a.name).localeCompare(String(b.name), 'pt-BR')));
  const modo = MODOS_PENDENCIA.includes(options.pendMode) ? options.pendMode : 'tudo';

  /**
   * Partição da lista do Painel (revisão de 27/11). Cada linha pertence a
   * **exatamente uma** natureza — é o que faz a soma das células fechar com o
   * total da lista, que era a incoerência anterior (a célula dizia 15 e abria
   * uma lista de 20):
   *   Falta anexar   = documento cadastrado sem arquivo (mesmo vencido);
   *   Vencendo       = vencido/emergência/urgência **com** arquivo;
   *   Falta entregar = requisito do catálogo sem documento.
   * O documento sem arquivo e vencido conta uma vez só, mas continua mostrando o
   * selo da faixa na linha: o número fecha sem esconder o que pede ação.
   */
  const idsCriticos = new Set(criticos.map((doc) => doc.id));
  const vencendo = criticos.filter((doc) => !doc.pendenteAnexo);
  const anexar = [
    ...criticos.filter((doc) => doc.pendenteAnexo),
    ...semArquivo.filter((doc) => !idsCriticos.has(doc.id)),
  ];

  const vis = { vencendo, anexar, entregar: entregas };
  const conta = {
    tudo: vis.vencendo.length + vis.anexar.length + vis.entregar.length,
    vencendo: vis.vencendo.length,
    anexar: vis.anexar.length,
    entregar: vis.entregar.length,
  };
  // Documentos com cobrança registrada — o recorte da 7ª célula do cartão de
  // Vencimentos. Vem do servidor (`counts.emCobranca`), que conta por atributo:
  // cobrar não tira o documento da faixa dele.
  const cobrancaNoProcesso = counts.emCobranca ?? docs.filter((doc) => doc.emCobranca).length;

  // Contadores: células de um cartão só, com divisor — sete cartões empilhados
  // era exatamente o "amontoado" apontado na revisão 1. Cada célula é um filtro:
  // leva para a aba Vencimentos naquela faixa (o endereço fica compartilhável).
  const regua = limitesDoProcesso(process);
  const contadores =
    FAIXAS.map((key) => {
      const info = faixaInfo(key);
      const sub = faixaSub(key, regua);
      const total = fmtInt(counts[key] || 0);
      return (
        `<a class="validity-count validity-count--${info.tone}" href="${vencimentosHref(processId, key)}" ` +
        `title="Ver em Vencimentos: ${esc(info.label)} (${esc(sub)})" ` +
        `aria-label="${esc(info.label)}: ${total} documento(s) — filtrar em Vencimentos">` +
        `<span class="validity-count__value">${total}</span>` +
        `<span class="validity-count__label">${esc(info.label)}</span>` +
        `<span class="validity-count__sub">${esc(sub)}</span>` +
        `</a>`
      );
    }).join('') +
    // A 7ª célula **não é faixa**: é o atributo `emCobranca`, um recorte dos
    // documentos que já estão contados nas seis faixas (cobrar não tira o
    // documento de "Vencido"). Ela mora nesta régua porque é onde o setor a lê —
    // e a grade tem sete colunas: sem ela sobrava um vão vazio no cartão.
    (() => {
      const info = faixaInfo('em_cobranca');
      const sub = faixaSub('em_cobranca', regua);
      const total = fmtInt(cobrancaNoProcesso);
      return (
        `<a class="validity-count validity-count--${info.tone}" href="${vencimentosHref(processId, { cobranca: true })}" ` +
        `title="Ver em Vencimentos: ${esc(info.label)} (${esc(sub)}) — atributo, não é faixa de vencimento" ` +
        `aria-label="${esc(info.label)}: ${total} documento(s) com cobrança registrada — filtrar em Vencimentos">` +
        `<span class="validity-count__value">${total}</span>` +
        `<span class="validity-count__label">${esc(info.label)}</span>` +
        `<span class="validity-count__sub">${esc(sub)}</span>` +
        `</a>`
      );
    })();

  // O bloco de baixo é o seletor: mesma célula de antes, agora botão que filtra
  // a lista "Vencendo agora" sem sair do Painel.
  // Quatro células que **particionam** a lista: a união primeiro, cada natureza
  // depois. O número de cada uma é quantas linhas ela abre — a regra pedida na
  // revisão de 27/11 ("o filtro tem que descrever a lista, não o contrário").
  const seletor = [
    { modo: 'tudo', valor: conta.tudo, titulo: 'Em aberto', nota: 'vencendo + falta entregar + falta anexar' },
    { modo: 'vencendo', valor: conta.vencendo, titulo: 'Vencendo', nota: 'vencido, emergência ou urgência' },
    { modo: 'entregar', valor: conta.entregar, titulo: 'Falta entregar', nota: 'requisito do catálogo sem documento' },
    { modo: 'anexar', valor: conta.anexar, titulo: 'Falta anexar', nota: 'documento cadastrado sem arquivo' },
  ]
    .map(
      (item) =>
        `<button type="button" class="validity-pend__item" ` +
        `data-action="validity-pend-mode" data-mode="${item.modo}" aria-pressed="${modo === item.modo}">` +
        `<span class="validity-pend__num">${fmtInt(item.valor)}</span>` +
        `<span class="validity-pend__label">${esc(item.titulo)}<em>${esc(item.nota)}</em></span>` +
        `</button>`
    )
    .join('');

  // A lista do Painel é uma só: o que vence, o que falta entregar e o que falta
  // anexar. O seletor acima escolhe qual natureza aparece.
  // Chave do requisito que a ficha deve abrir: o requisito do documento quando
  // ele está no catálogo da empresa, senão o grupo "Fora do catálogo" — e "Sem
  // requisito" quando o documento não tem requisito. É o mesmo `id` que o
  // seletor da ficha usa.
  const catalogoDa = new Map(companies.map((company) => [company.id, company.requirementIds || []]));
  const chaveDoDoc = (doc) => {
    if (!doc.requirementId) return '__sem__';
    return (catalogoDa.get(doc.companyId) || []).includes(doc.requirementId)
      ? doc.requirementId
      : '__fora__';
  };

  const linhaDoDoc = (doc) => criticoRow(doc, processId, chaveDoDoc(doc));
  const linhaDaFalta = (item) => faltaRow(item, processId);

  let linhas;
  if (modo === 'entregar') {
    linhas = vis.entregar.map(linhaDaFalta);
  } else if (modo === 'anexar') {
    linhas = vis.anexar.map(linhaDoDoc);
  } else if (modo === 'vencendo') {
    linhas = vis.vencendo.map(linhaDoDoc);
  } else {
    // União na mesma ordem de urgência de antes: o que vence primeiro, depois o
    // que só está sem arquivo, e por fim o que nem documento tem.
    linhas = [
      ...vis.vencendo.map(linhaDoDoc),
      ...vis.anexar.map(linhaDoDoc),
      ...vis.entregar.map(linhaDaFalta),
    ];
  }

  // O número do cabeçalho é o mesmo da célula acesa e o mesmo de linhas: as três
  // contas deste bloco falam de **itens da lista**. O card do processo continua
  // usando "pendências" para outra conta (falta entregar + falta anexar) — agora
  // com palavra e número diferentes das daqui.
  const resumo = plural(linhas.length, 'item', 'itens');
  const vazio = {
    tudo: 'Nada pedindo ação neste processo: nenhum documento vencendo e nenhum requisito do catálogo ficou sem documento ou sem arquivo.',
    vencendo:
      'Nada vencendo neste processo: nenhum documento com a data vencida ou nas faixas de emergência e urgência.',
    entregar: 'Nada a entregar: todo requisito do catálogo das empresas deste processo tem documento cadastrado.',
    anexar: 'Nada a anexar: todo documento cadastrado tem arquivo.',
  }[modo];
  const nota = {
    tudo:
      `Tudo o que pede ação, numa lista só: ${fmtInt(conta.vencendo)} vencendo + ` +
      `${fmtInt(conta.entregar)} falta entregar + ${fmtInt(conta.anexar)} falta anexar = ` +
      `${fmtInt(conta.tudo)} itens. Documento sem arquivo conta em "Falta anexar" mesmo vencido, e o ` +
      `selo da faixa continua na linha.`,
    vencendo:
      'Só o que está vencendo: documento com a data vencida ou nas faixas de emergência e urgência. O que também está sem arquivo aparece em "Falta anexar".',
    entregar:
      'Só o que falta entregar: requisito do catálogo de uma empresa que ainda não tem documento cadastrado. Sem prazo — não entra nas faixas de vencimento.',
    anexar: 'Só o que falta anexar: documento já cadastrado que ainda não tem arquivo. O prazo dele continua contando.',
  }[modo];

  return secoes(
    `<section class="card validity-counts" aria-label="Documentos por faixa de vencimento">` +
      head({
        title: 'Vencimentos',
        meta: `${plural(counts.docs || 0, 'documento', 'documentos')} em ${
          companies.length === 1 ? '1 empresa' : `${fmtInt(companies.length)} empresas`
        } · cada célula abre a lista filtrada`,
      }) +
      `<div class="validity-counts__grid">${contadores}</div>` +
      `</section>`,

    `<section class="card validity-panel" aria-label="Empresas e requisitos">` +
      head({
        title: 'Empresas e requisitos',
        action:
          `<span class="section-head__side">` +
          `<span class="section-head__meta">${plural(companies.length, 'empresa', 'empresas')}</span>` +
          `<a class="section-head__action" href="#/terceiros/${encodeURIComponent(processId)}/empresas">Ver empresas</a>` +
          `</span>`,
      }) +
      listaDeRequisitos(data) +
      `</section>`,

    `<section class="card validity-pend" aria-label="Filtros da lista do Painel">${seletor}</section>`,

    `<section class="card validity-panel" aria-label="Documentos vencendo e pendências">` +
      head({ title: 'Vencendo agora', meta: resumo }) +
      (linhas.length
        ? `<div class="validity-criticos" data-anima-lista>${linhas.join('')}</div>`
        : `<div class="validity-panel__empty" data-anima-lista>` +
          `<p>${esc(vazio)}</p>` +
          `<a class="btn btn--secondary btn--sm" href="#/terceiros/${encodeURIComponent(processId)}/empresas">` +
          `${icon('arrowRight', 14)} Ver empresas</a></div>`) +
      `<p class="validity-panel__foot">${icon('info', 13)} ${esc(nota)}</p>` +
      `</section>`
  );
}


/* -------------------------------------------------- tela 2: empresas (aba) */

const FILTROS = [
  { id: 'all', label: 'Todas' },
  { id: 'critico', label: 'Em risco' },
  { id: 'pendencia', label: 'Com pendência' },
  { id: 'cobranca', label: 'Em cobrança' },
  { id: 'emdia', label: 'Em dia' },
];

function filtrarEmpresas(companies, { query = '', filter = 'all' } = {}) {
  const termo = String(query || '').trim().toLowerCase();
  const digitos = termo.replace(/\D/g, '');
  return (companies || []).filter((company) => {
    const stats = company.stats || {};
    if (filter === 'critico' && !stats.criticos) return false;
    if (filter === 'pendencia' && !stats.pendencias) return false;
    if (filter === 'cobranca' && !stats.emCobranca) return false;
    if (filter === 'emdia' && (stats.criticos || stats.pendencias)) return false;
    if (!termo) return true;
    if (String(company.name || '').toLowerCase().includes(termo)) return true;
    if (!digitos) return false;
    return String(company.cnpj || '').replace(/\D/g, '').includes(digitos);
  });
}

function contagemFiltros(companies) {
  const conta = { all: (companies || []).length, critico: 0, pendencia: 0, cobranca: 0, emdia: 0 };
  for (const company of companies || []) {
    const stats = company.stats || {};
    if (stats.criticos) conta.critico += 1;
    if (stats.pendencias) conta.pendencia += 1;
    if (stats.emCobranca) conta.cobranca += 1;
    if (!stats.criticos && !stats.pendencias) conta.emdia += 1;
  }
  return conta;
}

/**
 * Cartão de empresa — a visão **detalhada** de uma empresa na lista.
 *
 * A revisão 3 tinha trocado isto por uma linha na espinha do `.docrow`, e o
 * usuário reprovou: "parece quebrado". A linha funciona em Documentos porque lá
 * cada item é um arquivo com progresso e selo; aqui a empresa tem três a dez
 * informações de natureza diferente (CNPJ, contagem, faixas, pendência) e
 * espremê-las numa linha só as deixa ilegíveis. O cartão volta.
 */
function companyCard(company, processId, index) {
  const stats = company.stats || {};
  const faixas = stats.faixas || {};
  const selos = FAIXAS.filter((key) => faixas[key]).map((key) =>
    faixaStamp(key, `${faixaInfo(key).label} ${faixas[key]}`)
  );
  // O filtro "Em cobrança" desta aba já existia, mas o cartão não mostrava nada
  // que o explicasse: agora o selo acompanha os de faixa (revisão de 27/11).
  if (stats.emCobranca) selos.push(stamp('custom', { label: `Em cobrança ${stats.emCobranca}` }));
  const recados = [];
  if (stats.faltando) recados.push(`${fmtInt(stats.faltando)} faltando entregar`);
  if (stats.pendentesAnexo) recados.push(`${fmtInt(stats.pendentesAnexo)} sem arquivo`);
  return (
    `<a class="validity-company" data-company="${esc(company.id)}" ` +
    `href="${fichaHref(processId, company.id)}" ` +
    `aria-label="Abrir a ficha de ${esc(company.name)}">` +
    `<span class="validity-company__head">` +
    `<span class="validity-company__name">${esc(company.name)}</span>` +
    `<span class="docrow__index">${String(index + 1).padStart(2, '0')}</span>` +
    `</span>` +
    `<span class="validity-company__meta">` +
    `${esc(company.cnpj || 'CNPJ não informado')}<i aria-hidden="true">·</i>` +
    `${plural(stats.docs || 0, 'documento', 'documentos')}<i aria-hidden="true">·</i>` +
    `${plural(stats.pendencias || 0, 'pendência', 'pendências')}` +
    `</span>` +
    `<span class="validity-company__selos">${
      selos.length ? selos.join('') : `<span class="stamp stamp--quiet">Sem documentos</span>`
    }</span>` +
    (recados.length
      ? `<span class="validity-company__pend">${icon('alert', 14)}<span>${esc(
          recados.join(' · ')
        )}</span></span>`
      : `<span class="validity-company__ok">${icon('check', 14)}<span>Sem pendência</span></span>`) +
    `</a>`
  );
}

/** Só a lista de empresas — é o que o campo de busca redesenha enquanto se digita. */
export function renderValidityResults(data, options = {}) {
  const companies = data?.companies || [];
  const processId = data?.process?.id || '';
  const filtered = filtrarEmpresas(companies, options);
  if (!companies.length) {
    return emptyState({
      iconName: 'clock',
      title: 'Nenhuma empresa neste processo',
      text: 'Cadastre a primeira empresa e monte o catálogo de requisitos documentais dela.',
      action: `<button type="button" class="btn btn--primary" data-action="validity-new-company">${icon(
        'plus',
        16
      )} Nova empresa</button>`,
    });
  }
  if (!filtered.length) {
    return emptyState({
      iconName: 'search',
      title: 'Nenhuma empresa neste filtro',
      text: 'Ajuste a busca, troque a situação ou limpe os filtros.',
      action: `<button type="button" class="btn btn--secondary" data-action="validity-clear-filters">Limpar busca e filtros</button>`,
    });
  }
  return (
    `<div class="validity-empresas">` +
    filtered.map((company, index) => companyCard(company, processId, index)).join('') +
    `</div>`
  );
}

export function renderValidityCompanies(data, options = {}) {
  const companies = data?.companies || [];
  const contagem = contagemFiltros(companies);
  const filtros = FILTROS.map(
    (filtro) =>
      `<button type="button" data-action="validity-filter" data-filter="${filtro.id}" ` +
      `aria-pressed="${(options.filter || 'all') === filtro.id}">${esc(filtro.label)}` +
      `<span class="segmented__count">${fmtInt(contagem[filtro.id] || 0)}</span></button>`
  ).join('');

  return secoes(
    `<div class="toolbar validity-toolbar">` +
      `<div class="segmented" role="group" aria-label="Filtrar empresas por situação">${filtros}</div>` +
      `<div class="toolbar__right">` +
      `<button type="button" class="btn btn--primary btn--sm" data-action="validity-new-company">${icon(
        'plus',
        15
      )} Nova empresa</button>` +
      `<label class="search">${icon('search', 16)}` +
      `<input type="search" data-filter="validity-query" value="${esc(options.query || '')}" ` +
      `placeholder="Buscar por nome ou CNPJ…" aria-label="Buscar empresa por nome ou CNPJ"></label>` +
      `</div></div>`,

    // A lista de empresas é uma **grade de cartões** (`.validity-empresas`), não
    // a espinha do `.docrow`: aqui cada item tem várias informações de naturezas
    // diferentes. `#validity-results` é o alvo do redesenho parcial da busca.
    `<div id="validity-results" data-anima-lista>${renderValidityResults(data, options)}</div>`
  );
}

/* ------------------------------------------------ tela 3: vencimentos (aba) */

/** Busca sem acento e sem caixa: "alvara" acha "Alvará". */
function normalizarBusca(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Recorte de Vencimentos: **faixa, empresa, requisito e busca**, nessa ordem.
 * Função pura (sem HTML) para o recorte poder ser conferido direto contra o
 * payload — é o mesmo caminho que a tela usa para desenhar a lista.
 *
 * `busca` olha o nome do documento, o responsável, a empresa e o requisito: quem
 * procura um vencimento lembra de um dos quatro.
 */
export function filtrarDocs(docs, filtros = {}, contexto = {}) {
  const empresaById = contexto.empresaById || new Map();
  const requisitoById = contexto.requisitoById || new Map();
  const termo = normalizarBusca(filtros.busca);
  return (docs || []).filter((doc) => {
    if (filtros.faixa && faixaDoDoc(doc) !== filtros.faixa) return false;
    // "Em cobrança" combina com a faixa (rodada 6): antes era uma faixa que
    // escondia a faixa real do documento.
    if (filtros.cobranca && !doc.emCobranca) return false;
    if (filtros.empresa && doc.companyId !== filtros.empresa) return false;
    if (filtros.requisito && doc.requirementId !== filtros.requisito) return false;
    if (!termo) return true;
    const alvo = [
      doc.name,
      doc.responsible,
      empresaById.get(doc.companyId)?.name,
      requisitoById.get(doc.requirementId)?.label,
    ]
      .map(normalizarBusca)
      .join(' ');
    return alvo.includes(termo);
  });
}

/** Mais urgente primeiro; sem data vai para o fim (a mesma régua do servidor). */
function ordenarPorUrgencia(docs) {
  return docs
    .slice()
    .sort(
      (a, b) =>
        diasDoDoc(a) - diasDoDoc(b) || String(a.name).localeCompare(String(b.name), 'pt-BR')
    );
}

/**
 * Linha de Vencimentos — **compacta e alinhada em colunas fixas**: o documento,
 * o requisito e o responsável, o prazo (data e dias, com folga entre os dois), o
 * selo da faixa e as ações de **prévia**, **cobrar** e **renovar**.
 *
 * A empresa **não se repete** aqui: a lista é agrupada por empresa e o nome dela
 * está no cabeçalho do grupo. O nome do documento leva para a ficha.
 */
function vencRow(doc, { processId, company, requisito }) {
  const key = faixaDoDoc(doc);
  const nomeRequisito = requisito
    ? requisito.label
    : doc.requirementId
      ? 'requisito removido do vocabulário'
      : 'sem requisito';
  const destinoFicha = company
    ? fichaHref(processId, company.id)
    : `#/terceiros/${encodeURIComponent(processId)}/empresas`;
  return (
    `<div class="docrow docrow--venc" data-doc="${esc(doc.id)}">` +
    `<span class="venc__main">` +
    `<a class="venc__name" href="${destinoFicha}">${esc(doc.name)}</a>` +
    `<span class="venc__meta">` +
    `${esc(nomeRequisito)}<i aria-hidden="true">·</i>${esc(doc.responsible || 'sem responsável')}` +
    `</span></span>` +
    `<span class="venc__prazo">` +
    `<b>${esc(dataBR(doc.validade))}</b>` +
    `<span>${esc(diasTexto(doc))}</span>` +
    `</span>` +
    `<span class="venc__selos">` +
    faixaStamp(key) +
    // A cobrança é **selo**, não faixa (rodada 6): o documento vencido e cobrado
    // continua "Vencido" e ganha esta marca ao lado.
    (doc.emCobranca ? stamp('custom', { label: 'Em cobrança' }) : '') +
    (doc.pendenteAnexo ? stamp('pending', { label: 'Sem arquivo' }) : '') +
    `</span>` +
    `<span class="venc__tools">` +
    (doc.file
      ? `<button type="button" class="btn btn--sm btn--ghost" data-action="validity-preview" data-id="${esc(
          doc.id
        )}" title="Ver o arquivo aqui mesmo">${icon('glasses', 14)} Prévia</button>`
      : '') +
    `<button type="button" class="btn btn--sm btn--secondary" data-action="validity-charge" data-id="${esc(
      doc.id
    )}">${icon('flag', 14)} Cobrar</button>` +
    `<button type="button" class="btn btn--sm btn--primary" data-action="validity-renew" data-id="${esc(
      doc.id
    )}">${icon('check', 14)} Renovar</button>` +
    `</span>` +
    `</div>`
  );
}

/**
 * Como o arquivo aparece: o nome guardado e o endereço dele. Fica aqui para a
 * linha de Vencimentos e o card da ficha não divergirem.
 */
function nomeDoArquivo(doc) {
  return doc?.file?.name || doc?.name || 'documento';
}

function urlDoArquivo(doc) {
  return doc?.file?.stored ? `/files/${encodeURIComponent(doc.file.stored)}` : '';
}

/** Nomes que o recorte e as linhas precisam (empresa e requisito por id). */
function contextoDeNomes(data) {
  return {
    empresaById: new Map((data?.companies || []).map((company) => [company.id, company])),
    requisitoById: new Map((data?.requirements || []).map((req) => [req.id, req])),
  };
}

/**
 * O recorte de Vencimentos já resolvido: `base` (empresa/requisito/busca, sem a
 * faixa), `lista` (com a faixa e ordenada por urgência) e `contagem` por faixa.
 * As contagens saem da `base`, então elas falam do conjunto que a pessoa está
 * olhando, não do processo inteiro.
 */
function recorteDeVencimentos(data, options = {}) {
  const filtros = filtrosDoVencimento(options);
  const contexto = contextoDeNomes(data);
  const docs = data?.docs || [];
  const base = filtrarDocs(docs, { ...filtros, faixa: null, cobranca: null }, contexto);
  const lista = ordenarPorUrgencia(filtrarDocs(base, { faixa: filtros.faixa, cobranca: filtros.cobranca }, contexto));
  const contagem = { todas: base.length };
  for (const key of FAIXAS) contagem[key] = 0;
  for (const doc of base) contagem[faixaDoDoc(doc)] = (contagem[faixaDoDoc(doc)] || 0) + 1;
  // A contagem de cobrança sai da mesma base: assim as faixas continuam
  // informando enquanto o filtro de cobrança está ligado.
  const emCobranca = base.filter((doc) => doc.emCobranca).length;
  return { filtros, contexto, docs, base, lista, contagem, emCobranca };
}

/**
 * Filtro **"Em cobrança"**: outro eixo, não uma faixa. Fica ao lado do grupo de
 * faixas e se combina com ele (o endereço carrega `?cobranca=1`).
 */
export function renderValidityCobrancaFilter(data, options = {}) {
  const { filtros, emCobranca } = recorteDeVencimentos(data, options);
  return (
    `<button type="button" class="chip${filtros.cobranca ? ' chip--on' : ''}" ` +
    `data-action="validity-venc-cobranca" aria-pressed="${Boolean(filtros.cobranca)}" ` +
    `title="${filtros.cobranca ? 'Mostrar todos, cobrados e não cobrados' : 'Mostrar só os documentos em cobrança'}">` +
    `${icon('flag', 13)} Em cobrança <b>${fmtInt(emCobranca)}</b></button>`
  );
}

/**
 * Botões de faixa da aba Vencimentos. Vive separado porque a busca redesenha só
 * os pedaços que mudam (a lista e estas contagens) — trocar o HTML inteiro a
 * cada tecla perderia o foco do campo.
 */
export function renderValidityDeadlineFilters(data, options = {}) {
  const { filtros, contagem } = recorteDeVencimentos(data, options);
  const escolhas = [
    { faixa: '', label: 'Todas' },
    ...FAIXAS.map((key) => ({ faixa: key, label: faixaInfo(key).label })),
  ];
  return escolhas
    .map(({ faixa, label }) => {
      const ativo = (filtros.faixa || '') === faixa;
      return (
        `<button type="button" data-action="validity-venc-faixa" data-faixa="${esc(faixa)}" ` +
        `aria-pressed="${ativo}">${esc(label)}` +
        `<span class="segmented__count">${fmtInt(contagem[faixa || 'todas'] || 0)}</span></button>`
      );
    })
    .join('');
}

/**
 * Lista de Vencimentos: **um cartão por empresa**, com as linhas de documento
 * dentro — o mesmo padrão da tela de Apontamentos, adaptado (lá o grupo é um
 * documento e as linhas são os critérios; aqui o grupo é a empresa e as linhas
 * são os documentos dela). É o alvo do redesenho parcial da busca e das faixas.
 */
export function renderValidityDeadlineList(data, options = {}) {
  const processId = data?.process?.id || '';
  const { filtros, contexto, docs, lista } = recorteDeVencimentos(data, options);
  if (!docs.length) {
    return emptyState({
      iconName: 'clock',
      title: 'Nenhum documento neste processo',
      text: 'Cadastre a primeira empresa e os documentos dela: eles aparecem aqui para o controle de vencimento.',
      action: `<a class="btn btn--primary" href="#/terceiros/${encodeURIComponent(processId)}/empresas">${icon(
        'plus',
        16
      )} Ir para Empresas</a>`,
    });
  }
  if (!lista.length) {
    const porque = filtros.faixa
      ? `Nenhum documento do recorte está em ${faixaInfo(filtros.faixa).label.toLowerCase()}.`
      : 'Nenhum documento do processo bate com a empresa, o requisito e a busca escolhidos.';
    return emptyState({
      iconName: 'search',
      title: 'Nenhum documento neste recorte',
      text: `${porque} Limpe os filtros para ver o processo inteiro.`,
      action: `<button type="button" class="btn btn--secondary" data-action="validity-venc-limpar">Limpar filtros</button>`,
    });
  }

  // Agrupa por empresa **preservando a ordem de urgência**: a empresa do topo é
  // a que tem o documento mais crítico, e dentro dela os documentos também vêm
  // do mais urgente para o menos.
  const grupos = new Map();
  for (const doc of lista) {
    const chave = doc.companyId || '';
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(doc);
  }
  return (
    `<div class="venc-groups">` +
    [...grupos.entries()]
      .map(([companyId, meus]) => {
        const company = contexto.empresaById.get(companyId) || null;
        const destino = company
          ? fichaHref(processId, company.id)
          : `#/terceiros/${encodeURIComponent(processId)}/empresas`;
        return (
          `<section class="card venc-group" data-company="${esc(companyId)}">` +
          `<div class="venc-group__head">` +
          `<a class="venc-group__name" href="${destino}">${esc(
            company?.name || 'empresa fora deste processo'
          )}</a>` +
          `<span class="venc-group__count">${plural(meus.length, 'documento', 'documentos')}</span>` +
          `</div>` +
          meus
            .map((doc) =>
              vencRow(doc, {
                processId,
                company,
                requisito: contexto.requisitoById.get(doc.requirementId) || null,
              })
            )
            .join('') +
          `</section>`
        );
      })
      .join('') +
    `</div>`
  );
}

/**
 * Aba **Vencimentos**: a lista de documentos do processo com os filtros de
 * faixa, empresa, requisito e busca. Os filtros vêm da rota (`options`) — o
 * recorte vive no endereço, não na memória, então dois cliques iguais dão o
 * mesmo endereço e o link copiado abre exatamente esta lista.
 */
export function renderValidityDeadlines(data, options = {}) {
  const process = data?.process || {};
  const processId = process.id || '';
  const companies = data?.companies || [];
  const { filtros, contexto, docs, lista } = recorteDeVencimentos(data, options);

  const opcaoEmpresa = (company) =>
    `<option value="${esc(company.id)}"${company.id === filtros.empresa ? ' selected' : ''}>${esc(
      company.name
    )}</option>`;
  const opcaoRequisito = (req) =>
    `<option value="${esc(req.id)}"${req.id === filtros.requisito ? ' selected' : ''}>${esc(
      req.label
    )}</option>`;

  const barra =
    `<div class="toolbar validity-toolbar validity-toolbar--venc">` +
    `<div class="segmented segmented--wrap" id="validity-venc-faixas" role="group" aria-label="Filtrar por faixa de vencimento">` +
    renderValidityDeadlineFilters(data, options) +
    `</div>` +
    // "Em cobrança" fica **fora** do grupo de faixas: é outro eixo, mostrado como
    // selo, e se combina com a faixa escolhida em vez de substituí-la (rodada 6).
    `<span id="validity-venc-cobranca">${renderValidityCobrancaFilter(data, options)}</span>` +
    `<div class="toolbar__right">` +
    `<select data-venc-filter="empresa" aria-label="Filtrar por empresa">` +
    `<option value="">Todas as empresas</option>${companies.map(opcaoEmpresa).join('')}</select>` +
    `<select data-venc-filter="requisito" aria-label="Filtrar por requisito">` +
    `<option value="">Todos os requisitos</option>${colunasDaMatriz(companies, data?.requirements)
      .map(opcaoRequisito)
      .join('')}</select>` +
    `<label class="search">${icon('search', 16)}` +
    `<input type="search" data-filter="validity-venc-busca" value="${esc(filtros.busca || '')}" ` +
    `placeholder="Buscar documento, empresa, requisito…" aria-label="Buscar por documento, empresa ou responsável"></label>` +
    `</div></div>`;

  const meta =
    `${plural(lista.length, 'documento', 'documentos')} de ${docs.length} no processo` +
    (filtros.faixa ? ` · ${esc(faixaInfo(filtros.faixa).label.toLowerCase())}` : '') +
    (filtros.cobranca ? ' · em cobrança' : '') +
    (filtros.empresa
      ? ` · ${esc(contexto.empresaById.get(filtros.empresa)?.name || 'empresa filtrada')}`
      : '') +
    (filtros.requisito
      ? ` · ${esc(contexto.requisitoById.get(filtros.requisito)?.label || 'requisito filtrado')}`
      : '') +
    (filtros.busca ? ` · busca “${esc(filtros.busca)}”` : '');

  return secoes(
    `<section class="card validity-panel" aria-label="Filtros de Vencimentos">` +
      head({ title: 'Vencimentos', meta }) +
      barra +
      `</section>`,
    `<div id="validity-venc-results" data-anima-lista>${renderValidityDeadlineList(data, options)}</div>`,
    `<p class="validity-foot">${icon('info', 13)} ` +
      `Cobrar e renovar acontecem aqui mesmo; o nome da empresa (no cabeçalho do grupo) e o do documento levam para a ficha dela.` +
      `</p>`
  );
}

/* --------------------------------- tela 4: vocabulário de requisitos (sem aba) */

// A revisão 3 tirou "Requisitos" da cápsula: o vocabulário passa a morar no
// Ajustes, junto dos dados do processo (na fatia seguinte). O renderizador segue
// aqui, pronto e sem aba — quem o chama hoje é só a verificação sem navegador.

function vocabularioRow(requirement, usos = 0) {
  const meses = `atualização ${pluralMes(requirement.validityMonths)} · retenção ${pluralMes(
    requirement.retentionMonths
  )}`;
  return (
    `<li class="validity-vocab">` +
    `<span class="validity-vocab__copy">` +
    `<strong>${esc(requirement.label || 'Requisito')}</strong>` +
    `<span>${esc(requirement.hint || 'sem observação')}<i aria-hidden="true">·</i>${esc(meses)}</span>` +
    (usos
      ? `<span class="validity-vocab__uso">${plural(usos, 'empresa deste processo usa', 'empresas deste processo usam')}</span>`
      : '') +
    `</span>` +
    `<span class="validity-vocab__tools">` +
    `<button type="button" class="iconbtn" data-action="validity-edit-requirement" data-id="${esc(
      requirement.id
    )}" title="Renomear requisito" aria-label="Renomear ${esc(requirement.label || 'requisito')}">${icon(
      'pen',
      16
    )}</button>` +
    `<button type="button" class="iconbtn iconbtn--danger" data-action="validity-delete-requirement" data-id="${esc(
      requirement.id
    )}" title="Excluir requisito" aria-label="Excluir ${esc(requirement.label || 'requisito')}">${icon(
      'trash',
      16
    )}</button>` +
    `</span></li>`
  );
}

/**
 * Seção do **vocabulário do módulo** (criar, renomear, excluir, com o 409
 * explicado). Na revisão 3 ela deixou de ser aba e virou uma seção do Ajustes —
 * o renderizador é o mesmo, só mudou quem o chama.
 */
export function blocoRequisitos(data) {
  const requirements = data?.requirements || [];
  const companies = data?.companies || [];
  // Um requisito do vocabulário é do módulo inteiro, mas a tela só enxerga este
  // processo: a contagem abaixo é "quantas empresas daqui usam", não o total.
  const usos = new Map();
  for (const company of companies) {
    for (const id of company.requirementIds || []) usos.set(id, (usos.get(id) || 0) + 1);
  }

  return (
    `<section class="card validity-panel" aria-label="Vocabulário de requisitos do módulo">` +
    head({
      title: 'Vocabulário do módulo',
      action:
        `<span class="section-head__side">` +
        `<span class="section-head__meta">${plural(requirements.length, 'requisito', 'requisitos')}</span>` +
        `<button type="button" class="btn btn--secondary btn--sm" data-action="validity-new-requirement">${icon(
          'plus',
          14
        )} Novo requisito</button>` +
        `</span>`,
    }) +
    // Texto para quem usa a ferramenta, não para quem a programou: nada de
    // código de erro nem de nome de endpoint.
    `<p class="validity-hint">` +
    `${icon('info', 13)} Estes requisitos valem para <b>todos os processos</b> de validade. ` +
    `Um requisito que alguma empresa já usa no catálogo não pode ser excluído — tire-o do catálogo dela primeiro.` +
    `</p>` +
    (requirements.length
      ? `<ul class="validity-vocab__list">${requirements
          .map((requirement) => vocabularioRow(requirement, usos.get(requirement.id) || 0))
          .join('')}</ul>`
      : `<div class="validity-panel__empty">` +
        `<p>O vocabulário está vazio: nenhum requisito para as empresas escolherem.</p>` +
        `<button type="button" class="btn btn--primary btn--sm" data-action="validity-new-requirement">${icon(
          'plus',
          14
        )} Criar o primeiro requisito</button>` +
        `</div>`) +
    `</section>`
  );
}

/**
 * Tela autônoma do vocabulário. Não existe mais aba para ela (o Ajustes é quem
 * a mostra, em `renderValiditySettings`), mas a função continua exportada porque
 * é a mesma seção vista sozinha — e é o que a verificação sem navegador chama.
 */
export function renderValidityRequirements(data) {
  return secoes(blocoRequisitos(data));
}

/* ---------------------------------------------------- tela 4: ajustes (aba) */

/**
 * Colunas do CSV do módulo — exatamente o que o controle de validade controla.
 * Nada de versão/revisão/tipo/armazenagem: o módulo não guarda isso (isso é do
 * fluxo documental) e inventar coluna vazia só polui a planilha de quem recebe.
 */
export const CSV_CABECALHO = [
  'Empresa',
  'Documento',
  'Requisito',
  'Responsável',
  'Atualização',
  'Validade',
  'Situação',
  'Dias restantes',
  'Retenção (meses)',
  'Descarte previsto',
];

/**
 * Linhas do CSV de validade, a partir do payload do processo. Função pura: o
 * download (BOM + `;` + `text/csv`) é do `ui.js`, o mesmo do fluxo documental.
 *
 * A ordem é a de leitura: empresa (na ordem da tela, por nome) e, dentro dela,
 * o que aperta primeiro.
 */
export function linhasCsvValidade(data) {
  const companies = data?.companies || [];
  const docs = data?.docs || [];
  const requisitoById = new Map((data?.requirements || []).map((req) => [req.id, req]));
  const linhas = [CSV_CABECALHO];
  for (const company of companies) {
    const meus = ordenarPorUrgencia(docs.filter((doc) => doc.companyId === company.id));
    for (const doc of meus) {
      const requisito = requisitoById.get(doc.requirementId) || null;
      linhas.push([
        company.name,
        doc.name,
        requisito ? requisito.label : doc.requirementId ? 'requisito removido do vocabulário' : '',
        doc.responsible || '',
        prazoTexto(doc.atualizacaoDias, doc.atualizacaoMeses),
        doc.validade ? dataBR(doc.validade) : '',
        faixaInfo(faixaDoDoc(doc)).label + (doc.emCobranca ? ' · em cobrança' : ''),
        doc.diasRestantes === null || doc.diasRestantes === undefined ? '' : String(doc.diasRestantes),
        doc.retencaoMeses ? String(doc.retencaoMeses) : '',
        doc.descarteEm ? dataBR(doc.descarteEm) : '',
      ]);
    }
  }
  return linhas;
}

/** Seção das três faixas de alerta — a régua que vale **neste** processo. */
function blocoLimites(data) {
  const process = data?.process || {};
  const l = limitesDoProcesso(process);
  const campoLimite = (id, label, valor, dica) =>
    `<div class="field"><label for="${id}">${esc(label)}</label>` +
    `<input id="${id}" type="number" min="1" max="3650" inputmode="numeric" value="${esc(
      String(valor)
    )}"><p class="field__hint">${esc(dica)}</p></div>`;
  return (
    `<section class="card validity-panel" aria-label="Faixas de alerta do processo">` +
    head({ title: 'Faixas de alerta', meta: 'a régua vale para este processo' }) +
    `<form class="validity-form" id="validity-limites-form" data-id="${esc(process.id || '')}" novalidate>` +
    `<p class="validity-hint">${icon('info', 13)} ` +
    `A régua é <b>deste processo</b> — cada processo pode ter a sua. Ela diz quando um documento passa a ` +
    `aparecer como emergência, urgência e atenção no Painel e em Vencimentos. ` +
    `Documento com a data vencida é sempre vencido, independente destes números.` +
    `</p>` +
    `<div class="form-row">` +
    campoLimite('v-lim-emergencia', 'Emergência (dias)', l.emergencia, 'Aviso mais forte antes do vencimento.') +
    campoLimite('v-lim-urgencia', 'Urgência (dias)', l.urgencia, 'Precisa ser maior ou igual à emergência.') +
    campoLimite('v-lim-atencao', 'Atenção (dias)', l.atencao, 'O primeiro aviso; acima disso é regular.') +
    `</div>` +
    `<div class="validity-form__foot">` +
    `<span class="validity-hint validity-hint--inline">${icon('info', 13)} ` +
    `Os três andam em ordem: se a urgência ficar menor que a emergência, o SCAD iguala as duas ao salvar.` +
    `</span>` +
    `<button type="submit" class="btn btn--primary" data-save>${icon('check', 15)} Salvar faixas</button>` +
    `</div>` +
    `</form>` +
    `</section>`
  );
}

/** Seção do CSV — o mesmo formato do restante do SCAD (`;` + BOM). */
function blocoCsv(data) {
  const docs = data?.docs || [];
  return (
    `<section class="card validity-panel" aria-label="Exportar a lista em CSV">` +
    head({ title: 'Exportar', meta: 'planilha do processo' }) +
    // O mesmo invólucro dos outros cartões do Ajustes (`.validity-form`): é ele
    // que dá o respiro entre a explicação e o botão e mantém o pé no padrão da
    // tela. Solto, o botão encostava no texto acima.
    `<div class="validity-form">` +
    `<p class="validity-hint">${icon('download', 13)} ` +
    `Uma linha por documento, com empresa, requisito, responsável, prazos e situação. ` +
    `A planilha é montada <b>no seu aparelho</b> — nada sai daqui — e abre no Excel com os acentos certos.` +
    `</p>` +
    `<div class="validity-form__foot">` +
    `<button type="button" class="btn btn--primary" data-action="validity-export-csv"${
      docs.length ? '' : ' disabled'
    }>${icon('sheet', 15)} Exportar CSV (${docs.length} documento${docs.length === 1 ? '' : 's'})</button>` +
    `</div>` +
    `</div>` +
    `</section>`
  );
}

/**
 * Aba **Ajustes** — duas colunas, como a bancada documental: o **menu de seções**
 * à esquerda e o **conteúdo da seção escolhida** à direita.
 *
 * As seções ficam todas no DOM e só a ativa aparece (`hidden`): trocar de seção
 * não redesenha a tela, então o que estiver digitado no formulário de Dados não
 * se perde no caminho. Quem troca é a ação `validity-ajuste`, em `../validity.js`.
 */
export function renderValiditySettings(data) {
  const process = data?.process || {};
  const stats = process.stats || {};
  const criado = process.createdAt ? dataBR(String(process.createdAt).slice(0, 10)) : '—';
  const l = limitesDoProcesso(process);

  // Duas colunas de **cartões empilhados**, como o Ajustes da verificação
  // documental (`.settings`/`.settings__col`): a configuração pesada à
  // esquerda, o apoio à direita. Cada bloco já traz o seu próprio `card` — a
  // tela não inventa menu de seções nem navegação própria.
  const colunaLarga = [
    `<section class="card validity-panel" aria-label="Dados do processo">` +
      head({ title: 'Dados do processo', meta: `criado em ${criado}` }) +
      `<form class="validity-form" id="validity-process-form" data-id="${esc(process.id || '')}" novalidate>` +
      `<div class="field"><label for="v-pr-name">Nome do processo</label>` +
      `<input id="v-pr-name" type="text" maxlength="160" value="${esc(process.name || '')}" ` +
      `placeholder="Ex.: Controle de Validade — Contratos 2026" autocomplete="off"></div>` +
      `<div class="field"><label for="v-pr-desc">Descrição <span class="field__optional">opcional</span></label>` +
      `<textarea id="v-pr-desc" rows="3" maxlength="1000" placeholder="Que documentação entra neste processo…">${esc(
        process.description || ''
      )}</textarea></div>` +
      `<div class="validity-form__foot">` +
      `<button type="submit" class="btn btn--primary" data-save>${icon('check', 15)} Salvar alterações</button>` +
      `</div>` +
      `</form>` +
      `<p class="validity-panel__foot">` +
      `${icon('info', 13)} O processo tem ${plural(stats.companies || 0, 'empresa', 'empresas')} e ` +
      `${plural(stats.docs || 0, 'documento', 'documentos')}. ` +
      `Hoje vale a régua ${l.emergencia}/${l.urgencia}/${l.atencao} dias (emergência/urgência/atenção).` +
      `</p>` +
      `</section>`,
    // O vocabulário mora aqui desde a revisão 3: era aba, virou seção do Ajustes.
    blocoRequisitos(data),
  ].join('');

  const colunaEstreita = [
    blocoLimites(data),
    blocoCsv(data),
    `<section class="card validity-panel validity-panel--danger" aria-label="Excluir processo">` +
      head({ title: 'Excluir processo' }) +
      `<div class="validity-danger">` +
      `<p>Apaga o processo <b>${esc(process.name || '')}</b>, as empresas dele, os documentos e os arquivos anexados. ` +
      `Não há como desfazer.</p>` +
      `<button type="button" class="btn btn--danger" data-action="validity-delete-process" data-id="${esc(
        process.id || ''
      )}">${icon('trash', 15)} Excluir processo</button>` +
      `</div>` +
      `</section>`,
  ].join('');

  return secoes(
    `<div class="settings">` +
      `<div class="settings__col">${colunaLarga}</div>` +
      `<div class="settings__col">${colunaEstreita}</div>` +
      `</div>`
  );
}

/* ------------------------------------------------- tela 5: ficha empresa */

function avisosDoDoc(doc, company) {
  const avisos = [];
  if (doc.pendenteAnexo) {
    avisos.push('Sem arquivo anexado — o documento está cadastrado, mas falta o arquivo.');
  }
  if (doc.emCobranca) {
    avisos.push(
      `Em cobrança${doc.cobradoEm ? ` desde ${dataBR(String(doc.cobradoEm).slice(0, 10))}` : ''}` +
        `${doc.cobrancas ? ` — ${plural(doc.cobrancas, 'cobrança registrada', 'cobranças registradas')}` : ''}. ` +
        `A validade só muda com o documento atualizado (Renovar).`
    );
  }
  if (doc.descarteVencido) {
    avisos.push(`Descarte previsto já vencido (${dataBR(doc.descarteEm)}) — a retenção passou.`);
  }
  if (!doc.hasValidity) {
    avisos.push('Sem data de validade — não entra nas faixas de vencimento.');
  }
  if (!company.contactEmail && faixaDoDoc(doc) !== 'regular') {
    avisos.push('A empresa não tem e-mail de contato: a cobrança abrirá o e-mail sem destinatário.');
  }
  return avisos;
}

/**
 * Cartão de documento — o secundário atrás de um clique: a linha de sempre tem
 * validade, situação e arquivo; atualização, retenção e descarte abrem no
 * `<details>`. Na revisão 1 os seis campos ficavam abertos em cada cartão.
 */
function docCard(doc, reqById, company) {
  const key = faixaDoDoc(doc);
  const requisito = reqById.get(doc.requirementId) || null;
  const nomeRequisito = requisito
    ? requisito.label
    : doc.requirementId
      ? 'requisito removido do vocabulário'
      : 'sem requisito';
  const arquivo = doc.file ? doc.file.name || 'arquivo' : 'sem arquivo';
  // A prévia entra **atrás de um clique** (o `<details>` abaixo): o card fica
  // leve e quem quer ver o arquivo abre ali mesmo, sem sair do SCAD. PDF e
  // imagem entram embutidos; `.docx` e `.doc` precisam de JavaScript depois do
  // HTML entrar na tela, então nesses o botão "Ver arquivo" abre a gaveta.
  const url = urlDoArquivo(doc);
  const previa = url ? previaDoArquivo(nomeDoArquivo(doc), doc.file?.mime || '', url) : null;
  const previaEmbutida = previa && (previa.kind === 'pdf' || previa.kind === 'image');
  const avisos = avisosDoDoc(doc, company)
    .map((texto) => `<p class="validity-doc__warn">${icon('alert', 14)}<span>${esc(texto)}</span></p>`)
    .join('');
  return (
    `<article class="validity-doc" data-doc="${esc(doc.id)}">` +
    `<div class="validity-doc__head">` +
    `<div class="validity-doc__title">` +
    `<h3 class="validity-doc__name">${esc(doc.name)}</h3>` +
    `<p class="validity-doc__sub">` +
    `${esc(nomeRequisito)}` +
    `<i aria-hidden="true">·</i>${esc(doc.responsible || 'sem responsável')}` +
    `</p></div>` +
    `<div class="validity-doc__stamp">${faixaStamp(key)}${
      doc.emCobranca ? stamp('custom', { label: 'Em cobrança' }) : ''
    }</div>` +
    `</div>` +
    `<p class="validity-doc__line">` +
    `<span><b>Validade</b> ${esc(dataBR(doc.validade))}</span>` +
    `<span><b>Situação</b> ${esc(diasTexto(doc))}</span>` +
    `<span><b>Arquivo</b> ${esc(arquivo)}</span>` +
    `</p>` +
    avisos +
    `<details class="validity-doc__more">` +
    `<summary>Prazos e descarte</summary>` +
    `<dl class="validity-doc__facts">` +
    `<div><dt>Atualização</dt><dd>${esc(pluralMes(doc.atualizacaoMeses))}</dd></div>` +
    `<div><dt>Retenção</dt><dd>${esc(pluralMes(doc.retencaoMeses))}</dd></div>` +
    `<div><dt>Descarte previsto</dt><dd>${esc(dataBR(doc.descarteEm))}</dd></div>` +
    `<div><dt>Arquivo</dt><dd>${
      doc.file ? `${esc(doc.file.name || 'arquivo')} · ${esc(relTime(doc.file.addedAt))}` : 'sem arquivo'
    }</dd></div>` +
    `</dl>` +
    `</details>` +
    (previaEmbutida
      ? // A prévia já vem à mostra. O `data-previa` é o que o controlador usa
        // para montar os formatos que precisam de JavaScript (`.docx`/`.doc`).
        `<div class="validity-doc__arquivo" data-previa data-url="${esc(url)}" ` +
        `data-nome="${esc(nomeDoArquivo(doc))}" data-mime="${esc(doc.file?.mime || '')}">${previa.body}</div>`
      : doc.file
        ? `<div class="validity-doc__arquivo"><div class="validity-doc__sem-arquivo">${icon('file', 18)}` +
          `<p>Este formato não é desenhado aqui dentro — use <b>Ampliar</b>.</p></div></div>`
        : '') +
    `<div class="validity-doc__actions">` +
    (doc.file
      ? `<button type="button" class="btn btn--sm btn--secondary" data-action="validity-preview" data-id="${esc(
          doc.id
        )}" title="Abrir maior, em nova aba ou baixar">${icon('external', 14)} Ampliar</button>`
      : '') +
    `<button type="button" class="btn btn--sm btn--primary" data-action="validity-renew" data-id="${esc(doc.id)}">` +
    `${icon('check', 14)} Renovar</button>` +
    `<button type="button" class="btn btn--sm btn--secondary" data-action="validity-attach" data-id="${esc(doc.id)}">` +
    `${icon('upload', 14)} ${doc.file ? 'Substituir arquivo' : 'Anexar arquivo'}</button>` +
    `<button type="button" class="btn btn--sm btn--secondary" data-action="validity-charge" data-id="${esc(doc.id)}">` +
    `${icon('flag', 14)} Cobrar</button>` +
    `<button type="button" class="btn btn--sm btn--ghost" data-action="validity-edit-doc" data-id="${esc(doc.id)}">` +
    `${icon('pen', 14)} Editar</button>` +
    `<button type="button" class="btn btn--sm btn--ghost" data-action="validity-trail" data-id="${esc(doc.id)}">` +
    `${icon('clock', 14)} Trilha</button>` +
    `<button type="button" class="btn btn--sm btn--danger" data-action="validity-delete-doc" data-id="${esc(doc.id)}">` +
    `${icon('trash', 14)} Excluir</button>` +
    `</div></article>`
  );
}

/**
 * Tudo o que a ficha precisa, derivado uma vez: a empresa, os documentos dela, o
 * catálogo em ordem e os dois grupos que **não podem sumir da tela** — os
 * documentos com requisito que saiu do catálogo e os documentos sem requisito.
 */
function dadosDaFicha(data, companyId) {
  const companies = data?.companies || [];
  const company =
    data?.company && data.company.id === companyId
      ? data.company
      : companies.find((item) => item.id === companyId) || null;
  const reqById = new Map((data?.requirements || []).map((item) => [item.id, item]));
  const docs = (data?.docs || []).filter((doc) => doc.companyId === (company?.id || companyId));
  const catalogoIds = company?.requirementIds || [];
  const catalogo = catalogoIds.map((id) => reqById.get(id)).filter(Boolean);

  // Mesma ordem do servidor em `criticos`: o que vence primeiro aparece antes.
  const ordenar = (lista) =>
    lista.slice().sort((a, b) => {
      const da = a.diasRestantes === null || a.diasRestantes === undefined ? 99999 : a.diasRestantes;
      const db = b.diasRestantes === null || b.diasRestantes === undefined ? 99999 : b.diasRestantes;
      if (da !== db) return da - db;
      return String(a.name).localeCompare(String(b.name), 'pt-BR');
    });

  const semRequisito = ordenar(docs.filter((doc) => !doc.requirementId));
  const foraDoCatalogo = ordenar(
    docs.filter((doc) => doc.requirementId && !catalogoIds.includes(doc.requirementId))
  );

  // O seletor da esquerda: o catálogo (o que a empresa precisa ter) e, no fim,
  // os grupos que não têm requisito no catálogo.
  const itens = [
    ...catalogo.map((req) => ({
      id: req.id,
      requisito: req,
      docs: ordenar(docs.filter((doc) => doc.requirementId === req.id)),
    })),
    ...(foraDoCatalogo.length
      ? [{ id: '__fora__', requisito: null, titulo: 'Fora do catálogo', docs: foraDoCatalogo }]
      : []),
    ...(semRequisito.length
      ? [{ id: '__sem__', requisito: null, titulo: 'Sem requisito', docs: semRequisito }]
      : []),
  ];

  return { company, docs, catalogo, reqById, itens, semRequisito, foraDoCatalogo };
}

const tituloDoItem = (item) => item.requisito?.label || item.titulo || 'Requisito';

/**
 * Item do seletor da esquerda — a **mesma espinha da fila** da bancada
 * documental (`.queue__item`: número, nome, contagem), em forma de botão: aqui
 * ele escolhe o requisito em vez de navegar.
 */
function itemDoCatalogo(item, indice, atual) {
  const faltando = !item.docs.length;
  return (
    `<button type="button" class="queue__item${atual ? ' is-current' : ''}" ` +
    `data-action="validity-ficha-req" data-req="${esc(item.id)}" aria-current="${atual}">` +
    `<span class="queue__num">${String(indice + 1).padStart(2, '0')}</span>` +
    `<span class="queue__name">${esc(tituloDoItem(item))}</span>` +
    `<span class="queue__count${faltando ? ' is-falta' : ''}" title="${
      faltando ? 'falta entregar' : plural(item.docs.length, 'documento', 'documentos')
    }">${faltando ? 'falta' : String(item.docs.length)}</span>` +
    `</button>`
  );
}

/**
 * Coluna direita da ficha: **o documento do requisito escolhido**. Um cartão por
 * documento (o normal é um), com as ações e a prévia atrás de um clique dentro
 * do próprio cartão.
 *
 * É exportado porque a troca de requisito redesenha só esta coluna — o
 * controlador troca o `innerHTML` de `#validity-ficha-doc` (caminho barato, sem
 * recarregar o processo).
 */
export function painelDaEmpresa(data, companyId, options = {}) {
  const { company, reqById, itens } = dadosDaFicha(data, companyId);
  if (!company) return { html: '', reqId: null };

  const item = itens.find((candidato) => candidato.id === options.fichaReq) || itens[0] || null;
  if (!item) {
    return {
      reqId: null,
      html: emptyState({
        iconName: 'docs',
        title: 'Nenhum requisito no catálogo',
        text: 'Acrescente os documentos que esta empresa precisa manter em dia — é o catálogo que diz o que falta entregar.',
        action: `<button type="button" class="btn btn--primary" data-action="validity-add-requirements" data-id="${esc(
          company.id
        )}">${icon('plus', 15)} Acrescentar requisitos</button>`,
      }),
    };
  }

  const meta = item.requisito
    ? `atualização a cada ${pluralMes(item.requisito.validityMonths)} · retenção ${pluralMes(
        item.requisito.retentionMonths
      )}`
    : plural(item.docs.length, 'documento', 'documentos');

  // O cabeçalho do requisito **não** tem botão de criar documento: ele era o
  // segundo caminho para a mesma ação do estado vazio (mesma `validity-new-doc`,
  // mesmo requisito). Sobrou um lugar só para criar, no corpo do cartão.
  const acoes =
    `<span class="section-head__side">` +
    `<span class="section-head__meta">${esc(meta)}</span>` +
    (item.requisito
      ? `<button type="button" class="btn btn--sm btn--ghost" data-action="validity-remove-requirement" ` +
        `data-id="${esc(company.id)}" data-req="${esc(item.requisito.id)}" ` +
        `title="Tirar do catálogo desta empresa">${icon('close', 14)} Tirar do catálogo</button>`
      : '') +
    `</span>`;

  const corpo = item.docs.length
    ? `<div class="validity-docs">${item.docs
        .map((doc) => docCard(doc, reqById, company))
        .join('')}</div>` +
      // Ação discreta no pé do cartão: é ela que mantém possível cadastrar um
      // **segundo** documento no mesmo requisito (ou um documento sem
      // requisito), sem repetir o botão grande do estado vazio.
      `<div class="validity-docs__foot">` +
      `<button type="button" class="btn btn--sm btn--secondary" data-action="validity-new-doc" ` +
      `data-id="${esc(company.id)}" data-req="${esc(item.requisito?.id || '')}">${icon(
        'plus',
        14
      )} Cadastrar outro documento</button>` +
      `</div>`
    : `<div class="validity-panel__empty">` +
      `<p>${
        item.requisito
          ? `Falta entregar <b>${esc(item.requisito.label)}</b>: nenhum documento cadastrado para esta exigência.`
          : 'Nenhum documento neste grupo.'
      }</p>` +
      `<button type="button" class="btn btn--primary btn--sm" data-action="validity-new-doc" ` +
      `data-id="${esc(company.id)}" data-req="${esc(item.requisito?.id || '')}">${icon(
        'plus',
        14
      )} Cadastrar documento</button>` +
      `</div>`;

  return {
    reqId: item.id,
    html:
      `<section class="card validity-panel" aria-label="Documento do requisito escolhido">` +
      head({ title: tituloDoItem(item), action: acoes }) +
      corpo +
      `</section>`,
  };
}

/**
 * A ficha da empresa em **duas colunas**, como a bancada da verificação
 * documental (`div.workspace` = 292px + 1fr): à esquerda o **catálogo é o
 * seletor** (o que a empresa precisa ter, com entregue/faltando em cada linha);
 * à direita o **documento do requisito escolhido**, com as ações e a prévia
 * atrás de um clique. O cabeçalho da empresa e a gestão do catálogo ficam fora
 * das colunas.
 */
export function renderValidityCompany(data, companyId, options = {}) {
  const processId = data?.process?.id || '';
  const companies = data?.companies || [];
  const { company, docs, catalogo, itens } = dadosDaFicha(data, companyId);

  if (!company) {
    return secoes(
      `<a class="backlink" href="#/terceiros/${encodeURIComponent(processId)}/empresas">${icon(
        'arrowLeft',
        13
      )} Empresas</a>`,
      emptyState({
        iconName: 'search',
        title: 'Empresa não encontrada',
        text: 'Ela pode ter sido excluída em outro dispositivo, ou ser de outro processo de validade.',
        action: `<a class="btn btn--secondary" href="#/terceiros/${encodeURIComponent(
          processId
        )}/empresas">Voltar para as empresas</a>`,
      })
    );
  }

  const painel = painelDaEmpresa(data, companyId, options);
  const faltando = itens.filter((item) => item.requisito && !item.docs.length).length;
  const emCobranca = docs.filter((doc) => doc.emCobranca).length;
  const semArquivo = docs.filter((doc) => doc.pendenteAnexo).length;

  return secoes(
    `<a class="backlink" href="#/terceiros/${encodeURIComponent(processId)}/empresas">${icon(
      'arrowLeft',
      13
    )} Empresas</a>`,
    `<div class="page__head">` +
      `<div class="page__head-copy">` +
      `<p class="eyebrow">Empresa</p>` +
      `<h2 class="page__title">${esc(company.name)}</h2>` +
      `<p class="page__sub">` +
      `<span>${esc(company.cnpj || 'CNPJ não informado')}</span>` +
      (company.contactName ? `<span aria-hidden="true">·</span><span>${esc(company.contactName)}</span>` : '') +
      (company.contactEmail
        ? `<span aria-hidden="true">·</span><a href="mailto:${esc(company.contactEmail)}">${esc(
            company.contactEmail
          )}</a>`
        : `<span aria-hidden="true">·</span><span>sem e-mail de contato</span>`) +
      // Telefone/WhatsApp (rodada 9): clicável como o e-mail, e é ele que a
      // cobrança usa quando o operador escolhe abrir o WhatsApp.
      (company.contactPhone
        ? `<span aria-hidden="true">·</span><a href="tel:${esc(
            String(company.contactPhone).replace(/[^\d+]/g, '')
          )}">${esc(company.contactPhone)}</a>`
        : '') +
      `<span aria-hidden="true">·</span><span>${plural(docs.length, 'documento', 'documentos')}</span>` +
      (semArquivo ? `<span aria-hidden="true">·</span><span>${fmtInt(semArquivo)} sem arquivo</span>` : '') +
      (emCobranca ? `<span aria-hidden="true">·</span><span>${fmtInt(emCobranca)} em cobrança</span>` : '') +
      `</p>` +
      (company.notes ? `<p class="validity-notes">${esc(company.notes)}</p>` : '') +
      `</div>` +
      `<div class="page__actions">` +
      `<button type="button" class="btn btn--secondary" data-action="validity-edit-company" data-id="${esc(
        company.id
      )}">${icon('pen', 15)} Editar empresa</button>` +
      `<button type="button" class="btn btn--danger" data-action="validity-delete-company" data-id="${esc(
        company.id
      )}">${icon('trash', 15)} Excluir</button>` +
      `</div></div>`,

    `<div class="workspace">` +
      `<aside class="queue" aria-label="Catálogo de requisitos da empresa">` +
      `<div class="queue__head">` +
      `<span class="queue__title">Catálogo <b>${catalogo.length}</b></span>` +
      `<span class="queue__status${faltando ? ' is-falta' : ''}">${
        faltando ? `${fmtInt(faltando)} faltando` : 'em dia'
      }</span>` +
      `</div>` +
      `<div class="queue__list">${
        itens.length
          ? itens.map((item, indice) => itemDoCatalogo(item, indice, item.id === painel.reqId)).join('')
          : `<div class="queue__empty">Nenhum requisito no catálogo desta empresa.</div>`
      }</div>` +
      `<div class="queue__foot">` +
      `<button type="button" class="btn btn--sm btn--secondary" data-action="validity-add-requirements" data-id="${esc(
        company.id
      )}">${icon('plus', 14)} Acrescentar</button>` +
      (companies.length > 1
        ? `<button type="button" class="btn btn--sm btn--ghost" data-action="validity-copy-catalog" data-id="${esc(
            company.id
          )}">${icon('copy', 14)} Copiar de outra</button>`
        : '') +
      `</div>` +
      `</aside>` +
      `<div class="ficha-doc" id="validity-ficha-doc" data-anima-lista data-req="${esc(painel.reqId || '')}">${
        painel.html
      }</div>` +
      `</div>`,

    `<p class="validity-foot">${icon('info', 13)} ` +
      `A trilha de cada documento registra criação, anexo, cobrança, renovação e edições — com data e autor. ` +
      `O catálogo da esquerda é o que a empresa precisa ter; cada linha abre o seu documento aqui ao lado.` +
      `</p>`
  );
}

/* -------------------------------------------------- carregando e erro */

export function renderValidityLoading() {
  return secoes(
    `<div class="empty"><span class="empty__icon">${icon('clock', 21)}</span>` +
      `<h3>Abrindo a gestão de terceiros…</h3>` +
      `<p>Lendo processos, empresas, vocabulário de requisitos e documentos.</p></div>`
  );
}

export function renderValidityError(message) {
  return secoes(
    emptyState({
      iconName: 'alert',
      title: 'Não foi possível abrir a gestão de terceiros',
      text: `${message || 'O servidor não respondeu.'} O resto do SCAD continua funcionando normalmente.`,
      action: `<button type="button" class="btn btn--primary" data-action="validity-retry">${icon(
        'arrowRight',
        16
      )} Tentar de novo</button>`,
    })
  );
}
