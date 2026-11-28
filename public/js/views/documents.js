import {
  esc,
  fmtBytes,
  fmtDate,
  plural,
  relTime,
  stamp,
  bar,
  emptyState,
  fileKind,
  fileKindLabel,
  fileGlyph,
  fileExt,
} from '../ui.js';
import { icon, statusMark } from '../icons.js';
import {
  docById,
  docStats,
  docActivity,
  docFlag,
  orderComparator,
  criteriaSorted,
  overall,
  ui,
  reviewOfDoc,
  currentProfile,
  isRequirementsFlow,
  isItemDoc,
  childDocuments,
  statusLabelFor,
  correctionVersion,
  versionsOf,
} from '../store.js';
import { renderChecks, docTagHtml } from './checks.js';
import { correctionActionsHtml, versionsButtonHtml, correctionPillHtml } from './correction.js';

/** Lista principal (sem as evidências-filhas presas a um item). */
export function listableDocuments(state) {
  return (state?.documents || []).filter((d) => !d.itemId);
}

const FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'pending', label: 'Pendentes' },
  { id: 'done', label: 'Concluídos' },
  { id: 'flagged', label: 'Com apontamento' },
  { id: 'review', label: 'Revisão' },
  { id: 'approved', label: 'Aprovados' },
  { id: 'inactive', label: 'Inativos' },
];

/** Ordem da lista. "Parado há mais tempo" é o inverso de "Atividade recente". */
const ORDERS = [
  { id: 'default', label: 'Padrão (importação)' },
  { id: 'recent', label: 'Atividade recente' },
  { id: 'stale', label: 'Parado há mais tempo' },
  { id: 'name', label: 'Nome (A–Z)' },
];

/** A ordem combina com o que o revisor está olhando? (mostra a data da atividade) */
function orderByActivity() {
  return ui.docOrder === 'recent' || ui.docOrder === 'stale';
}

function docStamp(state, doc) {
  if (doc.active === false) return stamp('na', { label: 'Inativo' });
  const review = reviewOfDoc(state, doc.id);
  const st = docStats(state, doc.id);
  if (review.status === 'approved') return stamp('ok', { label: 'Aprovado' });
  if (review.status === 'attention') return stamp('nc', { label: 'Atenção' });
  if (doc.correction) return stamp('pending', { label: `Corrigido · v${correctionVersion(doc)}` });
  if (review.reopened) return stamp('pending', { label: 'Reaberta' });
  if (review.status === 'awaiting') return stamp('pending', { label: 'Revisão' });
  if (st.pointed) return stamp('nc', { label: 'Apontamento' });
  if (st.pending) return stamp('pending', { label: 'Em análise' });
  return stamp('ok', { label: 'Verificado' });
}

export function filterDocuments(state) {
  const query = ui.docQuery.trim().toLowerCase();
  const lista = listableDocuments(state)
    .map((doc, index) => ({ doc, index }))
    .filter(({ doc }) => {
      if (query && !doc.name.toLowerCase().includes(query)) return false;
      const flag = docFlag(state, doc.id);
      if (ui.docFilter === 'inactive') return flag === 'inactive';
      if (ui.docFilter === 'pending') return flag !== 'inactive' && docStats(state, doc.id).pending > 0;
      if (ui.docFilter === 'done') return flag !== 'inactive' && docStats(state, doc.id).pending === 0;
      if (ui.docFilter === 'flagged') return flag === 'flagged';
      if (ui.docFilter === 'review') {
        const review = reviewOfDoc(state, doc.id).status;
        return review === 'awaiting' || review === 'attention';
      }
      if (ui.docFilter === 'awaiting') return reviewOfDoc(state, doc.id).status === 'awaiting';
      if (ui.docFilter === 'attention') return reviewOfDoc(state, doc.id).status === 'attention';
      if (ui.docFilter === 'approved') return reviewOfDoc(state, doc.id).status === 'approved';
      return true;
    });

  // Datas em ISO comparam como texto: não precisa converter nada.
  const cmp = orderComparator(state);
  if (cmp) lista.sort((a, b) => cmp(a.doc, b.doc));
  return lista;
}

function filterCounts(state) {
  const listable = listableDocuments(state);
  const counts = { all: listable.length, pending: 0, done: 0, flagged: 0, review: 0, approved: 0, inactive: 0 };
  for (const doc of listable) {
    if (doc.active === false) {
      counts.inactive += 1;
      continue;
    }
    const st = docStats(state, doc.id);
    if (st.pending) counts.pending += 1;
    else counts.done += 1;
    if (st.pointed) counts.flagged += 1;
    const review = reviewOfDoc(state, doc.id).status;
    if (review === 'awaiting' || review === 'attention') counts.review += 1;
    if (review === 'approved') counts.approved += 1;
  }
  return counts;
}

export function renderDocumentsList(state) {
  const docs = filterDocuments(state);
  const counts = filterCounts(state);
  const listable = listableDocuments(state);
  const requirementsMode = isRequirementsFlow(state);

  if (!listable.length) {
    return requirementsMode
      ? emptyState({
          iconName: 'list',
          title: 'Nenhuma linha ainda',
          text: 'Adicione os itens desta lista (ex.: RMC, CASA DO ELETRICISTA) — nome livre — e vincule evidências e verificações.',
          action: `<button type="button" class="btn btn--primary" data-action="open-item-dialog">${icon('plus', 16)} Adicionar itens</button>`,
        })
      : emptyState({
          iconName: 'docs',
          title: 'Nenhum documento importado',
          text: 'Traga os arquivos deste processo — PDFs, imagens, planilhas ou textos. Cada um recebe uma verificação por critério.',
          action: `<button type="button" class="btn btn--primary" data-action="open-import">${icon('upload', 16)} Importar documentos</button>`,
        });
  }

  if (!docs.length) {
    return emptyState({
      iconName: 'search',
      title: requirementsMode ? 'Nenhuma linha neste filtro' : 'Nenhum documento neste filtro',
      text: requirementsMode ? 'Ajuste a busca ou volte para todas as linhas.' : 'Ajuste a busca ou volte para todos os documentos.',
      action: `<button type="button" class="btn btn--secondary" data-action="clear-doc-filters">Limpar busca e filtros</button>`,
    });
  }

  const rows = docs
    .map(({ doc, index }) => {
      const isItem = isItemDoc(doc);
      const children = isItem ? childDocuments(state, doc.id) : [];
      const st = docStats(state, doc.id);
      const kind = isItem ? 'item' : fileKind(doc.name, doc.mime);
      const inactive = doc.active === false;
      const dots = inactive
        ? criteriaSorted(state)
            .map(() => `<span class="docrow__dot docrow__dot--off" title="Verificação suspensa">—</span>`)
            .join('')
        : criteriaSorted(state)
            .map((criterion) => {
              const check = state.checks.find((c) => c.docId === doc.id && c.criterionId === criterion.id);
              const status = check?.status || 'pending';
              return (
                `<span class="docrow__dot" title="${esc(criterion.label)}: ${esc(statusLabelFor(state, status))}">` +
                `${statusMark(status, 13)}</span>`
              );
            })
            .join('');

      // O arquivo (ou as evidências do item) pode ser visto direto da lista,
      // sem abrir o documento e sem baixar nada.
      const previa = isItem
        ? children.length
          ? `<button type="button" class="docrow__peek" data-action="item-preview" data-id="${doc.id}" ` +
            `title="Ver as evidências deste item" aria-label="Ver as evidências de ${esc(doc.name)}">` +
            `${icon('docs', 15)}</button>`
          : ''
        : `<button type="button" class="docrow__peek" data-action="doc-preview" data-id="${doc.id}" ` +
          `title="Ver o arquivo sem baixar" aria-label="Ver o arquivo ${esc(doc.name)}">` +
          `${icon('external', 15)}</button>`;

      // Ordenando por atividade, a data que interessa é a da última mexida
      // (verificação, correção, reabertura), não a da importação.
      const quando = orderByActivity()
        ? `última atividade ${esc(relTime(docActivity(state, doc.id)))}`
        : esc(fmtDate(doc.addedAt));

      return (
        `<div class="docrow${inactive ? ' is-inactive' : ''}" data-doc-id="${doc.id}">` +
        `<a class="docrow__hit" href="#/documentos/${doc.id}" aria-label="Abrir ${esc(doc.name)}"></a>` +
        `<span class="docrow__index">${String(index + 1).padStart(2, '0')}</span>` +
        `<span class="docrow__icon docrow__icon--${kind}">${isItem ? icon('list', 15) : fileGlyph(kind, 15)}` +
        `<span class="docrow__ext">${esc(isItem ? '#' : fileExt(doc.name))}</span></span>` +
        `<span class="docrow__main">` +
        `<span class="docrow__name">${esc(doc.name)}</span>` +
        `<span class="docrow__meta">${
          inactive
            ? `<b>Inativo</b> <i>·</i> ${esc(doc.inactiveReason || 'sem motivo registrado')}`
            : isItem
              ? `Item de listagem <i>·</i> ${children.length} ${children.length === 1 ? 'evidência' : 'evidências'} <i>·</i> ${st.done}/${st.total} verificações <i>·</i> ${quando}`
              : `${esc(fileKindLabel(kind))} <i>·</i> ${fmtBytes(doc.size)} <i>·</i> ${st.done}/${st.total} verificações <i>·</i> ${quando}`
        }</span>` +
        `</span>` +
        `<span class="docrow__dots" aria-hidden="true">${dots}</span>` +
        `<span class="docrow__progress"><span>${inactive ? '—' : `${st.pct}%`}</span>${bar(
          inactive ? 0 : st.done,
          inactive ? 0 : st.total,
          { thin: true, label: 'Progresso' }
        )}</span>` +
        `<span class="docrow__stamp">${docStamp(state, doc)}</span>` +
        `<span class="docrow__actions">${previa}` +
        `<a class="docrow__go" href="#/documentos/${doc.id}" aria-hidden="true" tabindex="-1">${icon('chevronRight', 15)}</a>` +
        `</span>` +
        `</div>`
      );
    })
    .join('');

  return `<div class="doclist card">${rows}</div>`;
}

export function renderDocuments(state) {
  const counts = filterCounts(state);
  const crit = criteriaSorted(state);
  const s = overall(state);
  // A faixa de revisão do painel abre já filtrado por “aguardando” ou “atenção”;
  // na barra de filtros ambos aparecem como o filtro “Revisão”.
  const activeFilter = ui.docFilter === 'awaiting' || ui.docFilter === 'attention' ? 'review' : ui.docFilter;
  const subFilter =
    ui.docFilter === 'awaiting'
      ? 'Aguardando revisão'
      : ui.docFilter === 'attention'
        ? 'Atenção'
        : ui.docFilter === 'approved'
          ? 'Aprovados'
          : null;

  const requirementsMode = isRequirementsFlow(state);
  const listable = listableDocuments(state);
  const tabs = FILTERS.map(
    (filter) =>
      `<button type="button" data-action="filter-docs" data-filter="${filter.id}" ` +
      `aria-pressed="${activeFilter === filter.id}">${esc(filter.label)}` +
      `<span class="segmented__count">${counts[filter.id]}</span></button>`
  ).join('');

  const filterNote = subFilter
    ? `<div class="filter-note"><span>Mostrando: <b>${esc(subFilter)}</b></span>` +
      `<button type="button" class="filter-note__clear" data-action="filter-docs" data-filter="all">ver todos</button></div>`
    : '';

  return (
    `<div class="page page--documents">` +
    `<div class="page__head">` +
    `<div class="page__head-copy"><p class="eyebrow">${requirementsMode ? 'Planilha' : 'Acervo'}</p>` +
    `<h2 class="page__title">${requirementsMode ? 'Itens' : 'Documentos'}</h2>` +
    `<p class="page__sub">${plural(listable.length, requirementsMode ? 'item' : 'arquivo', requirementsMode ? 'itens' : 'arquivos')} ` +
    `<span aria-hidden="true">·</span> ${plural(s.total, 'verificação', 'verificações')} ` +
    `<span aria-hidden="true">·</span> ${plural(crit.length, 'critério', 'critérios')}</p></div>` +
    `<div class="page__actions">` +
    `<label class="search">${icon('search', 16)}` +
    `<input type="search" data-filter="doc-query" value="${esc(ui.docQuery)}" ` +
    `placeholder="${requirementsMode ? 'Buscar item…' : 'Buscar documento…'}" aria-label="${requirementsMode ? 'Buscar item' : 'Buscar documento'}"></label>` +
    (requirementsMode
      ? `<button type="button" class="btn btn--primary" data-action="open-item-dialog">${icon('plus', 16)} Adicionar itens</button>`
      : `<button type="button" class="btn btn--primary" data-action="open-import">${icon('upload', 16)} Importar</button>`) +
    `</div></div>` +
    (listable.length
      ? `<div class="toolbar">` +
        `<div class="segmented" role="group" aria-label="Filtrar documentos">${tabs}</div>` +
        `<div class="toolbar__right">` +
        `<label class="toolbar__order"><span>Ordem</span>` +
        `<select data-filter="doc-order" aria-label="Ordenar os documentos">${ORDERS.map(
          (ordem) =>
            `<option value="${ordem.id}"${ui.docOrder === ordem.id ? ' selected' : ''}>${esc(ordem.label)}</option>`
        ).join('')}</select></label>` +
        `<span class="toolbar__count" id="doc-results">${filterDocuments(state).length} de ${listable.length}</span>` +
        `</div></div>`
      : '') +
    filterNote +
    `<div id="doclist" data-anima-lista>${renderDocumentsList(state)}</div>` +
    `</div>`
  );
}

export function renderDocument(state, docId) {
  const doc = docById(state, docId);
  if (!doc) {
    return (
      `<div class="page">` +
      `<a class="backlink" href="#/documentos">${icon('arrowLeft', 13)} Documentos</a>` +
      emptyState({
        iconName: 'file',
        title: 'Documento não encontrado',
        text: 'Ele pode ter sido removido em outro dispositivo.',
        action: `<a class="btn btn--secondary" href="#/documentos">Voltar para documentos</a>`,
      }) +
      `</div>`
    );
  }

  const listable = listableDocuments(state);
  const isItem = isItemDoc(doc);
  const children = isItem ? childDocuments(state, doc.id) : [];
  const index = Math.max(0, listable.findIndex((d) => d.id === doc.id));
  const st = docStats(state, doc.id);
  const kind = isItem ? 'item' : fileKind(doc.name, doc.mime);
  const review = reviewOfDoc(state, doc.id);
  const canApprove = currentProfile(state)?.role === 'reviewer' && review.status === 'awaiting';
  const typeLabel = isItem ? 'Item de listagem' : fileKindLabel(kind);

  return (
    `<div class="page page--document">` +
    `<a class="backlink" href="#/documentos">${icon('arrowLeft', 13)} Documentos</a>` +
    `<div class="doc-head">` +
    `<div class="doc-head__copy">` +
    `<p class="eyebrow">${isItem ? 'Item' : 'Documento'} ${index + 1} de ${listable.length} · ${esc(typeLabel)}</p>` +
    `<h2 class="doc-head__title">${esc(doc.name)}</h2>` +
    `<p class="page__sub">${isItem ? `${children.length} ${children.length === 1 ? 'evidência' : 'evidências'}` : `${fmtBytes(doc.size)}`} <span aria-hidden="true">·</span> importado em ${esc(
      fmtDate(doc.addedAt)
    )} <span aria-hidden="true">·</span> <span data-doc-summary>${
      doc.active === false ? 'Inativo' : `${st.done}/${st.total} verificações`
    }</span> <span aria-hidden="true">·</span> ${docTagHtml(state, doc)}${
      versionsOf(doc).length ? ` <span aria-hidden="true">·</span> ${versionsButtonHtml(doc)}` : ''
    }</p>` +
    `</div>` +
    `<div class="page__actions">` +
    (canApprove
      ? `<button type="button" class="btn btn--primary" data-action="review-approve" data-id="${doc.id}">${icon(
          'check',
          15
        )} Aprovar documento</button>`
      : '') +
    `<a class="btn ${canApprove ? 'btn--secondary' : 'btn--primary'}" href="#/analisar/${doc.id}">${icon(
      'analyze',
      16
    )} Ir para a bancada</a>` +
    (isItem
      ? ''
      : `<button type="button" class="btn btn--secondary" data-action="doc-preview" data-id="${doc.id}">${icon(
          'external',
          15
        )} Ver arquivo</button>`) +
    correctionActionsHtml(state, doc, review) +
    `<button type="button" class="btn ${doc.active === false ? 'btn--secondary' : 'btn--ghost'}" ` +
    `data-action="doc-toggle-active" data-id="${doc.id}">${icon('power', 15)} ${
      doc.active === false ? 'Reativar' : 'Inativar'
    }</button>` +
    `<button type="button" class="iconbtn" data-action="doc-rename" data-id="${doc.id}" aria-label="Renomear documento" title="Renomear">${icon(
      'pen',
      17
    )}</button>` +
    `<button type="button" class="iconbtn iconbtn--danger" data-action="doc-delete" data-id="${doc.id}" aria-label="Excluir documento" title="Excluir">${icon(
      'trash',
      17
    )}</button>` +
    `</div></div>` +
    (doc.active === false
      ? `<div class="doc-inactive-banner">${icon('pause', 16)}<div><strong>Documento inativo — verificação suspensa</strong>` +
        `<span>${esc(doc.inactiveReason || 'Sem motivo registrado')}</span></div></div>`
      : '') +
    (doc.reopen
      ? `<div class="doc-reopen-banner">${icon('arrowLeft', 16)}<div><strong>Revisão reaberta por ${esc(
          doc.reopen.byName || 'revisor'
        )}</strong>` +
        `<span>${esc(doc.reopen.reason)} · ${esc(fmtDate(doc.reopen.at))}</span></div></div>`
      : '') +
    (correctionPillHtml(doc)
      ? `<div class="doc-correction-banner">${icon('file', 16)}<div><strong>Correção aguardando revisão</strong>` +
        `<span>${esc(doc.correction.name)} · ${fmtBytes(doc.correction.size)} · enviada por ${esc(
          doc.correction.byName || 'alguém'
        )} em ${esc(fmtDate(doc.correction.addedAt))}.</span>` +
        `<span>${esc(
          currentProfile(state)?.role === 'reviewer'
            ? 'Compare o antes e o depois e aprove a nova versão.'
            : 'O revisor compara o antes e o depois antes de aprovar.'
        )}</span></div></div>`
      : '') +
    `<section class="card checks" aria-label="Verificações do documento">` +
    renderChecks(state, doc) +
    `</section>` +
    `</div>`
  );
}
