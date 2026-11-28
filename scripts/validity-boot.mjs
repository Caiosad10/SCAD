/**
 * Smoke test do **shell** das revisões 2 e 3, sem navegador.
 *
 * O `validity-check.mjs` prova o módulo (payload, telas, densidade, gavetas) e o
 * grafo de imports. Falta a pergunta que mais importa para o risco desta fatia:
 * **o `app.js` sobe e roteia certo com o perfil de cada ambiente?** Um nome de
 * import errado, um `parseRoute` quebrado ou uma guarda de ambiente furada
 * derrubam o app inteiro no navegador — inclusive as telas do fluxo documental
 * que duas pessoas usam todo dia.
 *
 * Aqui o `app.js` de verdade é importado contra um DOM mínimo e o servidor real
 * de dev: o boot roda, as rotas são trocadas por `hashchange` (o mesmo caminho do
 * iPad) e o HTML final de `#main` / `#masthead` / `#nav-slot` é conferido.
 *
 *   node scripts/validity-boot.mjs                       # perfil de terceiros
 *   SCAD_PROFILE=usr_sergio node scripts/validity-boot.mjs   # perfil documental
 *
 * O que ele NÃO faz: clicar, medir layout, ver cor, testar toque. Sem navegador
 * (CDP 9334 bloqueado nesta sessão) isso continua sendo validação visual do
 * usuário.
 */
const BASE = process.env.SCAD_URL || 'http://127.0.0.1:4188';
const PERFIL = process.env.SCAD_PROFILE || 'usr_terceiros';
const AREA_ESPERADA = process.env.SCAD_AREA || (PERFIL === 'usr_terceiros' ? 'terceiros' : 'sgq');

/* --------------------------------------------------------------- DOM mínimo */

class FakeEl {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this._html = '';
    this._text = '';
    this._subs = new Map();
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.className = '';
    this.classList = {
      add: () => {},
      remove: () => {},
      toggle: () => {},
      contains: () => false,
    };
  }
  set innerHTML(v) {
    this._html = String(v);
  }
  get innerHTML() {
    return this._html;
  }
  set textContent(v) {
    this._text = String(v);
  }
  get textContent() {
    return this._text;
  }
  addEventListener() {}
  removeEventListener() {}
  setAttribute() {}
  removeAttribute() {}
  getAttribute() {
    return null;
  }
  append() {}
  remove() {}
  focus() {}
  click() {}
  showModal() {}
  close() {}
  closest() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  querySelector(sel) {
    if (!this._subs.has(sel)) this._subs.set(sel, new FakeEl('span'));
    return this._subs.get(sel);
  }
  getAnimations() {
    return [];
  }
  getBoundingClientRect() {
    return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
  }
}

const nos = new Map();
const no = (id) => {
  if (!nos.has(id)) nos.set(id, new FakeEl('div'));
  return nos.get(id);
};

const ouvintes = { window: new Map(), document: new Map() };
const guardarOuvinte = (mapa) => (tipo, fn) => {
  if (!mapa.has(tipo)) mapa.set(tipo, []);
  mapa.get(tipo).push(fn);
};

function memoria() {
  const dados = new Map();
  return {
    getItem: (k) => (dados.has(k) ? dados.get(k) : null),
    setItem: (k, v) => dados.set(k, String(v)),
    removeItem: (k) => dados.delete(k),
    key: (i) => [...dados.keys()][i] ?? null,
    get length() {
      return dados.size;
    },
  };
}

globalThis.localStorage = memoria();
globalThis.sessionStorage = memoria();
// A leitura de `ui.profileId` acontece na importação do store: o perfil lembrado
// tem de estar gravado ANTES de o app ser importado, como no navegador.
localStorage.setItem('scad:profile', PERFIL);

globalThis.location = { hash: '#/' };
globalThis.history = {
  replaceState(_a, _b, url) {
    location.hash = String(url);
  },
  pushState(_a, _b, url) {
    location.hash = String(url);
  },
};

const documento = {
  title: '',
  hidden: false,
  activeElement: null,
  body: new FakeEl('body'),
  documentElement: new FakeEl('html'),
  getElementById: (id) => no(id),
  createElement: (tag) => new FakeEl(tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: guardarOuvinte(ouvintes.document),
  removeEventListener() {},
};
globalThis.document = documento;

let quadro = 0;
globalThis.requestAnimationFrame = (fn) => {
  quadro += 1;
  setTimeout(() => fn(performance.now()), 0);
  return quadro;
};
globalThis.cancelAnimationFrame = () => {};
// Node 24 já tem um `navigator` global (só leitura) — sobrescrever exige defineProperty.
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true },
  configurable: true,
  writable: true,
});
globalThis.window = {
  matchMedia: () => ({ matches: false }),
  addEventListener: guardarOuvinte(ouvintes.window),
  removeEventListener() {},
  scrollTo() {},
  scrollY: 0,
  location: globalThis.location,
  history: globalThis.history,
};
globalThis.Element = FakeEl;
globalThis.HTMLElement = FakeEl;
globalThis.HTMLFormElement = class HTMLFormElement extends FakeEl {};
globalThis.FileReader = class {
  readAsDataURL() {}
};

// No navegador `/api/state` resolve contra a origem; no Node a URL relativa
// precisa do servidor na frente — mesma ponte que o `validity-check.mjs` usa.
const fetchReal = globalThis.fetch;
globalThis.fetch = (url, opts) =>
  fetchReal(typeof url === 'string' && url.startsWith('/') ? `${BASE}${url}` : url, opts);

/* ------------------------------------------------------------------ asserts */

let falhas = 0;
let total = 0;
function checar(condicao, texto) {
  total += 1;
  if (condicao) console.log(`  ok   ${texto}`);
  else {
    falhas += 1;
    console.log(`  FALHA ${texto}`);
    process.exitCode = 1;
  }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const esperar = async (predicado, ms = 8000) => {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    if (predicado()) return true;
    await espera(50);
  }
  return false;
};
const principal = () => no('main').innerHTML;
const cabecalho = () => no('masthead').innerHTML;
const capsula = () => no('nav-slot').innerHTML;
const LIXO = /undefined|NaN|\[object Object\]/;

/** Troca de tela pelo mesmo caminho do iPad: hash + hashchange. */
async function irParaHash(hash) {
  location.hash = hash;
  for (const fn of ouvintes.window.get('hashchange') || []) fn();
  await espera(600);
}

console.log(`Shell das revisões 2 e 3 — boot com o perfil ${PERFIL} (ambiente ${AREA_ESPERADA}) em ${BASE}\n`);

/* --------------------------------------------------------------------- boot */

console.log('1. Boot do app.js de verdade (DOM mínimo, servidor real)');
let erroBoot = null;
process.on('unhandledRejection', (err) => {
  erroBoot = err;
  console.error('REJEIÇÃO no boot:', err);
});
process.on('uncaughtException', (err) => {
  erroBoot = err;
  console.error('EXCEÇÃO no boot:', err);
});
await import(new URL('../public/js/app.js', import.meta.url).href);
const subiu = await esperar(() => principal().length > 0);
checar(subiu && !erroBoot, `o app subiu e pintou a tela (${principal().length} caracteres em #main)${erroBoot ? ` — ${erroBoot}` : ''}`);

if (AREA_ESPERADA === 'terceiros') {
  /* ------------------------------------------------ perfil de terceiros */
  console.log('\n2. Perfil de terceiros: cai na área do módulo, nunca em Coleções');
  checar(
    await esperar(() => location.hash === '#/terceiros'),
    `o boot levou o perfil de terceiros para a área (#{hash} → ${location.hash})`
  );
  const lista = await esperar(() => principal().includes('Novo processo'));
  checar(lista && principal().includes('Gestão de Terceiros'), `#/terceiros renderizou a lista de processos (${principal().length} caracteres)`);
  checar(!principal().includes('Coleções') && !principal().includes('Nova coleção'), '#/terceiros não mostra nada de Coleções');
  checar(!LIXO.test(principal()) && !LIXO.test(cabecalho()), 'a lista de processos saiu sem “undefined”, “NaN” ou “[object Object]”');
  checar(
    no('masthead').className === 'masthead masthead--bare',
    `na lista de processos o cabeçalho é o simples (${no('masthead').className})`
  );
  checar(capsula() === '', 'na lista de processos a cápsula está escondida (como em Coleções)');

  const state = await (await fetch(`${BASE}/api/validity/state`)).json();
  const proc = state.processes.find((p) => /Contratos 2026/.test(p.name)) || state.processes[0];
  const processo = (
    await (await fetch(`${BASE}/api/validity/state?processId=${encodeURIComponent(proc.id)}`)).json()
  );
  const empresa = processo.companies.slice().sort((x, y) => (y.stats?.docs || 0) - (x.stats?.docs || 0))[0];

  console.log('\n3. Cápsula de 4 abas dentro do processo de validade');
  await irParaHash(`#/terceiros/${proc.id}/painel`);
  checar(
    await esperar(() => principal().includes('Vencendo agora')),
    'aba Painel renderizou (contadores + lista + pendências)'
  );
  const cap = capsula();
  checar(
    ['Painel', 'Empresas', 'Vencimentos', 'Ajustes'].every((aba) => cap.includes(aba)),
    'a cápsula mostra as quatro abas da revisão 3 dentro do processo'
  );
  checar(
    ['painel', 'empresas', 'vencimentos', 'ajustes'].every((aba) => cap.includes(`#/terceiros/${proc.id}/${aba}`)),
    'cada item da cápsula tem a sua rota'
  );
  checar(cap.includes(`data-nav="v-painel"`), 'a cápsula usa os ids do ambiente de terceiros (não os do fluxo documental)');
  // O título e o rótulo do "voltar" entram por `textContent` (como no app), por
  // isso a conferência é no nó, não no innerHTML do cabeçalho.
  const tituloModulo = no('masthead').querySelector('[data-mast-title]').textContent;
  checar(
    no('masthead').className === 'masthead' &&
      cabecalho().includes('Gestão de Terceiros') &&
      tituloModulo === proc.name,
    `o cabeçalho de contexto mostra o ambiente e o nome do processo (título: “${tituloModulo}”)`
  );
  checar(
    cabecalho().includes('href="#/terceiros"') && cabecalho().includes('Processos de validade'),
    'o cabeçalho tem o botão de voltar para os processos'
  );

  console.log('\n4. Cabeçalho, lista de empresas e ficha renderizam pelo roteador do app');
  checar(
    principal().includes('class="validity-reqlist"') &&
      !principal().includes('matrix__scroll') &&
      principal().includes(`/vencimentos/vencido`),
    'o Painel do shell traz a lista expansível de empresas (sem matriz) e os contadores como filtro de Vencimentos'
  );
  await irParaHash(`#/terceiros/${proc.id}/empresas`);
  checar(await esperar(() => principal().includes('validity-results')), 'aba Empresas renderizou a lista');
  checar(
    processo.companies.every((c) => principal().includes(c.name)),
    `a lista mostra as ${processo.companies.length} empresas do processo`
  );
  checar(
    (principal().match(/class="validity-company"/g) || []).length === processo.companies.length &&
      !principal().includes('docrow--empresa'),
    `a lista é uma grade de ${processo.companies.length} cartões de empresa (.validity-empresas)`
  );
  const outra = state.processes.find((p) => p.id !== proc.id);
  const outroProcesso = (await (await fetch(`${BASE}/api/validity/state?processId=${encodeURIComponent(outra.id)}`)).json());
  checar(
    !outroProcesso.companies.some((c) => principal().includes(c.name)),
    'a lista não mostra empresa do outro processo'
  );

  await irParaHash(`#/terceiros/${proc.id}/empresas/${empresa.id}`);
  checar(
    await esperar(() => principal().includes('validity-ficha-doc')),
    'a ficha da empresa renderizou em duas colunas (catálogo à esquerda, documento à direita)'
  );
  checar(
    principal().includes('class="workspace"') &&
      principal().includes('data-action="validity-ficha-req"') &&
      principal().includes('data-action="validity-remove-requirement"'),
    'a ficha tem o seletor de requisitos e o documento escolhido com as ações'
  );
  checar(
    principal().includes(empresa.name) && principal().includes('data-action="validity-renew"'),
    'a ficha tem o nome da empresa e as ações dos documentos (renovar)'
  );
  checar(location.hash === `#/terceiros/${proc.id}/empresas/${empresa.id}`, 'a rota da ficha é própria e fica no endereço');

  // Endereço antigo da aba que saiu na revisão 3: cai no Ajustes, sem exceção.
  // O vocabulário dentro do Ajustes é a fatia seguinte.
  await irParaHash(`#/terceiros/${proc.id}/requisitos`);
  checar(
    await esperar(() => principal().includes('validity-process-form')),
    `o endereço antigo .../requisitos cai no Ajustes (${location.hash})`
  );

  await irParaHash(`#/terceiros/${proc.id}/vencimentos/vencido`);
  checar(
    await esperar(() => principal().includes('validity-venc-faixas')),
    `a aba Vencimentos renderiza a lista filtrada, com os botões de faixa — ${location.hash}`
  );
  checar(
    !principal().includes('Vencendo agora'),
    'a aba Vencimentos é a lista, e não o Painel: "Vencendo agora" fica no Painel'
  );

  await irParaHash(`#/terceiros/${proc.id}/ajustes`);
  checar(
    await esperar(() => principal().includes('validity-process-form')),
    'aba Ajustes renderizou os dados do processo'
  );
  checar(principal().includes('data-action="validity-delete-process"'), 'Ajustes permite excluir o processo');

  console.log('\n5. Guarda de ambiente: o perfil de terceiros não alcança o fluxo documental');
  const rotasProibidas = ['#/', '#/documentos', '#/analisar', '#/apontamentos', '#/ajustes', '#/colecoes', '#/colecoes/c1'];
  let furadas = [];
  for (const rota of rotasProibidas) {
    await irParaHash(rota);
    await espera(250);
    if (location.hash !== '#/terceiros') furadas.push(`${rota} → ${location.hash}`);
  }
  checar(furadas.length === 0, `tentativa de 7 rotas do fluxo documental: todas voltam para #/terceiros${furadas.length ? ` → ${furadas.join(', ')}` : ''}`);
  checar(
    await esperar(() => principal().includes('Gestão de Terceiros') && principal().includes('Novo processo')),
    'depois das tentativas a área continua na lista de processos'
  );
  checar(!LIXO.test(principal()) && !LIXO.test(cabecalho()) && !LIXO.test(capsula()), 'nada de “undefined”, “NaN” ou “[object Object]” em nenhuma parte do shell da área');
} else {
  /* ------------------------------------------------- perfil documental */
  console.log('\n2. Perfil documental: tudo como hoje');
  await espera(800);
  checar(location.hash === '#/', `o boot manteve o perfil documental no Painel (${location.hash})`);
  const painel = await esperar(() => principal().length > 2000);
  checar(painel, `o Painel renderizou (${principal().length} caracteres)`);
  checar(!principal().includes('Novo processo') && !principal().includes('Vencendo agora'), 'o Painel não tem nada da Gestão de Terceiros');
  const cap = capsula();
  checar(
    ['Painel', 'Documentos', 'Analisar', 'Apontamentos', 'Ajustes'].every((aba) => cap.includes(aba)),
    'a cápsula é a do fluxo documental (5 itens, como sempre)'
  );
  checar(
    !cap.includes('Gestão de Terceiros') && !cap.includes('data-nav="v-') && !cap.includes('terceiros'),
    'a cápsula não tem item de Gestão de Terceiros'
  );
  const rotuloVoltar = no('masthead').querySelector('[data-mast-back-label]').textContent;
  const tituloDoc = no('masthead').querySelector('[data-mast-title]').textContent;
  checar(
    no('masthead').className === 'masthead' && rotuloVoltar === 'Voltar para processos',
    `o cabeçalho de contexto do processo documental continua o de sempre (“${rotuloVoltar}”)`
  );
  checar(tituloDoc.length > 0, `o cabeçalho traz o nome do processo (${tituloDoc})`);

  console.log('\n3. Guarda de ambiente: o perfil documental não alcança a Gestão de Terceiros');
  const proibidas = ['#/terceiros', '#/terceiros/vpr_qualquer/painel', '#/terceiros/vpr_qualquer/empresas'];
  let furadas = [];
  for (const rota of proibidas) {
    await irParaHash(rota);
    await espera(250);
    if (location.hash !== '#/') furadas.push(`${rota} → ${location.hash}`);
  }
  checar(furadas.length === 0, `tentativa de 3 rotas do módulo: todas voltam para o Painel${furadas.length ? ` → ${furadas.join(', ')}` : ''}`);
  checar(!LIXO.test(principal()) && !LIXO.test(cabecalho()) && !LIXO.test(capsula()), 'nada de “undefined”, “NaN” ou “[object Object]” no fluxo documental');

  console.log('\n4. Regressão: as telas do uso diário continuam renderizando');
  // As telas de Coleções/Processos/Documentos/Analisar/Apontamentos/Ajustes são
  // ferramenta de trabalho de duas pessoas: a fatia não pode tê-las mexido.
  const telasDiarias = [
    ['#/documentos', 'Documentos'],
    ['#/analisar', 'Analisar'],
    ['#/apontamentos', 'Apontamentos'],
    ['#/ajustes', 'Ajustes'],
    ['#/colecoes', 'Coleções'],
  ];
  let quebradas = [];
  for (const [rota, marca] of telasDiarias) {
    await irParaHash(rota);
    const ok = await esperar(() => principal().length > 1200 && !LIXO.test(principal()));
    if (!ok || !location.hash.startsWith(rota)) quebradas.push(`${rota} (${principal().length} caracteres, ${location.hash})`);
    else console.log(`  ok   ${rota} renderizou ${principal().length} caracteres de ${marca}`);
  }
  checar(quebradas.length === 0, `as 5 telas do fluxo documental renderizam sem erro${quebradas.length ? ` → ${quebradas.join(' · ')}` : ''}`);
  const colecaoId = (await (await fetch(`${BASE}/api/state`)).json()).collections?.[0]?.id;
  if (colecaoId) {
    await irParaHash(`#/colecoes/${colecaoId}`);
    checar(
      await esperar(() => principal().includes('Novo processo')),
      `a lista de processos de uma coleção renderiza (#/colecoes/${colecaoId})`
    );
  }
  checar(
    !principal().includes('Vencendo agora') && !principal().includes('validity-results') && !principal().includes('validity-process-form'),
    'nenhuma tela do fluxo documental traz conteúdo da Gestão de Terceiros'
  );

  console.log('\n5. Troca de perfil: o menu de perfis é uma tela e a cápsula acompanha');
  await irParaHash('#/perfil');
  checar(await esperar(() => principal().includes('Quem está usando o SCAD')), '#/perfil renderizou a escolha de perfil');
  checar(
    principal().includes('data-action="choose-profile"') && principal().includes('data-profile-id='),
    'cada perfil é um cartão clicável (com data-profile-id, que o roteiro de QA usa)'
  );
  checar(principal().includes('Fluxo documental') && principal().includes('Gestão de Terceiros'), 'a tela mostra o ambiente de cada perfil');
  checar(capsula() === '', 'na escolha de perfil não há cápsula');
}

console.log(`\n${total - falhas}/${total} verificações passaram.`);
if (falhas) console.log(`${falhas} falha(s) — veja as linhas FALHA acima.`);
process.exit(falhas ? 1 : 0);
