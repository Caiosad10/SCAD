/**
 * Módulo **Gestão de Terceiros** (controle de validade) — estado, carga e ações.
 *
 * Por que fora do `store.js`: o payload do módulo não vem no `/api/state` (um
 * processo com centenas de verificações já entrega dezenas de KB no iPad). Ele
 * tem endpoint próprio e vive em uma variável de módulo — nunca se mistura com
 * o estado do fluxo documental.
 *
 * Escopo de leitura (revisões 2 e 3): cada empresa pertence a **um processo** de
 * validade, então o módulo carrega por rota, não de uma vez:
 *
 *   `#/terceiros`                        → só a lista de processos (payload leve);
 *   `#/terceiros/<pid>/<aba>`            → o processo, as empresas e os documentos;
 *   `#/terceiros/<pid>/empresas/<cid>`   → o mesmo, recortado para uma empresa.
 *
 * Fluxo de carga: `app.js` chama `validityScreen(ui.route)` para desenhar
 * (síncrono) e `ensureValidityLoaded()` a cada render. Enquanto a resposta não
 * chega, a tela mostra o estado de carregamento; quando chega, `refresh()`
 * redesenha. Nenhum dado é recalculado aqui: `faixa`, `diasRestantes`,
 * `pendenteAnexo`, `descarteEm` e `stats` vêm prontos do servidor.
 */
import { api } from './api.js';
import { ui } from './store.js';
import {
  esc,
  fmtBytes,
  fmtTime,
  plural,
  toast,
  openSheet,
  confirmSheet,
  copyText,
  baixarCsv,
  debounce,
  animarTroca,
  semMovimento,
} from './ui.js';
import { icon } from './icons.js';
import { filtrosDoVencimento, hashCanonico, hashVencimentos } from './routes.js';
import { previaDoArquivo } from './preview.js';
import {
  renderValidityProcesses,
  renderValidityPanel,
  renderValidityCompanies,
  renderValiditySettings,
  renderValidityResults,
  renderValidityCompany,
  painelDaEmpresa,
  renderValidityDeadlines,
  renderValidityDeadlineList,
  renderValidityDeadlineFilters,
  renderValidityCobrancaFilter,
  renderValidityLoading,
  renderValidityError,
  campoPeriodicidade,
  prazoDaOpcao,
  prazoTexto,
  linhasCsvValidade,
  dataBR,
  diasTexto,
} from './views/validity.js';

const MAX_ARQUIVO = 32 * 1024 * 1024;
const MESES_PADRAO = 12;
const RETENCAO_PADRAO = 60;
/** As abas de um processo de validade — as mesmas de `routes.js` (revisão 3). */
const ABAS = ['painel', 'empresas', 'vencimentos', 'ajustes'];

/* ----------------------------------------------------------------- estado */

const view = {
  data: null,
  /** Chave do escopo que está na tela: `lista` | `processo:<pid>` | `empresa:<pid>:<cid>`. */
  scope: null,
  error: null,
  loading: false,
  dirty: false,
  routeKey: null,
  query: '',
  filter: 'all',
  /**
   * Seletor do Painel: `tudo` (união) · `vencendo` · `entregar` · `anexar` — a
   * partição da lista, cada célula com o número exato de linhas que abre.
   */
  pendMode: 'tudo',
  /** Busca da aba Vencimentos — a última tecla digitada, antes de virar endereço. */
  busca: '',
  /** Chave dos filtros de Vencimentos que o endereço mandou (para reancorar a busca). */
  vencKey: null,
  /**
   * Requisito escolhido no **seletor da ficha** (a coluna da esquerda): o id do
   * requisito do catálogo, ou `__fora__`/`__sem__` para os grupos sem requisito
   * no catálogo. Vive na memória, como a posição de trabalho da bancada — o
   * endereço continua sendo só o da empresa.
   */
  fichaReq: null,
};

let loadToken = 0;
let refreshFn = () => {};
let navigateFn = () => {};

/** `app.js` injeta como redesenhar a tela e como navegar (evita import circular). */
export function configureValidity({ refresh, navigate } = {}) {
  if (typeof refresh === 'function') refreshFn = refresh;
  if (typeof navigate === 'function') navigateFn = navigate;
}

export const isValidityRoute = (route = ui.route) =>
  route?.name === 'terceiros' || route?.name === 'terceiro';

/** O que a rota pede do servidor. Toda a tela sai daqui. */
function escopoDaRota(route = ui.route) {
  if (!route || route.name !== 'terceiro' || !route.id) {
    return { kind: 'lista', key: 'lista', processId: null, companyId: null, tab: null };
  }
  const processId = route.id;
  const tab = ABAS.includes(route.tab) ? route.tab : 'painel';
  if (tab === 'empresas' && route.empresa) {
    return { kind: 'empresa', key: `empresa:${processId}:${route.empresa}`, processId, companyId: route.empresa, tab };
  }
  return { kind: 'processo', key: `processo:${processId}`, processId, companyId: null, tab };
}

/** Escopo que um payload do servidor representa (para aproveitar a resposta da mutação). */
function escopoDoPayload(data) {
  if (!data) return null;
  if (data.company?.id) return `empresa:${data.process?.id || ''}:${data.company.id}`;
  if (data.process?.id) return `processo:${data.process.id}`;
  return 'lista';
}

const opcoes = () => ({ query: view.query, filter: view.filter });
const opcoesPainel = () => ({ pendMode: view.pendMode });

/**
 * Filtros de Vencimentos: **o endereço manda** (faixa, empresa, requisito e
 * busca), e a busca digitada vive em `view.busca` até virar endereço. Quando a
 * rota muda de recorte, a busca é reancorada no que o endereço diz — é o que faz
 * um link colado abrir exatamente a lista de quem mandou.
 */
function opcoesVencimento(route = ui.route) {
  const filtros = filtrosDoVencimento(route);
  const chave = `${route?.id || ''}|${filtros.faixa || ''}|${filtros.empresa || ''}|${
    filtros.requisito || ''
  }|${filtros.busca || ''}`;
  if (view.vencKey !== chave) {
    view.vencKey = chave;
    view.busca = filtros.busca || '';
  }
  return { ...filtros, busca: view.busca };
}

/* ------------------------------------------------------------ render/view */

/** HTML da área do módulo. Sempre responde uma string — `renderView` é síncrono. */
export function validityScreen(route = ui.route) {
  if (view.error) return renderValidityError(view.error);
  const escopo = escopoDaRota(route);
  const data = view.data;
  if (!data || view.scope !== escopo.key) return renderValidityLoading();
  if (escopo.kind === 'empresa') {
    return renderValidityCompany(data, escopo.companyId, { fichaReq: view.fichaReq });
  }
  if (escopo.kind === 'processo') {
    switch (escopo.tab) {
      case 'empresas':
        return renderValidityCompanies(data, opcoes());
      case 'vencimentos':
        return renderValidityDeadlines(data, opcoesVencimento(route));
      case 'ajustes':
        return renderValiditySettings(data);
      default:
        return renderValidityPanel(data, opcoesPainel());
    }
  }
  return renderValidityProcesses(data);
}

/**
 * Cabeçalho de contexto do processo de validade (mesmo desenho do cabeçalho de
 * um processo de Coleções: nome do ambiente, nome do processo, voltar e números).
 * Devolve `null` fora de um processo — aí o masthead fica na versão simples.
 */
export function validityMasthead(route = ui.route) {
  if (route?.name !== 'terceiro' || !route.id) return null;
  const process = view.data?.process?.id === route.id ? view.data.process : null;
  const nome =
    process?.name ||
    (view.data?.processes || []).find((item) => item.id === route.id)?.name ||
    'Processo de validade';
  const stats = process?.stats;
  const sep = `<span aria-hidden="true">·</span>`;
  const meta = stats
    ? `<span>${plural(stats.companies || 0, 'empresa', 'empresas')}</span>${sep}` +
      `<span>${plural(stats.docs || 0, 'documento', 'documentos')}</span>${sep}` +
      `<span><b>${stats.criticos || 0}</b> ${stats.criticos === 1 ? 'crítico' : 'críticos'}</span>${sep}` +
      `<span>${plural(stats.pendencias || 0, 'pendência', 'pendências')}</span>`
    : '';
  return { title: String(nome), metaHtml: meta };
}

/** Só a lista de empresas — redesenho parcial enquanto se digita a busca. */
function refreshResultados() {
  const host = document.getElementById('validity-results');
  if (host && view.data && view.scope) host.innerHTML = renderValidityResults(view.data, opcoes());
}

/**
 * Redesenho parcial da aba Vencimentos: a lista e as contagens das faixas
 * (elas mudam com a busca). Trocar o HTML inteiro a cada tecla perderia o foco
 * do campo — o mesmo cuidado da busca de Empresas.
 */
function refreshVencimentos() {
  if (!view.data || !view.scope) return;
  const opcoesVenc = opcoesVencimento();
  const lista = document.getElementById('validity-venc-results');
  if (lista) lista.innerHTML = renderValidityDeadlineList(view.data, opcoesVenc);
  const faixas = document.getElementById('validity-venc-faixas');
  if (faixas) faixas.innerHTML = renderValidityDeadlineFilters(view.data, opcoesVenc);
  const cobranca = document.getElementById('validity-venc-cobranca');
  if (cobranca) cobranca.innerHTML = renderValidityCobrancaFilter(view.data, opcoesVenc);
}

/**
 * Redesenho parcial da coluna direita da ficha: o documento do requisito
 * escolhido no seletor da esquerda. Só a coluna direita troca — o catálogo, o
 * cabeçalho da empresa e o que estiver aberto em qualquer gaveta ficam onde
 * estão. A marcação da linha escolhida é atualizada aqui também.
 */
function refreshFichaDoc() {
  const host = document.getElementById('validity-ficha-doc');
  if (!host || !view.data) return;
  const escopo = escopoDaRota();
  if (escopo.kind !== 'empresa') return;
  const painel = painelDaEmpresa(view.data, escopo.companyId, { fichaReq: view.fichaReq });
  host.dataset.req = painel.reqId || '';
  host.innerHTML = painel.html;
  // Só a coluna da direita muda: ela entra com a transição curta e o catálogo da
  // esquerda fica parado (é o que mostra que a troca foi ali, não de tela).
  animarTroca(host);
  montarPreviasDaFicha();
  for (const botao of document.querySelectorAll('[data-action="validity-ficha-req"]')) {
    const atual = botao.dataset.req === (painel.reqId || '');
    botao.classList.toggle('is-current', atual);
    botao.setAttribute('aria-current', String(atual));
  }
}

/**
 * Monta as prévias que precisam de JavaScript: `.docx` (desenhado pelo
 * docx-preview, com os desenhos do Visio vindos do servidor) e `.doc` (lido
 * como texto). O render da tela é uma string, então esses dois só aparecem
 * depois que o HTML entra na tela — é o mesmo caminho da gaveta. PDF e imagem já
 * vêm prontos do render e não fazem nada aqui.
 *
 * Chamado pelo `app.js` logo depois de pintar a tela (`renderAll`) e pela troca
 * de requisito da ficha.
 */
export function montarPreviasDaFicha() {
  for (const alvo of document.querySelectorAll('#validity-ficha-doc [data-previa]')) {
    const previa = previaDoArquivo(
      alvo.dataset?.nome || '',
      alvo.dataset?.mime || '',
      alvo.dataset?.url || ''
    );
    previa?.montar?.(alvo);
  }
}

/**
 * Abrir/fechar a linha do Painel com **altura de verdade**.
 *
 * O `<details>` sozinho mostra o conteúdo de uma vez: a seta gira com transição,
 * mas o texto aparece seco. Aqui o clique no resumo é interceptado e a altura é
 * animada nos dois sentidos — e o `open` só cai no fim do fechamento, senão o
 * navegador esconderia o conteúdo antes de a animação terminar.
 *
 * Chamado pelo `app.js` logo depois de pintar a tela, junto do
 * `montarPreviasDaFicha`.
 */
export function montarLinhasExpansivas() {
  for (const caixa of document.querySelectorAll('.validity-reqline__box')) {
    const resumo = caixa.querySelector('summary');
    if (!resumo || resumo.dataset.expansivel === 'ligado') continue;
    resumo.dataset.expansivel = 'ligado';
    resumo.addEventListener('click', (evento) => {
      evento.preventDefault();
      alternarLinha(caixa);
    });
  }
}

function alternarLinha(caixa) {
  const corpo = caixa.querySelector('.validity-reqline__body');
  if (!corpo || typeof corpo.animate !== 'function' || semMovimento()) {
    caixa.open = !caixa.open;
    return;
  }
  if (caixa.open) {
    const altura = corpo.getBoundingClientRect().height;
    const animacao = corpo.animate(
      [
        { height: `${altura}px`, opacity: 1 },
        { height: '0px', opacity: 0 },
      ],
      { duration: 170, easing: 'cubic-bezier(0.4, 0, 0.9, 0.4)' }
    );
    Promise.resolve(animacao.finished)
      .catch(() => {})
      .then(() => {
        caixa.open = false;
      });
    return;
  }
  caixa.open = true;
  const altura = corpo.getBoundingClientRect().height;
  corpo.animate(
    [
      { height: '0px', opacity: 0 },
      { height: `${altura}px`, opacity: 1 },
    ],
    { duration: 190, easing: 'cubic-bezier(0.2, 0.7, 0.25, 1)' }
  );
}

/**
 * O recorte de Vencimentos é endereço, então trocar filtro é navegar — e é o que
 * deixa o link copiável. Vale para o botão de faixa e para os seletores de
 * empresa e requisito; a busca digitada usa o caminho silencioso abaixo.
 */
function irParaVencimentos(patch = {}) {
  const rota = ui.route || {};
  if (rota.name !== 'terceiro' || !rota.id) return;
  const atuais = filtrosDoVencimento(rota);
  const proximo = { ...atuais, ...patch };
  navigateFn(hashVencimentos(rota.id, proximo));
}

/**
 * A busca digitada entra no endereço sem empilhar histórico e sem redesenhar a
 * tela a cada tecla: o redesenho é parcial e o `replaceState` acontece depois da
 * pausa. `ui.route` é atualizado na hora para o próximo render não reancorar a
 * busca no valor antigo do endereço.
 */
const sincronizarEnderecoDaBusca = debounce(() => {
  const rota = ui.route || {};
  if (rota.name !== 'terceiro' || rota.tab !== 'vencimentos') return;
  const alvo = hashCanonico({ ...rota, busca: view.busca || null });
  if (alvo && location.hash !== alvo) history.replaceState(null, '', alvo);
}, 400);

/* ------------------------------------------------------------------ carga */

export async function loadValidity(escopo = escopoDaRota(), { force = false } = {}) {
  if (view.loading && !force) return view.data;
  const meu = (loadToken += 1);
  view.loading = true;
  view.error = null;
  try {
    const data = await api.validityState({ processId: escopo.processId, companyId: escopo.companyId });
    if (meu !== loadToken) return null;
    view.data = data;
    view.scope = escopo.key;
    view.dirty = false;
    view.error = null;
  } catch (err) {
    if (meu !== loadToken) return null;
    view.error = err?.message || 'O servidor não respondeu.';
  } finally {
    if (meu === loadToken) view.loading = false;
  }
  // Redesenha depois de liberar `loading`: se a pessoa abriu a ficha enquanto a
  // matriz carregava, o próprio redesenho dispara a leitura da empresa certa.
  // `semAnimacao`: os dados chegando não é "troca no lugar" — a animação da lista
  // aqui seria uma segunda animação em cima do fade de entrada da tela.
  // `cascata`: nas telas de Terceiros a primeira pintura é vazia; é esta, com o
  // conteúdo na mão, que deve entrar em cascata.
  refreshFn({ semAnimacao: true, cascata: true });
  return view.data;
}

/**
 * Chamada a cada render. Só busca quando faz sentido: entrou na área, trocou de
 * processo/aba/empresa, perdeu o dado ou alguém marcou `dirty` depois de uma
 * mutação. Depois de um erro não insiste sozinha — quem tenta de novo é o botão.
 */
export function ensureValidityLoaded() {
  const route = ui.route;
  if (!isValidityRoute(route)) {
    view.routeKey = null;
    return;
  }
  const escopo = escopoDaRota(route);
  if (view.routeKey !== escopo.key) {
    view.routeKey = escopo.key;
    view.dirty = true;
    view.error = null;
  }
  if (view.loading || view.error) return;
  if (view.data && view.scope === escopo.key && !view.dirty) return;
  loadValidity(escopo);
}

/** Badge da cápsula: vencidos + emergência (≤30) + urgência (≤60) do processo aberto. */
export function validityNavBadge() {
  const counts = view.data?.counts;
  if (!counts) return 0;
  return (counts.vencido || 0) + (counts.emergencia || 0) + (counts.urgencia || 0);
}

/**
 * Sincronia de fundo do módulo (o `app.js` chama enquanto o ambiente de
 * terceiros está aberto): se a revisão do banco mudou — outro dispositivo
 * cadastrou empresa, anexou arquivo, cobrou — a tela é redesenhada em silêncio.
 * Não mostra toast: a mensagem de "atualizado de outro dispositivo" é do fluxo
 * documental e aqui só apareceria por causa de mudança alheia.
 */
export async function validitySyncCheck() {
  if (!isValidityRoute() || view.loading || view.error) return false;
  const escopo = escopoDaRota();
  try {
    const data = await api.validityState({ processId: escopo.processId, companyId: escopo.companyId });
    if (!data || data.rev === view.data?.rev) return false;
    view.data = data;
    view.scope = escopo.key;
    view.dirty = false;
    refreshFn();
    return true;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------- utilidades */

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Depois de qualquer mutação: se o servidor devolveu o payload já recortado para
 * a tela em que estamos, usa direto; senão busca de novo (uma empresa mudou de
 * faixa e os contadores do processo precisam de outra leitura).
 */
async function syncAfterMutation(res) {
  const escopo = escopoDaRota();
  const next = res?.state || null;
  if (next && escopoDoPayload(next) === escopo.key) {
    view.data = next;
    view.scope = escopo.key;
    view.dirty = false;
    view.error = null;
    refreshFn();
    return;
  }
  await loadValidity(escopo, { force: true });
}

/** Recarrega a tela atual depois de navegar (a rota nova manda no escopo). */
async function recarregar() {
  await loadValidity(escopoDaRota(), { force: true });
}

function buscarDoc(docId) {
  return (view.data?.docs || []).find((doc) => doc.id === docId) || null;
}

function buscarEmpresa(companyId) {
  const data = view.data || {};
  if (data.company?.id === companyId) return data.company;
  return (data.companies || []).find((item) => item.id === companyId) || null;
}

function requisitosGlobais() {
  return view.data?.requirements || [];
}

function processoAtual() {
  return view.data?.process || null;
}

function catalogoDaEmpresa(company) {
  return company?.requirementIds || [];
}

/** Aviso em gaveta para o que o servidor recusa com uma regra (409 etc.). */
function avisoSheet({ title, eyebrow = '', message, tone = '' }) {
  const dialog = openSheet({
    title,
    eyebrow,
    body: `<p class="sheet__note${tone ? ` sheet__note--${tone}` : ''}">${message}</p>`,
    footer: `<button type="button" class="btn btn--primary" data-close>Entendi</button>`,
  });
  dialog.querySelector('[data-close]')?.addEventListener('click', () => dialog.close());
}

/* ------------------------------------------------------- campos e pickers */

function campo({ id, label, optional = false, hint = '', control }) {
  return (
    `<div class="field"><label for="${id}">${esc(label)}` +
    (optional ? ` <span class="field__optional">opcional</span>` : '') +
    `</label>${control}${hint ? `<p class="field__hint">${hint}</p>` : ''}</div>`
  );
}

function inputText({ id, value = '', placeholder = '', maxlength = 160, type = 'text', extra = '' }) {
  return (
    `<input id="${id}" type="${type}" maxlength="${maxlength}" value="${esc(value)}" ` +
    `placeholder="${esc(placeholder)}" autocomplete="off" ${extra}>`
  );
}

function inputNumber({ id, value = '', min = 1, max = 1200 }) {
  return (
    `<input id="${id}" type="number" min="${min}" max="${max}" inputmode="numeric" ` +
    `value="${esc(String(value))}">`
  );
}

/**
 * Seleção de requisitos por chips (o catálogo desta empresa). O conjunto
 * marcado vive na closure do diálogo; aqui só se desenha e se alterna.
 */
function chipsRequisitos(dialog, selecionados) {
  const host = dialog.querySelector('[data-req-chiphost]');
  const contador = dialog.querySelector('[data-req-chipcount]');
  if (!host) return { render: () => {} };
  const render = () => {
    const lista = requisitosGlobais();
    host.innerHTML = lista.length
      ? `<div class="req-picker">` +
        lista
          .map((req) => {
            const on = selecionados.has(req.id);
            return (
              `<button type="button" class="chip${on ? ' chip--on' : ''}" ` +
              `data-req-toggle="${esc(req.id)}" aria-pressed="${on}" ` +
              `title="${esc(req.hint || req.label)}">${icon(on ? 'check' : 'plus', 12)}` +
              `<span>${esc(req.label)}</span></button>`
            );
          })
          .join('') +
        `</div>`
      : `<p class="field__hint">O vocabulário do módulo está vazio: nenhum requisito para escolher.</p>`;
    if (contador) {
      contador.textContent = selecionados.size
        ? `${plural(selecionados.size, 'selecionado', 'selecionados')}`
        : 'nenhum selecionado';
    }
  };
  host?.addEventListener('click', (event) => {
    const alvo = event.target instanceof Element ? event.target.closest('[data-req-toggle]') : null;
    if (!alvo) return;
    const id = alvo.dataset.reqToggle;
    if (selecionados.has(id)) selecionados.delete(id);
    else selecionados.add(id);
    render();
  });
  render();
  return { render };
}

/** Dropzone de arquivo com leitura em base64 — mesmo formato do resto do SCAD. */
function campoArquivo({ titulo = 'Arraste o arquivo ou toque para selecionar', dica = '', botao = 'Selecionar arquivo' }) {
  return (
    `<div class="dropzone" data-file-dropzone role="button" tabindex="0" aria-label="${esc(titulo)}">` +
    `<span class="dropzone__icon">${icon('upload', 19)}</span>` +
    `<strong>${esc(titulo)}</strong>` +
    `<span>${esc(dica || 'PDF, imagens, planilhas e documentos · até 32 MB')}</span>` +
    `</div>` +
    `<input type="file" data-file-input class="sr-only" ` +
    `accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.doc,.docx,.xls,.xlsx,.csv,.txt">` +
    `<div class="correction-selected" data-file-selected hidden></div>` +
    `<div class="field__hint">Até 32 MB. O arquivo fica guardado com o documento, aqui no SCAD.</div>`
  );
}

function wireArquivo(dialog, onChange = null) {
  const input = dialog.querySelector('[data-file-input]');
  const dropzone = dialog.querySelector('[data-file-dropzone]');
  const host = dialog.querySelector('[data-file-selected]');
  let file = null;
  const mostrar = () => {
    if (!host) return;
    if (!file) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    host.innerHTML =
      `${icon('file', 14)}<span class="correction-selected__name">${esc(file.name)}</span>` +
      `<span class="correction-selected__size">${esc(fmtBytes(file.size))}</span>`;
  };
  const selecionar = (proximo) => {
    if (!proximo) return;
    if (proximo.size > MAX_ARQUIVO) {
      toast(`Arquivo acima de 32 MB (${fmtBytes(proximo.size)}).`, 'err');
      return;
    }
    file = proximo;
    mostrar();
    if (typeof onChange === 'function') onChange(file);
  };
  const abrir = () => input?.click();
  dropzone?.addEventListener('click', abrir);
  dropzone?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      abrir();
    }
  });
  dropzone?.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('dropzone--over');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dropzone--over'));
  dropzone?.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('dropzone--over');
    selecionar(event.dataTransfer?.files?.[0]);
  });
  input?.addEventListener('change', () => {
    selecionar(input.files?.[0]);
    input.value = '';
  });
  return { pegar: () => file, limpar: () => { file = null; mostrar(); } };
}

/* --------------------------------------------------------------- processo */

function novoProcesso() {
  const dialog = openSheet({
    title: 'Novo processo de validade',
    eyebrow: 'Gestão de Terceiros',
    body:
      `<p class="sheet__note">Um processo reúne as empresas de um mesmo trabalho. Ele começa vazio: ` +
      `as empresas e os documentos entram depois, na aba <b>Empresas</b>.</p>` +
      campo({
        id: 'v-pr-new-name',
        label: 'Nome do processo',
        control: inputText({
          id: 'v-pr-new-name',
          placeholder: 'Ex.: Controle de Validade — Contratos 2026',
        }),
      }) +
      campo({
        id: 'v-pr-new-desc',
        label: 'Descrição',
        optional: true,
        control: `<textarea id="v-pr-new-desc" rows="2" maxlength="1000" placeholder="Que documentação entra neste processo…"></textarea>`,
      }),
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save>${icon('plus', 15)} Criar processo</button>`,
  });
  dialog.querySelector('#v-pr-new-name')?.focus();
  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());
  const salvar = dialog.querySelector('[data-save]');
  salvar?.addEventListener('click', async () => {
    const nome = (dialog.querySelector('#v-pr-new-name')?.value || '').trim();
    if (nome.length < 2) {
      toast('Dê um nome ao processo.', 'err');
      dialog.querySelector('#v-pr-new-name')?.focus();
      return;
    }
    salvar.disabled = true;
    try {
      const res = await api.validityAddProcess({
        name: nome,
        description: dialog.querySelector('#v-pr-new-desc')?.value || '',
      });
      const id = res?.process?.id || null;
      dialog.close();
      if (id) navigateFn(`#/terceiros/${id}/painel`);
      else await loadValidity(escopoDaRota(), { force: true });
      toast('Processo criado — cadastre a primeira empresa.');
    } catch (err) {
      salvar.disabled = false;
      toast(err.message, 'err');
    }
  });
}

async function salvarProcesso(form) {
  const id = form?.dataset?.id;
  if (!id) return;
  const nome = (form.querySelector('#v-pr-name')?.value || '').trim();
  if (nome.length < 2) {
    toast('Dê um nome ao processo.', 'err');
    form.querySelector('#v-pr-name')?.focus();
    return;
  }
  const botao = form.querySelector('[data-save]');
  if (botao) botao.disabled = true;
  try {
    const res = await api.validityUpdateProcess(id, {
      name: nome,
      description: form.querySelector('#v-pr-desc')?.value || '',
    });
    await syncAfterMutation(res);
    toast('Processo atualizado.');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    if (botao) botao.disabled = false;
  }
}

async function excluirProcesso(processId) {
  const process = processoAtual();
  if (!process || process.id !== processId) return;
  const stats = process.stats || {};
  const ok = await confirmSheet({
    title: 'Excluir processo?',
    eyebrow: process.name,
    danger: true,
    confirmLabel: 'Excluir processo',
    message:
      `<b>${esc(process.name)}</b> sai da gestão de terceiros junto com ` +
      `${plural(stats.companies || 0, 'empresa', 'empresas')} e ` +
      `${plural(stats.docs || 0, 'documento', 'documentos')}. Os arquivos anexados também são apagados. ` +
      `Não há como desfazer.`,
  });
  if (!ok) return;
  try {
    await api.validityDeleteProcess(processId);
    view.data = null;
    view.scope = null;
    view.dirty = true;
    navigateFn('#/terceiros');
    await recarregar();
    toast('Processo excluído.');
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* -------------------------------------------------------------- requisito */

function formularioRequisito({ requirement = null } = {}) {
  return (
    campo({
      id: 'v-req-label',
      label: 'Nome do requisito',
      control: inputText({
        id: 'v-req-label',
        value: requirement?.label || '',
        placeholder: 'Ex.: CND Trabalhista',
      }),
    }) +
    campo({
      id: 'v-req-hint',
      label: 'Observação',
      optional: true,
      hint: 'Aparece abaixo do nome, na lista — ajuda quem não conhece a sigla.',
      control: inputText({
        id: 'v-req-hint',
        value: requirement?.hint || '',
        placeholder: 'Ex.: emitida pela Justiça do Trabalho',
        maxlength: 400,
      }),
    }) +
    `<div class="form-row">` +
    `<div class="field"><label for="v-req-months">Atualização (meses)</label>` +
    inputNumber({ id: 'v-req-months', value: requirement?.validityMonths ?? MESES_PADRAO }) +
    `</div>` +
    `<div class="field"><label for="v-req-ret">Retenção (meses)</label>` +
    inputNumber({ id: 'v-req-ret', value: requirement?.retentionMonths ?? RETENCAO_PADRAO }) +
    `</div>` +
    `</div>`
  );
}

function abrirRequisito({ requirement = null } = {}) {
  const editando = Boolean(requirement);
  const dialog = openSheet({
    title: editando ? 'Editar requisito' : 'Novo requisito',
    eyebrow: 'Vocabulário do módulo',
    className: 'sheet--validity',
    body:
      `<p class="sheet__note">O vocabulário vale para <b>todos os processos</b> de validade: ` +
      `o requisito criado aqui pode ser marcado no catálogo de qualquer empresa.</p>` +
      formularioRequisito({ requirement }),
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save>${icon('check', 15)} ${
        editando ? 'Salvar requisito' : 'Criar requisito'
      }</button>`,
  });
  dialog.querySelector('#v-req-label')?.focus();
  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());
  const salvar = dialog.querySelector('[data-save]');
  salvar?.addEventListener('click', async () => {
    const label = (dialog.querySelector('#v-req-label')?.value || '').trim();
    if (label.length < 2) {
      toast('Dê um nome ao requisito.', 'err');
      dialog.querySelector('#v-req-label')?.focus();
      return;
    }
    const payload = {
      label,
      hint: (dialog.querySelector('#v-req-hint')?.value || '').trim(),
      validityMonths: Number(dialog.querySelector('#v-req-months')?.value) || null,
      retentionMonths: Number(dialog.querySelector('#v-req-ret')?.value) || null,
    };
    salvar.disabled = true;
    try {
      const res = editando
        ? await api.validityUpdateRequirement(requirement.id, payload)
        : await api.validityAddRequirement(payload);
      dialog.close();
      await syncAfterMutation(res);
      toast(editando ? 'Requisito atualizado.' : 'Requisito criado.');
    } catch (err) {
      salvar.disabled = false;
      toast(err.message, 'err');
    }
  });
}

/**
 * Excluir requisito: o servidor recusa com 409 quando alguma empresa ou algum
 * documento usa o requisito — e a recusa virou gaveta explicando, em vez do
 * toast seco (o usuário precisa saber o que remover antes).
 */
async function excluirRequisito(requirementId) {
  const requirement = requisitosGlobais().find((item) => item.id === requirementId);
  if (!requirement) return;
  const ok = await confirmSheet({
    title: 'Excluir requisito?',
    eyebrow: requirement.label,
    danger: true,
    confirmLabel: 'Excluir do vocabulário',
    message:
      `<b>${esc(requirement.label)}</b> sai do vocabulário do módulo. ` +
      `Se alguma empresa ou algum documento usar este requisito, o SCAD recusa a exclusão e diz o que remover antes.`,
  });
  if (!ok) return;
  try {
    const res = await api.validityDeleteRequirement(requirementId);
    await syncAfterMutation(res);
    toast('Requisito excluído.');
  } catch (err) {
    toast(err.message, 'err');
    avisoSheet({
      title: err?.status === 409 ? 'Requisito em uso' : 'Não foi possível excluir',
      eyebrow: requirement.label,
      tone: err?.status === 409 ? 'warn' : '',
      message:
        `${esc(err.message)}` +
        (err?.status === 409
          ? ` <br><br>Abra <b>Empresas</b>, tire o requisito do catálogo de quem usa e apague (ou troque) ` +
            `os documentos ligados a ele. Só então a exclusão passa.`
          : ''),
    });
  }
}

/* ------------------------------------------------------------------ empresa */

export function abrirEmpresa({ company = null } = {}) {
  const escopo = escopoDaRota();
  if (!escopo.processId) {
    toast('Abra um processo de validade para cadastrar empresas.', 'err');
    return;
  }
  const editando = Boolean(company);
  const selecionados = new Set(catalogoDaEmpresa(company));
  const dialog = openSheet({
    title: editando ? 'Editar empresa' : 'Nova empresa',
    eyebrow: editando ? company.name : 'Gestão de Terceiros',
    className: 'sheet--validity',
    body:
      campo({
        id: 'v-co-name',
        label: 'Nome da empresa',
        control: inputText({ id: 'v-co-name', value: company?.name || '', placeholder: 'Razão social ou nome fantasia' }),
      }) +
      campo({
        id: 'v-co-cnpj',
        label: 'CNPJ',
        optional: true,
        control: inputText({
          id: 'v-co-cnpj',
          value: company?.cnpj || '',
          placeholder: '00.000.000/0000-00',
          maxlength: 24,
          extra: 'inputmode="numeric"',
        }),
      }) +
      campo({
        id: 'v-co-contact',
        label: 'Contato',
        optional: true,
        control: inputText({
          id: 'v-co-contact',
          value: company?.contactName || '',
          placeholder: 'Quem responde pela documentação',
          maxlength: 120,
        }),
      }) +
      campo({
        id: 'v-co-email',
        label: 'E-mail de contato',
        optional: true,
        hint: 'É o destinatário sugerido quando a cobrança abre o aplicativo de e-mail.',
        control: inputText({
          id: 'v-co-email',
          value: company?.contactEmail || '',
          placeholder: 'documentos@empresa.com.br',
          maxlength: 160,
          type: 'email',
        }),
      }) +
      campo({
        id: 'v-co-phone',
        label: 'Telefone / WhatsApp',
        optional: true,
        hint: 'Destino da cobrança quando você escolhe abrir o WhatsApp. Pode ser celular ou fixo.',
        control: inputText({
          id: 'v-co-phone',
          value: company?.contactPhone || '',
          placeholder: '(67) 99999-9999',
          maxlength: 40,
          type: 'tel',
          extra: 'inputmode="tel"',
        }),
      }) +
      campo({
        id: 'v-co-notes',
        label: 'Observações',
        optional: true,
        control: `<textarea id="v-co-notes" rows="2" maxlength="1000" placeholder="Combinados, responsáveis, histórico…">${esc(
          company?.notes || ''
        )}</textarea>`,
      }) +
      `<div class="field"><span class="field-label">Catálogo de requisitos ` +
      `<span class="field__optional" data-req-chipcount></span></span>` +
      `<div data-req-chiphost></div>` +
      `<p class="field__hint">Toque para marcar os documentos que esta empresa precisa manter em dia. ` +
      `O que ficar de fora não é cobrado — e o que ficar dentro aparece como “faltando” até ter documento.</p></div>`,
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save>${icon('check', 15)} ${
        editando ? 'Salvar empresa' : 'Cadastrar empresa'
      }</button>`,
  });

  chipsRequisitos(dialog, selecionados);
  dialog.querySelector('#v-co-name')?.focus();

  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());
  const salvar = dialog.querySelector('[data-save]');
  salvar?.addEventListener('click', async () => {
    const nome = (dialog.querySelector('#v-co-name')?.value || '').trim();
    if (nome.length < 2) {
      toast('Dê um nome à empresa.', 'err');
      dialog.querySelector('#v-co-name')?.focus();
      return;
    }
    const payload = {
      name: nome,
      cnpj: (dialog.querySelector('#v-co-cnpj')?.value || '').trim(),
      contactName: (dialog.querySelector('#v-co-contact')?.value || '').trim(),
      contactEmail: (dialog.querySelector('#v-co-email')?.value || '').trim(),
      contactPhone: (dialog.querySelector('#v-co-phone')?.value || '').trim(),
      notes: (dialog.querySelector('#v-co-notes')?.value || '').trim(),
      requirementIds: [...selecionados],
    };
    salvar.disabled = true;
    try {
      if (editando) {
        const res = await api.validityUpdateCompany(company.id, payload);
        dialog.close();
        await syncAfterMutation(res);
        toast('Empresa atualizada.');
        return;
      }
      // Empresa nova pertence a ESTE processo: o servidor exige o processId.
      const res = await api.validityAddCompany({ processId: escopo.processId, ...payload });
      const id = res?.company?.id || null;
      dialog.close();
      if (id) {
        navigateFn(`#/terceiros/${escopo.processId}/empresas/${id}`);
        await recarregar();
      } else {
        await syncAfterMutation(res);
      }
      toast('Empresa cadastrada.');
    } catch (err) {
      salvar.disabled = false;
      toast(err.message, 'err');
    }
  });
}

async function excluirEmpresa(companyId) {
  const company = buscarEmpresa(companyId);
  if (!company) return;
  const escopo = escopoDaRota();
  const docs = (view.data?.docs || []).filter((doc) => doc.companyId === companyId);
  const ok = await confirmSheet({
    title: 'Excluir empresa?',
    eyebrow: 'Gestão de Terceiros',
    danger: true,
    confirmLabel: 'Excluir empresa',
    message:
      `<b>${esc(company.name)}</b> sai da gestão de terceiros` +
      (docs.length ? ` junto com ${plural(docs.length, 'documento cadastrado', 'documentos cadastrados')}` : '') +
      `. Os arquivos anexados também são apagados. Não há como desfazer.`,
  });
  if (!ok) return;
  try {
    await api.validityDeleteCompany(companyId);
    view.data = null;
    view.scope = null;
    view.dirty = true;
    navigateFn(`#/terceiros/${escopo.processId}/empresas`);
    await recarregar();
    toast('Empresa excluída.');
  } catch (err) {
    toast(err.message, 'err');
  }
}

function copiarCatalogo(companyId) {
  const company = buscarEmpresa(companyId);
  const origem = (view.data?.companies || []).filter((item) => item.id !== companyId);
  if (!company || !origem.length) {
    toast('Não há outra empresa neste processo para copiar o catálogo.', 'err');
    return;
  }
  const dialog = openSheet({
    title: 'Copiar catálogo de outra empresa',
    eyebrow: company.name,
    body:
      campo({
        id: 'v-copy-from',
        label: 'Empresa de origem',
        control:
          `<select id="v-copy-from">` +
          origem
            .map(
              (item) =>
                `<option value="${esc(item.id)}">${esc(item.name)} — ${plural(
                  (item.requirementIds || []).length,
                  'requisito',
                  'requisitos'
                )}</option>`
            )
            .join('') +
          `</select>`,
      }) +
      `<p class="sheet__note sheet__note--warn">O catálogo atual desta empresa é <b>substituído</b> pelo da origem. ` +
      `Os documentos já cadastrados não são apagados.</p>`,
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save>${icon('copy', 15)} Copiar catálogo</button>`,
  });
  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());
  const salvar = dialog.querySelector('[data-save]');
  salvar?.addEventListener('click', async () => {
    const fromCompanyId = dialog.querySelector('#v-copy-from')?.value;
    if (!fromCompanyId) return;
    salvar.disabled = true;
    try {
      const res = await api.validityCopyRequirements(companyId, fromCompanyId);
      dialog.close();
      await syncAfterMutation(res);
      toast('Catálogo copiado.');
    } catch (err) {
      salvar.disabled = false;
      toast(err.message, 'err');
    }
  });
}

/** Editor do catálogo da empresa (acrescentar, tirar e criar requisito novo). */
function editarCatalogo(companyId) {
  const company = buscarEmpresa(companyId);
  if (!company) return;
  const selecionados = new Set(catalogoDaEmpresa(company));
  const dialog = openSheet({
    title: 'Catálogo de requisitos',
    eyebrow: company.name,
    className: 'sheet--validity',
    body:
      `<p class="sheet__note">Marque o que esta empresa precisa manter em dia. ` +
      `O que estiver marcado e não tiver documento aparece como <b>faltando</b>.</p>` +
      `<div data-req-chiphost></div>` +
      `<p class="field__hint" data-req-chipcount></p>` +
      `<div class="req-novo">` +
      `<p class="field-label">Criar requisito no vocabulário do módulo</p>` +
      `<div class="form-row">` +
      `<div class="field"><label for="v-req-label">Nome do requisito</label>` +
      `<input id="v-req-label" type="text" maxlength="160" placeholder="Ex.: CND Trabalhista" autocomplete="off"></div>` +
      `</div>` +
      `<div class="form-row">` +
      `<div class="field"><label for="v-req-months">Atualização (meses)</label>` +
      `<input id="v-req-months" type="number" min="1" max="1200" inputmode="numeric" value="${MESES_PADRAO}"></div>` +
      `<div class="field"><label for="v-req-ret">Retenção (meses)</label>` +
      `<input id="v-req-ret" type="number" min="1" max="1200" inputmode="numeric" value="${RETENCAO_PADRAO}"></div>` +
      `</div>` +
      `<button type="button" class="btn btn--sm btn--secondary" data-new-req>${icon('plus', 14)} Criar e marcar</button>` +
      `<p class="field__hint" data-new-req-hint>O requisito entra no vocabulário do módulo e já fica marcado nesta empresa.</p>` +
      `</div>`,
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save>Salvar catálogo</button>`,
  });

  const chips = chipsRequisitos(dialog, selecionados);
  const hint = dialog.querySelector('[data-new-req-hint]');

  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-new-req]')?.addEventListener('click', async (event) => {
    const botao = event.currentTarget;
    const label = (dialog.querySelector('#v-req-label')?.value || '').trim();
    if (label.length < 2) {
      toast('Dê um nome ao requisito.', 'err');
      dialog.querySelector('#v-req-label')?.focus();
      return;
    }
    botao.disabled = true;
    if (hint) hint.textContent = 'Criando…';
    try {
      const res = await api.validityAddRequirement({
        label,
        validityMonths: Number(dialog.querySelector('#v-req-months')?.value) || null,
        retentionMonths: Number(dialog.querySelector('#v-req-ret')?.value) || null,
      });
      const novo = res?.requirement;
      if (novo) {
        // A resposta de requisito traz o vocabulário inteiro; o catálogo da
        // empresa é local, então só a lista global é assumida aqui.
        if (view.data) {
          view.data.requirements = res?.state?.requirements || [...(view.data.requirements || []), novo];
        }
        selecionados.add(novo.id);
      }
      dialog.querySelector('#v-req-label').value = '';
      chips.render();
      if (hint) hint.textContent = `“${novo?.label || label}” criado e marcado. Salve para aplicar.`;
      toast('Requisito criado.');
    } catch (err) {
      if (hint) hint.textContent = err.message;
      toast(err.message, 'err');
    } finally {
      botao.disabled = false;
    }
  });

  const salvar = dialog.querySelector('[data-save]');
  salvar?.addEventListener('click', async () => {
    salvar.disabled = true;
    try {
      const res = await api.validityUpdateCompany(companyId, { requirementIds: [...selecionados] });
      dialog.close();
      await syncAfterMutation(res);
      toast('Catálogo atualizado.');
    } catch (err) {
      salvar.disabled = false;
      toast(err.message, 'err');
    }
  });
}

async function tirarDoCatalogo(companyId, requirementId) {
  const company = buscarEmpresa(companyId);
  if (!company) return;
  const reqs = view.data?.requirements || [];
  const requisito = reqs.find((item) => item.id === requirementId);
  const docs = (view.data?.docs || []).filter(
    (doc) => doc.companyId === companyId && doc.requirementId === requirementId
  );
  const ok = await confirmSheet({
    title: 'Tirar do catálogo?',
    eyebrow: company.name,
    confirmLabel: 'Tirar do catálogo',
    message:
      `<b>${esc(requisito?.label || 'Requisito')}</b> deixa de ser exigido desta empresa` +
      (docs.length
        ? `. ${plural(docs.length, 'documento continua cadastrado', 'documentos continuam cadastrados')} — não apague a evidência sem querer.`
        : `. Nenhum documento desta empresa usa esse requisito.`),
  });
  if (!ok) return;
  try {
    const restantes = catalogoDaEmpresa(company).filter((id) => id !== requirementId);
    const res = await api.validityUpdateCompany(companyId, { requirementIds: restantes });
    await syncAfterMutation(res);
    toast('Requisito tirado do catálogo.');
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* ------------------------------------------------------------- documentos */

function opcoesRequisito(company, atual = null) {
  const reqById = new Map(requisitosGlobais().map((req) => [req.id, req]));
  const ids = [...catalogoDaEmpresa(company)];
  if (atual && !ids.includes(atual)) ids.push(atual);
  return (
    `<option value="">Sem requisito</option>` +
    ids
      .map((id) => reqById.get(id))
      .filter(Boolean)
      .map(
        (req) =>
          `<option value="${esc(req.id)}"${req.id === atual ? ' selected' : ''}>${esc(req.label)}</option>`
      )
      .join('')
  );
}

function formValidade({ doc = null } = {}) {
  const travado = doc?.statusRenovacao === 'em_cobranca';
  const temValidade = doc ? doc.hasValidity !== false : true;
  return (
    `<div class="field field--check">` +
    `<label class="check-option"><input type="checkbox" id="v-doc-has"${temValidade ? ' checked' : ''}` +
    `${travado ? ' disabled' : ''}>Este documento tem data de validade</label>` +
    `</div>` +
    `<div class="field" data-validade-wrap${temValidade ? '' : ' hidden'}><label for="v-doc-val">Validade</label>` +
    `<input id="v-doc-val" type="date" value="${esc(doc?.validade || '')}"${travado ? ' disabled' : ''}>` +
    (travado
      ? `<p class="field__hint field__hint--warn">Documento em cobrança: a validação só muda em <b>Renovar</b>, com o documento atualizado.</p>`
      : `<p class="field__hint">A faixa (vencido, emergência, urgência, atenção, regular) sai desta data.</p>`) +
    `</div>`
  );
}

function wireValidade(dialog) {
  const check = dialog.querySelector('#v-doc-has');
  const wrap = dialog.querySelector('[data-validade-wrap]');
  const sync = () => {
    if (wrap) wrap.hidden = !check?.checked;
  };
  check?.addEventListener('change', sync);
  sync();
  return { tem: () => Boolean(check?.checked), valor: () => dialog.querySelector('#v-doc-val')?.value || '' };
}

/**
 * O requisito **é** o documento. Estas três funções são a regra do título, num
 * lugar só: o rótulo do requisito é o título, o campo do diálogo guarda só o
 * complemento (o que diferencia — competência, ano, obra) e, sem requisito, o
 * campo é o nome inteiro e obrigatório.
 */
function rotuloDoRequisito(id) {
  if (!id) return null;
  return requisitosGlobais().find((req) => req.id === id)?.label || null;
}

function tituloDoDocumento(rotulo, complemento) {
  if (!rotulo) return complemento || '';
  return complemento ? `${rotulo} — ${complemento}` : rotulo;
}

/**
 * O que mostrar no campo ao editar: o pedaço do nome que **não** é o rótulo do
 * requisito. Os nomes que já existem seguem o padrão "Requisito — complemento"
 * ou "Requisito complemento", então a sobra é o complemento. Nome que não começa
 * com o rótulo é mostrado inteiro, para nada se perder sem a pessoa ver.
 */
function complementoDeDocumento(doc) {
  if (!doc) return '';
  const nome = doc.name || '';
  const rotulo = rotuloDoRequisito(doc.requirementId);
  if (!rotulo || !nome.startsWith(rotulo)) return nome;
  return nome
    .slice(rotulo.length)
    .replace(/^\s*[—–-]\s*/, '')
    .trim();
}

/**
 * Periodicidade padrão do requisito (rodada 6). O vocabulário já define a
 * atualização e a retenção de cada exigência, mas o formulário do documento
 * nascia com os dois campos vazios e mandava `null` — e o `null` derrubava o
 * fallback do servidor, que só cobre `undefined`. O documento passava a existir
 * com a periodicidade em branco, mesmo o cadastro sabendo qual era.
 */
function periodicidadeDoRequisito(id) {
  const req = requisitosGlobais().find((item) => item.id === id) || null;
  return { atualizacaoMeses: req?.validityMonths ?? null, retencaoMeses: req?.retentionMonths ?? null };
}

function abrirDocumento(companyId, { doc = null, requisitoId = null } = {}) {
  const company = buscarEmpresa(companyId);
  if (!company) return;
  const editando = Boolean(doc);
  const padraoInicial = periodicidadeDoRequisito(doc?.requirementId || requisitoId || null);
  const dialog = openSheet({
    title: editando ? 'Editar documento' : 'Novo documento',
    eyebrow: company.name,
    className: 'sheet--validity',
    body:
      campo({
        id: 'v-doc-req',
        label: 'Requisito do catálogo',
        optional: true,
        hint: 'Sem requisito, o documento não cobre nenhum item do catálogo.',
        control: `<select id="v-doc-req">${opcoesRequisito(
          company,
          doc?.requirementId || requisitoId || null
        )}</select>`,
      }) +
      // O requisito **é** o documento (Alvará, CNPJ, AVCB): pedir o nome outra vez
      // fazia a pessoa digitar "CNPJ" logo depois de escolher "CNPJ". Com
      // requisito, o título é o rótulo dele e este campo passa a ser só o que
      // **acrescenta** (competência, ano, obra). Sem requisito não há de onde
      // herdar, então o campo volta a ser o nome e é obrigatório. Quem decide
      // isso é o `sincronizarNome`, logo abaixo.
      `<div class="field">` +
      `<label for="v-doc-name" data-nome-rotulo>Nome do documento</label>` +
      inputText({
        id: 'v-doc-name',
        value: complementoDeDocumento(doc),
        placeholder: 'Ex.: competência 11/2026',
        maxlength: 220,
      }) +
      `<p class="field__hint" data-nome-dica></p>` +
      `</div>` +
      campo({
        id: 'v-doc-resp',
        label: 'Responsável',
        optional: true,
        control: inputText({
          id: 'v-doc-resp',
          value: doc?.responsible || '',
          placeholder: 'Quem cuida desta documentação',
          maxlength: 120,
        }),
      }) +
      // Vincular o arquivo já na criação: o caso comum é ter o PDF em mãos
      // quando o documento é cadastrado. Sem arquivo, ele nasce como "falta
      // anexar" — que é uma pendência de verdade, não um erro.
      (!doc?.file
        ? campo({
            id: 'v-doc-file',
            label: 'Arquivo do documento',
            optional: true,
            hint: 'Sem arquivo, o documento entra como “falta anexar” — dá para anexar depois.',
            control: campoArquivo({
              titulo: 'Arraste o arquivo ou toque para escolher',
              botao: 'Vincular arquivo',
            }),
          })
        : '') +
      formValidade({ doc }) +
      // Atualização e retenção nascem com o padrão do requisito: o cadastro já
      // conhecia a periodicidade e não a entregava (rodada 6).
      `<div class="form-row">` +
      `<div class="field"><label for="v-doc-months">Atualização (meses)</label>` +
      `<input id="v-doc-months" type="number" min="1" max="1200" inputmode="numeric" ` +
      `value="${doc?.atualizacaoMeses ?? padraoInicial.atualizacaoMeses ?? ''}" placeholder="ex.: 12">` +
      `<p class="field__hint">Padrão do requisito — mude se este documento pedir outro prazo.</p></div>` +
      `<div class="field"><label for="v-doc-ret">Retenção (meses)</label>` +
      `<input id="v-doc-ret" type="number" min="1" max="1200" inputmode="numeric" ` +
      `value="${doc?.retencaoMeses ?? padraoInicial.retencaoMeses ?? ''}" placeholder="ex.: 60">` +
      `<p class="field__hint">Padrão do requisito — define o descarte previsto.</p></div>` +
      `</div>` +
      `<p class="field__hint">A retenção define o descarte previsto (validade + retenção); o SCAD avisa quando ele já passou.</p>`,
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save>${icon('check', 15)} ${
        editando ? 'Salvar documento' : 'Cadastrar documento'
      }</button>`,
  });

  const validade = wireValidade(dialog);
  // O dropzone só existe quando o documento ainda não tem arquivo; sem ele,
  // `pegar()` devolve `null` e nada muda.
  const arquivo = wireArquivo(dialog);

  // O rótulo do primeiro campo depende do requisito escolhido, e a dica mostra o
  // título que será gravado — ninguém é surpreendido por um nome montado.
  const campoNome = dialog.querySelector('#v-doc-name');
  const seletorRequisito = dialog.querySelector('#v-doc-req');
  const rotuloDoNome = dialog.querySelector('[data-nome-rotulo]');
  const dicaDoNome = dialog.querySelector('[data-nome-dica]');
  const sincronizarNome = () => {
    const rotulo = rotuloDoRequisito(seletorRequisito?.value);
    const digitado = (campoNome?.value || '').trim();
    if (rotulo) {
      rotuloDoNome.innerHTML = 'Complemento <span class="field__optional">opcional</span>';
      campoNome.placeholder = 'Ex.: competência 11/2026';
      dicaDoNome.textContent = `Vai ficar: ${tituloDoDocumento(rotulo, digitado)}`;
    } else {
      rotuloDoNome.textContent = 'Nome do documento';
      campoNome.placeholder = 'Ex.: CND Municipal — competência 11/2026';
      dicaDoNome.textContent = 'Sem requisito, este nome é o que identifica o documento.';
    }
  };
  seletorRequisito?.addEventListener('change', sincronizarNome);
  campoNome?.addEventListener('input', sincronizarNome);
  sincronizarNome();

  // Trocar o requisito troca a periodicidade sugerida — mas só nos campos que a
  // pessoa ainda não tocou (o valor digitado manda).
  const campoMeses = dialog.querySelector('#v-doc-months');
  const campoRetencao = dialog.querySelector('#v-doc-ret');
  const tocados = new Set();
  const sincronizarPeriodicidade = () => {
    const padrao = periodicidadeDoRequisito(seletorRequisito?.value);
    if (!tocados.has('meses') && campoMeses) {
      campoMeses.value = padrao.atualizacaoMeses == null ? '' : String(padrao.atualizacaoMeses);
    }
    if (!tocados.has('retencao') && campoRetencao) {
      campoRetencao.value = padrao.retencaoMeses == null ? '' : String(padrao.retencaoMeses);
    }
  };
  campoMeses?.addEventListener('input', () => tocados.add('meses'));
  campoRetencao?.addEventListener('input', () => tocados.add('retencao'));
  seletorRequisito?.addEventListener('change', sincronizarPeriodicidade);

  campoNome?.focus();
  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());

  const salvar = dialog.querySelector('[data-save]');
  salvar?.addEventListener('click', async () => {
    // O título é montado: rótulo do requisito + complemento (ou o nome inteiro,
    // quando não há requisito).
    const rotulo = rotuloDoRequisito(dialog.querySelector('#v-doc-req')?.value);
    const digitado = (dialog.querySelector('#v-doc-name')?.value || '').trim();
    const nome = tituloDoDocumento(rotulo, digitado);
    if (nome.length < 2) {
      toast('Dê um nome ao documento.', 'err');
      dialog.querySelector('#v-doc-name')?.focus();
      return;
    }
    const tem = validade.tem();
    const data = validade.valor();
    if (tem && !data) {
      toast('Informe a data de validade — ou desmarque “tem data de validade”.', 'err');
      dialog.querySelector('#v-doc-val')?.focus();
      return;
    }
    const payload = {
      name: nome,
      requirementId: dialog.querySelector('#v-doc-req')?.value || null,
      responsible: (dialog.querySelector('#v-doc-resp')?.value || '').trim(),
      hasValidity: tem,
      validade: tem ? data : null,
      atualizacaoMeses: dialog.querySelector('#v-doc-months')?.value || null,
      retencaoMeses: dialog.querySelector('#v-doc-ret')?.value || null,
    };
    salvar.disabled = true;
    try {
      let resposta = editando
        ? await api.validityUpdateDoc(doc.id, payload)
        : await api.validityAddDoc({ companyId, ...payload });

      // O arquivo escolhido no próprio diálogo é vinculado ao documento que
      // acabou de nascer — é o caso comum: o PDF já está em mãos na hora de
      // cadastrar. Se o envio falhar, o documento fica salvo e o aviso diz que
      // só o arquivo não subiu.
      const escolhido = arquivo.pegar();
      let avisoArquivo = null;
      if (escolhido) {
        // O servidor devolve `{ rev, state, document }` **no topo** da resposta
        // de criação — o id mora em `resposta.document`, não em
        // `resposta.dados.document`. Lendo o caminho errado, o arquivo escolhido
        // nunca era vinculado e o documento nascia como "falta anexar".
        const docId = editando ? doc.id : resposta?.document?.id;
        if (!docId) {
          avisoArquivo =
            'Documento salvo, mas não achei o documento para vincular o arquivo — use “Anexar arquivo”.';
        } else {
          try {
            const data = await readFileBase64(escolhido);
            resposta = await api.validityAttachFile(docId, { name: escolhido.name, data });
          } catch (err) {
            avisoArquivo = `Documento salvo, mas o arquivo não subiu: ${err.message}`;
          }
        }
      }

      dialog.close();
      await syncAfterMutation(resposta);
      if (avisoArquivo) toast(avisoArquivo, 'err');
      else if (escolhido) {
        toast(editando ? 'Documento e arquivo salvos.' : 'Documento cadastrado com o arquivo.');
      } else {
        toast(editando ? 'Documento atualizado.' : 'Documento cadastrado — falta anexar o arquivo.');
      }
    } catch (err) {
      salvar.disabled = false;
      toast(err.message, 'err');
    }
  });
}

function anexarArquivo(docId) {
  const doc = buscarDoc(docId);
  if (!doc) return;
  const dialog = openSheet({
    title: doc.file ? 'Substituir arquivo' : 'Anexar arquivo',
    eyebrow: doc.name,
    body:
      `<p class="sheet__note">${
        doc.file
          ? 'O arquivo atual é substituído pelo novo. O anterior não fica guardado — para renovar mantendo o histórico, use <b>Renovar</b>.'
          : 'O documento está cadastrado, mas sem arquivo. Anexe o PDF, a imagem ou a planilha recebida.'
      }</p>` +
      campoArquivo({
        dica: doc.file
          ? `Arquivo atual: ${doc.file.name || 'arquivo'} · ${fmtBytes(doc.file.size)}`
          : 'PDF, imagens, planilhas e documentos · até 32 MB',
        botao: 'Anexar arquivo',
      }),
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save disabled>${icon('upload', 15)} ${
        doc.file ? 'Substituir arquivo' : 'Anexar arquivo'
      }</button>`,
  });
  const salvar = dialog.querySelector('[data-save]');
  const arquivo = wireArquivo(dialog, () => {
    if (salvar) salvar.disabled = false;
  });
  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());
  salvar?.addEventListener('click', async () => {
    const file = arquivo.pegar();
    if (!file) return;
    salvar.disabled = true;
    try {
      const data = await readFileBase64(file);
      const res = await api.validityAttachFile(docId, { name: file.name, data });
      dialog.close();
      await syncAfterMutation(res);
      toast('Arquivo anexado.');
    } catch (err) {
      salvar.disabled = false;
      toast(err.message, 'err');
    }
  });
}

function renovarDocumento(docId) {
  const doc = buscarDoc(docId);
  if (!doc) return;
  const dialog = openSheet({
    title: 'Renovar documento',
    eyebrow: doc.name,
    body:
      `<p class="sheet__note">A renovação troca o arquivo e a validade de uma vez, devolve o documento a <b>vigente</b> ` +
      `e grava a trilha (validade anterior → nova).</p>` +
      `<div class="field"><label for="v-ren-val">Nova validade</label>` +
      `<input id="v-ren-val" type="date">` +
      `<p class="field__hint">Validade atual: ${esc(dataBR(doc.validade))} (${esc(diasTexto(doc))}).</p></div>` +
      campoArquivo({
        titulo: 'Anexe o documento atualizado',
        dica: 'A renovação só se conclui com o arquivo do documento atualizado anexado aqui.',
        botao: 'Anexar documento',
      }) +
      `<p class="field__hint field__hint--warn" data-ren-erro hidden></p>`,
    footer:
      `<button type="button" class="btn btn--ghost" data-cancel>Cancelar</button>` +
      `<button type="button" class="btn btn--primary" data-save>${icon('check', 15)} Renovar</button>`,
  });
  const erro = dialog.querySelector('[data-ren-erro]');
  const arquivo = wireArquivo(dialog, () => {
    if (erro) erro.hidden = true;
  });
  dialog.querySelector('#v-ren-val')?.focus();
  dialog.querySelector('[data-cancel]')?.addEventListener('click', () => dialog.close());

  const mostrarErro = (texto) => {
    if (!erro) {
      toast(texto, 'err');
      return;
    }
    erro.hidden = false;
    erro.textContent = texto;
  };

  const salvar = dialog.querySelector('[data-save]');
  salvar?.addEventListener('click', async () => {
    const nova = dialog.querySelector('#v-ren-val')?.value || '';
    const file = arquivo.pegar();
    if (!nova) {
      mostrarErro('Informe a nova validade para renovar.');
      dialog.querySelector('#v-ren-val')?.focus();
      return;
    }
    if (!file) {
      // A regra do módulo: renova só com o documento atualizado (o servidor
      // devolve 409 se faltar o arquivo). Explicar antes evita o erro seco.
      mostrarErro('Anexe o documento atualizado: a renovação só se conclui com o arquivo novo.');
      dialog.querySelector('[data-file-dropzone]')?.focus();
      return;
    }
    salvar.disabled = true;
    try {
      const data = await readFileBase64(file);
      const res = await api.validityRenew(docId, { validade: nova, name: file.name, data });
      dialog.close();
      await syncAfterMutation(res);
      toast('Documento renovado.');
    } catch (err) {
      salvar.disabled = false;
      mostrarErro(err.message);
      toast(err.message, 'err');
    }
  });
}

/* -------------------------------------------------------------- cobrança */

function linkMailto(email) {
  const to = encodeURIComponent(email?.to || '');
  const assunto = encodeURIComponent(email?.subject || '');
  const corpo = encodeURIComponent(email?.body || '');
  return `mailto:${to}?subject=${assunto}&body=${corpo}`;
}

/** O envio é do cliente de e-mail do dispositivo; o SCAD só registra a cobrança. */
function abrirClienteEmail(email) {
  try {
    const link = document.createElement('a');
    link.href = linkMailto(email);
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
    return true;
  } catch {
    return false;
  }
}

/**
 * Número para o `wa.me`: só dígitos, com o DDI do Brasil quando o número vem
 * local (10–11 dígitos). O que não bate com nenhum formato é recusado — melhor
 * avisar do que abrir a conversa de outra pessoa.
 */
function linkWhatsApp(phone, texto) {
  const digitos = String(phone || '').replace(/\D/g, '');
  let numero = '';
  if (digitos.length === 10 || digitos.length === 11) numero = `55${digitos}`;
  else if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')) numero = digitos;
  if (!numero) return null;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto || '')}`;
}

/**
 * Gaveta da cobrança (rodada 9): mostra o texto e **deixa escolher o caminho**.
 * Nada é registrado até o operador abrir um dos aplicativos — e aí o registro
 * guarda por onde saiu (`channel`), porque a trilha é prova.
 */
function sheetCobranca(doc, previa) {
  const email = previa || { to: '', phone: '', subject: '', body: '' };
  const linkZap = linkWhatsApp(email.phone, `${email.subject}\n\n${email.body}`);
  const dialog = openSheet({
    title: 'Cobrar documento',
    eyebrow: doc.name,
    body:
      `<p class="sheet__note">A cobrança entra na trilha <b>quando você abrir um dos aplicativos</b>. ` +
      `O envio é do aparelho — o SCAD não envia nada sozinho.</p>` +
      `<div class="field"><label>E-mail</label><p class="validity-mail__to">${esc(
        email.to || 'a empresa não tem e-mail de contato'
      )}</p></div>` +
      `<div class="field"><label>WhatsApp</label><p class="validity-mail__to">${esc(
        email.phone
          ? linkZap
            ? email.phone
            : `${email.phone} — não parece completo, confira antes de usar`
          : 'a empresa não tem telefone cadastrado'
      )}</p></div>` +
      `<div class="field"><label>Assunto</label><p class="validity-mail__subject">${esc(email.subject || '')}</p></div>` +
      `<div class="field"><label>Mensagem</label><pre class="validity-mail__body">${esc(email.body || '')}</pre></div>`,
    footer:
      `<button type="button" class="btn btn--ghost" data-copy>${icon('copy', 15)} Copiar mensagem</button>` +
      `<span class="spacer"></span>` +
      `<button type="button" class="btn btn--ghost" data-close>Fechar</button>` +
      `<button type="button" class="btn btn--secondary" data-zap${
        linkZap ? ` data-wa="${esc(linkZap)}"` : ' disabled title="A empresa não tem um telefone utilizável"'
      }>${icon('external', 15)} Abrir no WhatsApp</button>` +
      `<button type="button" class="btn btn--primary" data-mail>${icon('external', 15)} Abrir e-mail</button>`,
  });

  /** Registra a cobrança no canal escolhido e devolve a resposta do servidor. */
  const registrar = async (channel) => {
    const to = channel === 'whatsapp' ? email.phone : email.to;
    const res = await api.validityCharge(doc.id, { channel, to });
    await syncAfterMutation(res);
    return res;
  };

  dialog.querySelector('[data-mail]')?.addEventListener('click', async () => {
    try {
      const res = await registrar('email');
      const ok = abrirClienteEmail(res?.email || email);
      toast(ok ? 'Cobrança registrada — abrindo o e-mail…' : 'Registrada. Não abriu o e-mail: copie a mensagem.', ok ? 'ok' : 'err');
      dialog.close?.();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  dialog.querySelector('[data-zap]')?.addEventListener('click', async () => {
    try {
      const res = await registrar('whatsapp');
      // O endereço já está no botão (`data-wa`), montado com o telefone da
      // empresa: o clique só registra e abre.
      const link = dialog.querySelector('[data-zap]')?.dataset?.wa || '';
      if (link) window.open(link, '_blank', 'noopener');
      toast(link ? 'Cobrança registrada — abrindo o WhatsApp…' : 'Registrada. Confira o telefone para abrir o WhatsApp.', link ? 'ok' : 'err');
      dialog.close?.();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  dialog.querySelector('[data-copy]')?.addEventListener('click', async () => {
    const texto = `Assunto: ${email.subject || ''}\n\n${email.body || ''}`;
    const ok = await copyText(texto);
    toast(ok ? 'Mensagem copiada.' : 'Não foi possível copiar.', ok ? 'ok' : 'err');
  });
}

async function cobrarDocumento(docId) {
  const doc = buscarDoc(docId);
  if (!doc) return;
  try {
    // A prévia monta o texto sem registrar nada: quem registra é a escolha do
    // caminho (e-mail ou WhatsApp), na gaveta.
    const res = await api.validityChargePreview(docId);
    sheetCobranca(doc, res?.email || { to: '', phone: '', subject: '', body: '' });
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* ----------------------------------------------------------------- trilha */

const EVENTO_LABEL = {
  criacao: 'Cadastro',
  anexo: 'Anexo',
  renovacao: 'Renovação',
  cobranca: 'Cobrança',
  edicao: 'Edição',
};

/**
 * A trilha é prova para quem **usa**, não para quem programa (rodada 8). O
 * servidor grava o campo e os valores como estão no banco (`status: vigente →
 * em_cobranca`) e isso saía literal na tela. Aqui os dois ganham nome de gente —
 * e o valor cru continua no `title`, porque a prova não pode se perder.
 */
const CAMPO_LABEL = {
  status: 'situação',
  arquivo: 'arquivo',
  validade: 'validade',
  nome: 'nome',
  'responsável': 'responsável',
};

const VALOR_LABEL = {
  vigente: 'Vigente',
  em_cobranca: 'Em cobrança',
};

const campoDoEvento = (campo) => CAMPO_LABEL[campo] || campo || '';
const valorCru = (valor) => (valor == null || valor === '' ? '—' : String(valor));

/** Valor do evento com nome de gente: data vira dd/mm/aaaa, enum vira rótulo. */
const valorDoEvento = (valor) => {
  const texto = valorCru(valor);
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return dataBR(texto);
  return VALOR_LABEL[texto] || texto;
};

function trilhaHtml(res) {
  const doc = res?.document || {};
  const eventos = doc.events || [];
  const charges = doc.charges || [];
  const linhas = eventos
    .map((evento) => {
      const quando = String(evento.at || '');
      const mudanca =
        evento.de || evento.para
          ? `<p class="validity-event__change">` +
            `<span title="${esc(valorCru(evento.de))}">${esc(valorDoEvento(evento.de))}</span>` +
            `${icon('arrowRight', 12)}` +
            `<span title="${esc(valorCru(evento.para))}">${esc(valorDoEvento(evento.para))}</span>` +
            (evento.campo ? `<em title="${esc(evento.campo)}">${esc(campoDoEvento(evento.campo))}</em>` : '') +
            `</p>`
          : '';
      return (
        `<li class="validity-event">` +
        `<span class="validity-event__when">` +
        `<strong>${esc(dataBR(quando.slice(0, 10)))}</strong>` +
        `<em>${esc(fmtTime(quando) || '')}</em>` +
        `</span>` +
        `<span class="validity-event__copy">` +
        `<span class="validity-event__head">` +
        `<b>${esc(EVENTO_LABEL[evento.type] || evento.type || 'Evento')}</b>` +
        `<i aria-hidden="true">·</i>${esc(evento.byName || 'sem autor')}` +
        `</span>` +
        mudanca +
        (evento.note ? `<span class="validity-event__note">${esc(evento.note)}</span>` : '') +
        `</span></li>`
      );
    })
    .join('');
  return (
    `<p class="sheet__note">${esc(doc.name || 'Documento')} — ` +
    `validade ${esc(dataBR(doc.validade))}, ${esc(diasTexto(doc))}. ` +
    `${plural(eventos.length, 'evento registrado', 'eventos registrados')}.</p>` +
    (eventos.length
      ? `<ul class="validity-events">${linhas}</ul>`
      : `<p class="sheet__message">Sem eventos registrados.</p>`) +
    (charges.length
      ? `<div class="field"><span class="field-label">Cobranças registradas</span>` +
        `<ul class="validity-charges">` +
        charges
          .map(
            (charge) =>
              `<li><b>${esc(charge.subject || 'Cobrança')}</b>` +
              `<span>${charge.channel === 'whatsapp' ? 'por WhatsApp' : 'por e-mail'} · ${esc(
                charge.to || 'sem destinatário'
              )} · ${esc(dataBR(String(charge.at || '').slice(0, 10)))} · ${esc(charge.byName || 'sem autor')}</span></li>`
          )
          .join('') +
        `</ul></div>`
      : '')
  );
}

async function abrirTrilha(docId) {
  const doc = buscarDoc(docId);
  const dialog = openSheet({
    title: 'Trilha do documento',
    eyebrow: doc?.name || 'Documento',
    wide: true,
    body: `<p class="sheet__message">Lendo a trilha…</p>`,
    footer: `<button type="button" class="btn btn--ghost" data-close>Fechar</button>`,
  });
  const corpo = dialog.querySelector('.sheet__body');
  try {
    const res = await api.validityDoc(docId);
    if (corpo) corpo.innerHTML = trilhaHtml(res);
  } catch (err) {
    if (corpo) corpo.innerHTML = `<p class="sheet-message">${esc(err.message)}</p>`;
  }
}

/* ---------------------------------------------------------- ajustes extras */

/**
 * Salva as três faixas de alerta do processo. O servidor normaliza (ordem
 * crescente) e devolve o processo com `limites`; como `faixa` e `status` de
 * cada documento saem dessa régua, o Painel e a matriz se atualizam sozinhos
 * no mesmo payload que volta daqui.
 */
async function salvarLimites(form) {
  const id = form?.dataset?.id;
  if (!id) return;
  const ler = (campo) => {
    const n = Math.round(Number(form.querySelector(`#${campo}`)?.value));
    return Number.isFinite(n) && n >= 1 ? n : null;
  };
  const limites = {
    emergencia: ler('v-lim-emergencia'),
    urgencia: ler('v-lim-urgencia'),
    atencao: ler('v-lim-atencao'),
  };
  if (!limites.emergencia || !limites.urgencia || !limites.atencao) {
    toast('Informe os três prazos em dias (1 ou mais).', 'err');
    return;
  }
  if (limites.emergencia > limites.urgencia || limites.urgencia > limites.atencao) {
    toast('A ordem é emergência ≤ urgência ≤ atenção: ajuste os números.', 'err');
    return;
  }
  const botao = form.querySelector('[data-save]');
  if (botao) botao.disabled = true;
  try {
    const res = await api.validityUpdateProcess(id, { limites });
    await syncAfterMutation(res);
    const atual = processoAtual()?.limites;
    toast(
      atual
        ? `Faixas atualizadas: ${atual.emergencia}/${atual.urgencia}/${atual.atencao} dias.`
        : 'Faixas de alerta atualizadas.'
    );
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    if (botao) botao.disabled = false;
  }
}

/** Nome de arquivo seguro para o CSV (sem acento, sem barra, sem espaço). */
function slug(texto) {
  return String(texto || 'processo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'processo';
}

/**
 * CSV do processo, gerado no cliente (nada vai para o servidor) com a receita do
 * `ui.js` — a mesma do fluxo documental: `;`, BOM e `text/csv;charset=utf-8`.
 */
function exportarCsv() {
  const data = view.data;
  if (!data?.process?.id) {
    toast('Abra um processo de validade para exportar.', 'err');
    return;
  }
  if (!(data.docs || []).length) {
    toast('Nada para exportar ainda.', 'err');
    return;
  }
  const linhas = linhasCsvValidade(data);
  const nome = `scad-validade-${slug(data.process.name)}-${new Date().toISOString().slice(0, 10)}.csv`;
  try {
    baixarCsv(nome, linhas);
  } catch {
    toast('Não foi possível gerar o arquivo.', 'err');
    return;
  }
  toast(`CSV exportado com ${linhas.length - 1} documento(s).`);
}

/**
 * Prévia do arquivo do documento **em gaveta** (em vez de abrir no navegador):
 * PDF e imagem entram embutidos, `.docx` é desenhado pelo docx-preview (com a
 * conversão dos desenhos do Visio vinda do servidor) e o resto cai no aviso de
 * "abrir em nova aba". A montagem é a mesma do fluxo documental
 * (`previaDoArquivo`, em `preview.js`).
 */
function abrirPrevia(docId) {
  const doc = buscarDoc(docId);
  if (!doc) return;
  if (!doc.file?.stored) {
    toast('Este documento ainda não tem arquivo anexado.', 'err');
    return;
  }
  const url = api.fileUrl(doc.file.stored);
  const nomeArquivo = doc.file.name || doc.name || 'documento';
  const previa = previaDoArquivo(nomeArquivo, doc.file.mime || '', url);
  const dialog = openSheet({
    title: doc.name || nomeArquivo,
    eyebrow: `${buscarEmpresa(doc.companyId)?.name || 'Documento'} · ${nomeArquivo}`,
    wide: true,
    body: previa.body,
    footer:
      `<button type="button" class="btn btn--ghost" data-close>Fechar</button>` +
      `<span class="sheet__foot-spacer"></span>` +
      `<a class="btn btn--secondary" href="${url}" target="_blank" rel="noopener">${icon(
        'external',
        15
      )} Abrir em nova aba</a>` +
      `<a class="btn btn--primary" href="${url}?download=1" download>${icon('download', 15)} Baixar</a>`,
  });
  // `montar` existe para os formatos que precisam de JavaScript (.docx e .doc).
  previa.montar?.(dialog);
  return dialog;
}

/* ----------------------------------------------------------------- ações */

export const validityActions = {
  /* processos */
  'validity-new-process': () => novoProcesso(),
  'validity-delete-process': (el) => excluirProcesso(el?.dataset?.id),

  /* vocabulário de requisitos */
  'validity-new-requirement': () => abrirRequisito(),
  'validity-edit-requirement': (el) => {
    const requirement = requisitosGlobais().find((item) => item.id === el?.dataset?.id);
    if (requirement) abrirRequisito({ requirement });
  },
  'validity-delete-requirement': (el) => excluirRequisito(el?.dataset?.id),

  /* empresas */
  'validity-new-company': () => abrirEmpresa(),
  'validity-edit-company': (el) => {
    const company = buscarEmpresa(el?.dataset?.id);
    if (company) abrirEmpresa({ company });
  },
  'validity-delete-company': (el) => excluirEmpresa(el?.dataset?.id),
  'validity-copy-catalog': (el) => copiarCatalogo(el?.dataset?.id),
  'validity-add-requirements': (el) => editarCatalogo(el?.dataset?.id),
  'validity-remove-requirement': (el) => tirarDoCatalogo(el?.dataset?.id, el?.dataset?.req),

  /* documentos */
  'validity-new-doc': (el) =>
    abrirDocumento(el?.dataset?.id, { requisitoId: el?.dataset?.req || null }),
  'validity-edit-doc': (el) => {
    const doc = buscarDoc(el?.dataset?.id);
    if (doc) abrirDocumento(doc.companyId, { doc });
  },
  'validity-attach': (el) => anexarArquivo(el?.dataset?.id),
  'validity-renew': (el) => renovarDocumento(el?.dataset?.id),
  'validity-charge': (el) => cobrarDocumento(el?.dataset?.id),
  'validity-preview': (el) => abrirPrevia(el?.dataset?.id),
  'validity-trail': (el) => abrirTrilha(el?.dataset?.id),
  'validity-delete-doc': async (el) => {
    const doc = buscarDoc(el?.dataset?.id);
    if (!doc) return;
    const ok = await confirmSheet({
      title: 'Excluir documento?',
      eyebrow: doc.name,
      danger: true,
      confirmLabel: 'Excluir documento',
      message: `<b>${esc(doc.name)}</b> sai do controle de validade e o arquivo anexado é apagado. Não há como desfazer.`,
    });
    if (!ok) return;
    try {
      const res = await api.validityDeleteDoc(doc.id);
      await syncAfterMutation(res);
      toast('Documento excluído.');
    } catch (err) {
      toast(err.message, 'err');
    }
  },

  /* filtros e recuperação */
  'validity-filter': (el) => {
    view.filter = el?.dataset?.filter || 'all';
    refreshFn();
  },
  // Filtros da aba Vencimentos: cada clique vira endereço (o recorte é
  // copiável e sobrevive ao `parseRoute`, que reescreve o hash pelo canônico).
  'validity-venc-faixa': (el) => irParaVencimentos({ faixa: el?.dataset?.faixa || null }),
  // "Em cobrança" é outro eixo: alterna sem mexer na faixa escolhida.
  'validity-venc-cobranca': () => irParaVencimentos({ cobranca: !filtrosDoVencimento(ui.route).cobranca }),
  /** Escolher o requisito no seletor da ficha: troca só a coluna da direita. */
  'validity-ficha-req': (el) => {
    view.fichaReq = el?.dataset?.req || null;
    refreshFichaDoc();
  },
  /**
   * Linha de "Vencendo agora": escolhe o requisito **antes** de navegar, para a
   * ficha abrir já naquele documento em vez do primeiro da lista. O `href` da
   * linha continua sendo o endereço canônico da ficha; o handler de
   * `data-action` cancela o clique (por isso a navegação acontece aqui).
   */
  'validity-open-req': (el) => {
    view.fichaReq = el?.dataset?.req || null;
    const destino = el?.getAttribute?.('href') || '';
    if (destino) navigateFn(destino);
  },
  'validity-venc-limpar': () =>
    irParaVencimentos({ faixa: null, empresa: null, requisito: null, busca: null, cobranca: null }),
  'validity-export-csv': () => exportarCsv(),
  // Seletor do bloco do Painel: escolhe qual natureza a lista "Vencendo agora"
  // mostra, sem trocar de tela (não mexe em rota nem recarrega o processo).
  'validity-pend-mode': (el) => {
    view.pendMode = el?.dataset?.mode || 'tudo';
    refreshFn();
  },
  'validity-clear-filters': () => {
    view.filter = 'all';
    view.query = '';
    refreshFn();
  },
  'validity-retry': () => {
    view.error = null;
    view.dirty = true;
    loadValidity(escopoDaRota(), { force: true });
  },
};

/* ------------------------------------------------------- busca (digitação) */

// Redesenho parcial: trocar o HTML inteiro a cada tecla perderia o foco.
document.addEventListener('input', (event) => {
  const alvo = event.target;
  if (!(alvo instanceof Element)) return;
  if (alvo.matches('[data-filter="validity-query"]')) {
    view.query = alvo.value;
    refreshResultados();
    return;
  }
  if (alvo.matches('[data-filter="validity-venc-busca"]')) {
    view.busca = alvo.value;
    if (ui.route?.tab === 'vencimentos') ui.route = { ...ui.route, busca: view.busca || null };
    refreshVencimentos();
    sincronizarEnderecoDaBusca();
  }
});

// Os seletores de empresa e requisito de Vencimentos trocam o recorte — e o
// recorte é endereço, então eles navegam (o link fica copiável). O evento é
// `change` porque `click` num `<select>` não diz qual opção ficou escolhida.
document.addEventListener('change', (event) => {
  const alvo = event.target;
  if (!(alvo instanceof Element)) return;
  const campo = alvo.closest('[data-venc-filter]');
  if (!campo) return;
  const valor = String(campo.value || '') || null;
  irParaVencimentos({ [campo.dataset.vencFilter]: valor });
});

// O formulário de Ajustes do processo é do módulo, não do fluxo documental:
// sem isto o submit recarregaria a página com os campos na query string. As
// faixas de alerta vivem no mesmo Ajustes e têm o mesmo tratamento.
document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.id === 'validity-process-form') {
    event.preventDefault();
    salvarProcesso(form);
    return;
  }
  if (form.id === 'validity-limites-form') {
    event.preventDefault();
    salvarLimites(form);
  }
});
