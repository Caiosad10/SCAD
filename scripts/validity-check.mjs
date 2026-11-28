/**
 * Verificação do módulo **Gestão de Terceiros** sem navegador — revisões 2 e 3.
 *
 * O que ele faz de verdade:
 *   1. lê o contrato da API que as telas usam (`/api/validity/state` sem
 *      parâmetro = lista de processos; com `?processId=` = o processo; com
 *      `&companyId=` = a ficha) e confere os campos calculados, a ordenação dos
 *      críticos, o isolamento entre processos e a regra do 409 na renovação;
 *   2. confere o **grafo de imports** de TODO o frontend: cada `import { nome }`
 *      aponta para um `export` que existe. Nome errado derruba o app inteiro no
 *      navegador (inclusive as telas do fluxo documental) e ESM sem bundler não
 *      avisa;
 *   3. importa os módulos do frontend e renderiza as telas com o payload real:
 *      lista de processos, as quatro abas do processo, a ficha da empresa e o
 *      cabeçalho de contexto do processo;
 *   4. mede a **densidade** de forma objetiva (uma tela, um assunto): a lista de
 *      empresas não traz o painel, a aba Painel não traz catálogo nem a ficha, os
 *      contadores são células de um cartão só;
 *   5. confere o que a **revisão 3** mudou: a matriz empresa × requisito no
 *      Painel (classes do painel documental), os contadores como filtro de
 *      Vencimentos, o seletor de pendências e a lista de empresas em linhas;
 *   6. abre as gavetas contra um DOM mínimo e confere o HTML de cada uma.
 *
 * O que ele NÃO faz: clicar, medir layout, testar toque, ver cor ou rolagem
 * lateral. Isso pede navegador com CDP (scripts/cdp.mjs, 9334) — bloqueado nesta
 * sessão. Nada aqui substitui a validação visual do usuário.
 *
 *   node scripts/validity-check.mjs
 *   SCAD_URL=http://127.0.0.1:4188 node scripts/validity-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BASE = process.env.SCAD_URL || 'http://127.0.0.1:4188';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const JS_DIR = path.join(AQUI, '..', 'public', 'js');

/* --------------------------------------------------------------- DOM mínimo */

class FakeEl {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this._html = '';
    this._subs = new Map();
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.checked = false;
    this.files = [];
    this.textContent = '';
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  set innerHTML(v) {
    this._html = String(v);
  }
  get innerHTML() {
    return this._html;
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
    if (!this._subs.has(sel)) this._subs.set(sel, new FakeEl('div'));
    return this._subs.get(sel);
  }
  getBoundingClientRect() {
    return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
  }
}

const dialogs = [];
globalThis.document = {
  addEventListener() {},
  removeEventListener() {},
  createElement: (tag) => new FakeEl(tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: (id) => (id === 'dialogs' ? { append: (el) => dialogs.push(el) } : null),
  body: new FakeEl('body'),
  activeElement: null,
  hidden: false,
};
globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };

const fetchReal = globalThis.fetch;
globalThis.fetch = (url, opts) =>
  fetchReal(typeof url === 'string' && url.startsWith('/') ? `${BASE}${url}` : url, opts);

/* ------------------------------------------------------------------ asserts */

let falhas = 0;
let total = 0;
function checar(condicao, texto) {
  total += 1;
  if (condicao) {
    console.log(`  ok   ${texto}`);
  } else {
    falhas += 1;
    console.log(`  FALHA ${texto}`);
    process.exitCode = 1;
  }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const html = (txt) => String(txt || '');
const LIXO = /undefined|NaN|\[object Object\]/;
const semLixo = (txt, rotulo) => checar(!LIXO.test(txt), `${rotulo}: sem “undefined”, “NaN” ou “[object Object]”`);

/**
 * Expectativa que pertence à **fatia seguinte** (lista filtrada de Vencimentos
 * e vocabulário de requisitos dentro do Ajustes): falhar hoje é o esperado, mas
 * a linha aparece como `pendente`, não como `ok` — e o rodapé conta quantas são.
 */
let pendentes = 0;
function pendente(condicao, texto) {
  total += 1;
  if (condicao) console.log(`  ok   ${texto}`);
  else {
    pendentes += 1;
    console.log(`  pendente [fatia seguinte] ${texto}`);
  }
}

async function json(caminho, opcoes) {
  const res = await fetchReal(`${BASE}${caminho}`, opcoes);
  const texto = await res.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = { raw: texto };
  }
  return { status: res.status, dados };
}

/* ------------------------------------------------------------- 0. servidor */

console.log(`Módulo Gestão de Terceiros — verificação das revisões 2 e 3 em ${BASE}\n`);
const saude = await json('/api/health');
checar(saude.dados?.ok === true, `servidor dev responde (/api/health ok, versão ${saude.dados?.version})`);

/* ------------------------------------------------- 1. contrato da API rev2 */

console.log('\n1. Contrato da API que as telas usam');
const lista = (await json('/api/validity/state')).dados;
checar(
  Array.isArray(lista?.processes) && lista.processes.length === 2,
  `state (sem parâmetro): payload leve com a lista de processos (${lista?.processes?.length})`
);
checar(
  (lista?.companies || []).length === 0 && (lista?.docs || []).length === 0 && lista?.process === null,
  'state (sem parâmetro): sem empresas e sem documentos — é a lista de processos, não o módulo inteiro'
);
checar(
  (lista?.processes || []).every((p) => p.stats && typeof p.stats.companies === 'number' && typeof p.stats.docs === 'number'),
  'state (sem parâmetro): cada processo traz stats (empresas, documentos, críticos, pendências)'
);
checar((lista?.requirements?.length || 0) >= 12, `state: vocabulário do módulo com ≥12 requisitos (${lista?.requirements?.length})`);

const procA = (lista?.processes || []).find((p) => /Contratos 2026/.test(p.name || '')) || null;
const procB = (lista?.processes || []).find((p) => /Obra TIM 114/.test(p.name || '')) || null;
checar(Boolean(procA && procB), `state: os dois processos semeados estão na lista (A: ${procA?.name} · B: ${procB?.name})`);
// As contagens são conferidas contra o **próprio payload** — com piso de
// semeadura, não com número fixo. Este verificador roda contra o servidor de
// desenvolvimento, e quem usa o sistema cria documento no meio do caminho: dois
// documentos de teste do usuário (26/11) quebraram estas linhas na rodada 4 sem
// que nada no código estivesse errado.
checar(
  procA?.stats?.companies >= 3 && procA?.stats?.docs >= 10,
  `state: processo A com ≥3 empresas e ≥10 documentos (${procA?.stats?.companies}/${procA?.stats?.docs})`
);
checar(
  procB?.stats?.companies >= 2 && procB?.stats?.docs >= 6,
  `state: processo B com ≥2 empresas e ≥6 documentos (${procB?.stats?.companies}/${procB?.stats?.docs})`
);

const a = (await json(`/api/validity/state?processId=${encodeURIComponent(procA.id)}`)).dados;
checar(a?.process?.id === procA.id, `state?processId: devolve o processo A (${a?.process?.name})`);
checar(
  (a?.companies || []).length >= 3 && (a?.docs || []).length >= 10,
  `state?processId: ≥3 empresas e ≥10 documentos do A (${a?.companies?.length}/${a?.docs?.length})`
);
checar(
  a?.counts?.companies === (a?.companies || []).length &&
    a?.counts?.docs === (a?.docs || []).length &&
    typeof a?.counts?.vencido === 'number',
  `state?processId: counts do processo batem com as listas que ele mesmo devolve (empresas ${a?.counts?.companies}, documentos ${a?.counts?.docs}, vencidos ${a?.counts?.vencido})`
);
{
  const dias = (a?.criticos || []).map((d) => (d.diasRestantes === null ? 99999 : d.diasRestantes));
  const ordenado = dias.every((valor, i) => i === 0 || dias[i - 1] <= valor);
  checar((a?.criticos?.length || 0) > 0 && ordenado, `state?processId: criticos ordenados por urgência (${dias.join(', ')})`);
  checar(
    (a?.criticos || []).every((d) => typeof d.companyName === 'string' && d.companyName.length > 0),
    'state?processId: cada crítico traz companyName (o painel mostra a empresa)'
  );
}
checar(
  (a?.docs || []).every(
    (d) => typeof d.faixa === 'string' && typeof d.emCobranca === 'boolean' && 'diasRestantes' in d && !('status' in d)
  ) &&
    (a?.docs || []).every((d) => 'pendenteAnexo' in d && 'descarteEm' in d && 'descarteVencido' in d),
  'state?processId: cada documento traz faixa, emCobranca (booleano), diasRestantes, pendenteAnexo, descarteEm e descarteVencido — e não existe mais o campo `status`'
);
checar(
  (a?.docs || []).every((d) => !('events' in d) && !('charges' in d)) && 'cobrancas' in (a?.docs?.[0] || {}),
  'state?processId: payload leve — sem events/charges, só a contagem de cobranças'
);
{
  const stats = (a?.companies || []).map((c) => c.stats || {});
  checar(
    stats.every((s) => typeof s.faltando === 'number' && typeof s.pendentesAnexo === 'number' && typeof s.pendencias === 'number' && typeof s.criticos === 'number'),
    'state?processId: stats de cada empresa (faltando, sem anexo, pendências, críticos)'
  );
}

/* isolamento: empresa e documento pertencem a UM processo */
const b = (await json(`/api/validity/state?processId=${encodeURIComponent(procB.id)}`)).dados;
checar((b?.companies || []).length >= 2 && (b?.docs || []).length >= 6, `state?processId: processo B com ≥2 empresas e ≥6 documentos (${b?.companies?.length}/${b?.docs?.length})`);
{
  const idsA = new Set((a?.companies || []).map((c) => c.id));
  const idsB = new Set((b?.companies || []).map((c) => c.id));
  const colisao = [...idsA].filter((id) => idsB.has(id));
  checar(colisao.length === 0, `isolamento: nenhuma empresa aparece nos dois processos (${colisao.length} colisões)`);
  const docsForaDoProcesso = (b?.docs || []).filter((d) => idsA.has(d.companyId));
  checar(docsForaDoProcesso.length === 0, 'isolamento: nenhum documento do B aponta para empresa do A');
  checar(
    (a?.companies || []).every((c) => c.processId === procA.id) &&
      (b?.companies || []).every((c) => c.processId === procB.id),
    'isolamento: cada empresa carrega o processId do seu processo'
  );
}

/* ficha: escopo por empresa dentro do processo */
const empresaA = (a?.companies || []).slice().sort((x, y) => (y.stats?.docs || 0) - (x.stats?.docs || 0))[0] || null;
const escopo = (
  await json(`/api/validity/state?processId=${encodeURIComponent(procA.id)}&companyId=${encodeURIComponent(empresaA.id)}`)
).dados;
checar(escopo?.company?.id === empresaA.id, `state?companyId: devolve a empresa pedida (${escopo?.company?.name})`);
checar(
  (escopo?.docs || []).length === empresaA.stats.docs && (escopo?.docs || []).every((d) => d.companyId === empresaA.id),
  `state?companyId: só os ${escopo?.docs?.length} documentos daquela empresa`
);
checar(
  (escopo?.docs || []).some((d) => d.faixa === 'sem_vencimento') && (escopo?.docs || []).some((d) => d.pendenteAnexo === true),
  'state?companyId: há documento sem vencimento e documento sem anexo (os avisos da ficha)'
);

const docId = (escopo?.docs || []).find((d) => d.file)?.id || escopo?.docs?.[0]?.id;
const doc = (await json(`/api/validity/docs/${docId}`)).dados;
checar(
  doc?.document?.id === docId && doc?.company?.id === empresaA.id,
  `GET docs/:id: documento completo + company (${doc?.company?.name})`
);
checar(
  Array.isArray(doc?.document?.events) && doc.document.events.length > 0,
  `GET docs/:id: trilha completa (${doc?.document?.events?.length} evento(s): ${(doc?.document?.events || []).map((e) => e.type).join(', ')})`
);
checar(Array.isArray(doc?.document?.charges), 'GET docs/:id: cobranças registradas junto (a gaveta da trilha mostra)');

/* regra do módulo: renovação sem anexo é recusada e não mexe no banco */
const revAntes = (await json('/api/validity/state')).dados.rev;
const renovacao = await json(`/api/validity/docs/${docId}/renew`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-SCAD-Actor': 'usr_sergio' },
  body: JSON.stringify({ validade: '2030-01-01' }),
});
const revDepois = (await json('/api/validity/state')).dados.rev;
checar(renovacao.status === 409, `POST renew sem arquivo: 409 (${JSON.stringify(renovacao.dados?.error)})`);
checar(revAntes === revDepois, `POST renew sem arquivo: nada foi gravado (rev ${revAntes} → ${revDepois})`);

/* --- rodada 4: o id do documento novo vem do lugar certo da resposta --- */
{
  // O defeito que o usuário encontrou em 26/11: ao criar um documento com o
  // arquivo já escolhido, o arquivo não era vinculado e o documento nascia
  // "falta anexar". A causa era o **caminho da resposta** — o cliente procurava
  // o id em `resposta.dados.document.id`, e a criação devolve o documento no
  // topo. Conferência de contrato: o que serve o servidor × o que o cliente lê.
  const fonteCliente = fs.readFileSync(path.join(JS_DIR, 'validity.js'), 'utf8');
  const fonteServidor = fs.readFileSync(path.join(AQUI, '..', 'server.mjs'), 'utf8');
  const rotaCriacao =
    (fonteServidor.match(
      /pathname === '\/api\/validity\/docs' && method === 'POST'[\s\S]*?sendJson\(res, 201, result\)/
    ) || [''])[0];
  checar(
    /document:\s*decorarValidityDoc/.test(rotaCriacao) && !/dados:\s*\{/.test(rotaCriacao),
    'POST /api/validity/docs: devolve `{ rev, state, document }` no topo da resposta (201), sem envelope'
  );
  checar(
    /resposta\?\.document\?\.id/.test(fonteCliente) && !/resposta\?\.dados\?\.document/.test(fonteCliente),
    'documento novo: o cliente lê o id em `resposta.document.id` — é isso que vincula o arquivo escolhido no diálogo'
  );
}

/* ------------------------------------------- 2. grafo de imports do frontend */

console.log('\n2. Grafo de imports: todo import nomeado tem export do outro lado');

function arquivosJs(dir) {
  const saida = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const completo = path.join(dir, entrada.name);
    if (entrada.isDirectory()) saida.push(...arquivosJs(completo));
    else if (entrada.name.endsWith('.js')) saida.push(completo);
  }
  return saida;
}

/** Nomes que o módulo exporta — cobre as formas usadas no projeto. */
function exportsDoModulo(fonte) {
  const nomes = new Set();
  const declaracao = /export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_$]+)/g;
  let m;
  while ((m = declaracao.exec(fonte))) nomes.add(m[1]);
  const bloco = /export\s*\{([^}]*)\}/g;
  while ((m = bloco.exec(fonte))) {
    for (const parte of m[1].split(',')) {
      const texto = parte.trim();
      if (!texto) continue;
      const alias = texto.split(/\s+as\s+/);
      nomes.add((alias[1] || alias[0]).trim());
    }
  }
  if (/export\s+default\b/.test(fonte)) nomes.add('default');
  return nomes;
}

/** Imports com caminho relativo e os nomes que eles puxam de lá. */
function importsDoModulo(fonte) {
  const lista = [];
  const re = /import\s+([^'"]*?)\s*from\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(fonte))) {
    const clausula = m[1].trim();
    const alvo = m[2];
    if (!alvo.startsWith('.')) continue;
    const nomes = [];
    const chaves = /\{([\s\S]*)\}/.exec(clausula);
    if (chaves) {
      for (const parte of chaves[1].split(',')) {
        const texto = parte.trim();
        if (!texto) continue;
        const alias = texto.split(/\s+as\s+/);
        nomes.push(alias[0].trim());
      }
    }
    lista.push({ alvo, nomes });
  }
  return lista;
}

const arquivos = arquivosJs(JS_DIR);
const cache = new Map();
const lerFonte = (arquivo) => {
  if (!cache.has(arquivo)) cache.set(arquivo, fs.readFileSync(arquivo, 'utf8'));
  return cache.get(arquivo);
};
checar(arquivos.length > 10, `grafo: ${arquivos.length} módulos do frontend lidos em public/js`);

let arestas = 0;
const quebrados = [];
for (const arquivo of arquivos) {
  const fonte = lerFonte(arquivo);
  for (const { alvo, nomes } of importsDoModulo(fonte)) {
    const destino = path.resolve(path.dirname(arquivo), alvo);
    const rel = path.relative(JS_DIR, arquivo).replace(/\\/g, '/');
    if (!fs.existsSync(destino)) {
      quebrados.push(`${rel} → ${alvo} (arquivo não existe)`);
      continue;
    }
    const exportados = exportsDoModulo(lerFonte(destino));
    for (const nome of nomes) {
      arestas += 1;
      if (!exportados.has(nome)) quebrados.push(`${rel}: import { ${nome} } from '${alvo}' — não existe export com esse nome`);
    }
  }
}
checar(arestas > 40, `grafo: ${arestas} imports nomeados conferidos contra os exports dos destinos`);
checar(quebrados.length === 0, `grafo: nenhum import aponta para export inexistente${quebrados.length ? ` →\n      ${quebrados.join('\n      ')}` : ''}`);
{
  const criticos = ['public/js/app.js', 'public/js/validity.js', 'public/js/views/validity.js', 'public/js/views/profiles.js'];
  const nomesCriticos = ['validityScreen', 'validityMasthead', 'validitySyncCheck', 'renderProfileScreen', 'areaOf', 'areaInfo'];
  const fonteApp = lerFonte(path.join(JS_DIR, 'app.js'));
  checar(
    nomesCriticos.filter((n) => n !== 'renderProfileScreen' && n !== 'areaOf' && n !== 'areaInfo').every((n) => fonteApp.includes(n)),
    `grafo: app.js importa os nomes que o módulo exporta (${criticos.join(', ')})`
  );
}

/* ------------------------------------------- 3. rotas e ambientes (regras) */

console.log('\n3. Rotas e ambientes: o perfil manda na área (regras puras de routes.js)');
const routes = await import(pathToFileURL(path.join(JS_DIR, 'routes.js')).href);

checar(
  routes.rotaDoHash('#/terceiros').name === 'terceiros',
  'rotas: #/terceiros é a lista de processos'
);
checar(
  routes.rotaDoHash(`#/terceiros/${procA.id}`).tab === 'painel' &&
    routes.rotaDoHash(`#/terceiros/${procA.id}`).name === 'terceiro',
  'rotas: #/terceiros/<pid> abre o processo na aba Painel (com aba implícita)'
);
checar(
  routes.rotaDoHash(`#/terceiros/${procA.id}/empresas`).tab === 'empresas' &&
    routes.rotaDoHash(`#/terceiros/${procA.id}/empresas`).empresa === null,
  'rotas: .../empresas é a matriz (sem empresa)'
);
checar(
  routes.rotaDoHash(`#/terceiros/${procA.id}/empresas/${empresaA.id}`).empresa === empresaA.id,
  'rotas: .../empresas/<cid> é a ficha da empresa, dentro de Empresas'
);
checar(
  routes.rotaDoHash(`#/terceiros/${procA.id}/empresas/${empresaA.id}/lixo`).empresa === empresaA.id,
  'rotas: segmento a mais na ficha é ignorado (não inventa tela)'
);
checar(
  ['painel', 'empresas', 'vencimentos', 'ajustes'].every(
    (aba) => routes.rotaDoHash(`#/terceiros/${procA.id}/${aba}`).tab === aba
  ),
  'rotas: painel, empresas, vencimentos e ajustes são as quatro abas próprias'
);
checar(
  routes.rotaDoHash(`#/terceiros/${procA.id}/requisitos`).tab === 'ajustes',
  'rotas: o endereço antigo .../requisitos cai no Ajustes (a aba saiu na revisão 3)'
);
checar(
  routes.rotaDoHash(`#/terceiros/${procA.id}/vencimentos/vencido`).faixa === 'vencido' &&
    routes.rotaDoHash(`#/terceiros/${procA.id}/vencimentos/nao-existe`).faixa === null,
  'rotas: .../vencimentos/<faixa> guarda a faixa do filtro e ignora faixa inventada'
);
checar(
  routes.rotaDoHash(`#/terceiros/${procA.id}/nao-existe`).tab === 'painel',
  'rotas: aba desconhecida cai no Painel (endereço sempre válido)'
);
{
  const hash = routes.hashCanonico(routes.rotaDoHash(`#/terceiros/${procA.id}`));
  const hashFicha = routes.hashCanonico(routes.rotaDoHash(`#/terceiros/${procA.id}/empresas/${empresaA.id}`));
  const hashFaixa = routes.hashCanonico(routes.rotaDoHash(`#/terceiros/${procA.id}/vencimentos/vencido`));
  checar(
    hash === `#/terceiros/${procA.id}/painel` && hashFicha === `#/terceiros/${procA.id}/empresas/${empresaA.id}`,
    `rotas: hash canônico completa a aba e mantém a ficha (${hash})`
  );
  // O `parseRoute` do app reescreve o endereço pelo canônico: se o filtro de
  // Vencimentos não sobrevivesse aqui, o clique no contador cairia no Painel.
  checar(
    hashFaixa === `#/terceiros/${procA.id}/vencimentos/vencido`,
    `rotas: o filtro de faixa sobrevive ao endereço canônico (${hashFaixa})`
  );
  checar(routes.hashCanonico({ name: 'colecoes' }) === null, 'rotas: hash canônico só age na área de terceiros');
}
{
  const abas = routes.abasTerceiros(procA.id);
  checar(
    abas.length === 4 && abas.map((x) => x.tab).join(',') === 'painel,empresas,vencimentos,ajustes',
    `cápsula: 4 itens na ordem Painel · Empresas · Vencimentos · Ajustes (${abas.map((x) => x.label).join(', ')})`
  );
  checar(routes.abasTerceiros(null).length === 0, 'cápsula: fora de um processo de validade não há cápsula (como em Coleções)');
  const voltam = abas.every((aba) => {
    const rota = routes.rotaDoHash(aba.href);
    return rota.name === 'terceiro' && rota.id === procA.id && rota.tab === aba.tab;
  });
  checar(voltam, `cápsula: cada item tem rota própria e volta para a mesma aba (${abas.map((x) => x.href.replace('#/terceiros/' + procA.id + '/', '')).join(', ')})`);
  checar(new Set(abas.map((x) => x.id)).size === 4, 'cápsula: os quatro itens têm ids distintos (badge e pílula não se confundem)');
}
{
  const doDoc = ['dashboard', 'documents', 'document', 'workbench', 'findings', 'settings', 'collections', 'collection'];
  const empurrados = doDoc.map((name) => routes.destinoDoAmbiente('terceiros', { name }));
  checar(
    empurrados.every((destino) => destino === '#/terceiros'),
    `isolamento: no ambiente de terceiros nenhuma tela do fluxo documental é alcançável (${doDoc.length} telas → #/terceiros)`
  );
  checar(
    ['terceiros', 'terceiro'].every((name) => routes.destinoDoAmbiente('sgq', { name }) === '#/'),
    'isolamento: no ambiente documental a Gestão de Terceiros volta para o Painel (#/)'
  );
  checar(
    ['terceiros', 'terceiro'].every((name) => routes.destinoDoAmbiente('terceiros', { name }) === null),
    'isolamento: as telas da própria área ficam onde estão'
  );
  checar(
    ['sgq', 'terceiros'].every((area) => routes.destinoDoAmbiente(area, { name: 'perfil' }) === null),
    'perfil: #/perfil é a porta de entrada dos dois ambientes'
  );
}
checar(
  routes.areaDoPerfil({ area: 'terceiros' }) === 'terceiros' &&
    routes.areaDoPerfil({ area: 'sgq' }) === 'sgq' &&
    routes.areaDoPerfil({}) === 'sgq' &&
    routes.areaDoPerfil(null) === 'sgq',
  'perfil: `area` decide o ambiente e perfil sem o campo (ou sem perfil) é do fluxo documental'
);
checar(
  routes.HOME_DO_AMBIENTE.sgq === '#/' && routes.HOME_DO_AMBIENTE.terceiros === '#/terceiros',
  'perfil: cada ambiente tem a sua home (é para lá que a troca de perfil leva)'
);

/* -------------------------------------- 4. render das telas (módulos reais) */

console.log('\n4. Frontend: as telas da revisão 2 renderizam o payload real');
const { ui } = await import(pathToFileURL(path.join(JS_DIR, 'store.js')).href);
const validity = await import(pathToFileURL(path.join(JS_DIR, 'validity.js')).href);

let redesenhou = 0;
// O `refresh` do app é o renderAll, que por sua vez chama ensureValidityLoaded:
// imitar isso aqui prova a cadeia inteira (carga → redesenho → carga da rota).
validity.configureValidity({
  refresh: () => {
    redesenhou += 1;
    validity.ensureValidityLoaded();
  },
  navigate: () => {},
});

const esperarTela = async (predicado, ms = 5000) => {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    if (predicado(html(validity.validityScreen(ui.route)))) return true;
    await espera(40);
  }
  return false;
};
const irPara = async (rota, predicado, rotulo) => {
  ui.route = rota;
  validity.ensureValidityLoaded();
  const pronto = await esperarTela(predicado);
  const tela = html(validity.validityScreen(ui.route));
  checar(pronto && !tela.includes('Abrindo a gestão'), `${rotulo}: saiu do carregamento e renderizou ${tela.length} caracteres`);
  semLixo(tela, rotulo);
  return tela;
};

/* --- lista de processos (#/terceiros) --- */
const telaLista = await irPara(
  { name: 'terceiros', id: null, tab: null, empresa: null },
  (t) => t.includes('Novo processo') && t.includes(procA.name),
  'lista de processos'
);
checar(telaLista.includes('Gestão de Terceiros') && telaLista.includes('Novo processo'), 'lista: título da área e o botão “Novo processo”');
checar(telaLista.includes(procA.name) && telaLista.includes(procB.name), 'lista: os dois processos aparecem');
checar(
  telaLista.includes('data-action="validity-new-process"') &&
    !telaLista.includes('data-action="validity-new-company"'),
  'lista: criar processo é a ação da tela (empresa se cria dentro do processo)'
);
checar(
  telaLista.includes(`/${procA.id}/painel`) && telaLista.includes(`/${procB.id}/painel`),
  'lista: cada cartão de processo leva para a aba Painel daquele processo'
);
checar(
  telaLista.includes(`<b>${procA.stats.companies}</b>`) &&
    telaLista.includes(`<b>${procA.stats.docs}</b>`) &&
    telaLista.includes(`<b>${procA.stats.criticos}</b>`) &&
    telaLista.includes(`<b>${procA.stats.pendencias}</b>`),
  `lista: o cartão mostra o resumo do processo (${procA.stats.companies} empresas, ${procA.stats.docs} documentos, ${procA.stats.criticos} críticos, ${procA.stats.pendencias} pendências)`
);

/* --- aba Painel --- */
const telaPainel = await irPara(
  { name: 'terceiro', id: procA.id, tab: 'painel', empresa: null },
  (t) => t.includes('Vencendo agora'),
  'aba Painel'
);
// A régua de contadores tem **sete** células: as seis faixas (o eixo de contagem,
// desde a rodada 6) e, na 7ª, "Em cobrança" — que é **atributo** do documento, um
// recorte dos documentos já contados nas faixas. Ela vive nesta régua porque é
// onde o setor a lê e porque a grade tem sete colunas (com seis células sobrava um
// vão vazio no cartão — foi o que o usuário apontou na rodada 7).
{
  const rotulosDeFaixa = [...telaPainel.matchAll(/class="validity-count__label">([^<]+)</g)].map((m) => m[1]);
  checar(
    rotulosDeFaixa.join('|') === 'Vencido|Emergência|Urgência|Atenção|Regular|Sem vencimento|Em cobrança',
    `painel: as 6 faixas e a célula de cobrança, na ordem, sem vão na régua (${rotulosDeFaixa.join(', ')})`
  );
  const valorCobranca = [...telaPainel.matchAll(/aria-label="Em cobrança: (\d+) documento/g)].map((m) => Number(m[1]))[0];
  checar(
    valorCobranca === (a.counts.emCobranca || 0),
    `painel: a célula de cobrança mostra o total de documentos com cobrança registrada (${valorCobranca} = counts.emCobranca ${a.counts.emCobranca || 0})`
  );
}
checar(telaPainel.includes('Falta entregar') && telaPainel.includes('Falta anexar'), 'painel: separa “falta entregar” e “falta anexar”');
checar(
  (a.criticos || []).every((d) => telaPainel.includes(d.name) && telaPainel.includes(d.companyName)),
  `painel: nome e empresa de cada crítico (${(a.criticos || []).length})`
);
{
  const esperado = (a.counts.vencido || 0) + (a.counts.emergencia || 0) + (a.counts.urgencia || 0);
  checar(
    validity.validityNavBadge() === esperado,
    `painel: badge da cápsula = vencidos + emergência + urgência (${validity.validityNavBadge()})`
  );
}

/* --- revisão 3: contadores-filtro, matriz e seletor de pendências --- */
{
  const linksFaixa = [...telaPainel.matchAll(/class="validity-count validity-count--[a-z]+" href="([^"]+)"/g)].map((m) => m[1]);
  checar(linksFaixa.length === 7, `painel: as 7 células da régua são links (${linksFaixa.length})`);
  checar(
    linksFaixa.slice(0, 6).every((href) => href.includes(`#/terceiros/${procA.id}/vencimentos/`)) &&
      linksFaixa[6] === `#/terceiros/${procA.id}/vencimentos?cobranca=1`,
    `painel: das 7, as 6 faixas abrem a própria faixa e a de cobrança abre o recorte de cobrança (${linksFaixa[6]})`
  );
  checar(
    ['vencido', 'emergencia', 'urgencia', 'atencao', 'regular', 'sem_vencimento'].every((f) =>
      linksFaixa.includes(`#/terceiros/${procA.id}/vencimentos/${f}`)
    ),
    'painel: as 6 faixas têm o endereço de filtro certo'
  );
  const modos = [...telaPainel.matchAll(/data-action="validity-pend-mode" data-mode="([a-z]+)" aria-pressed="(true|false)"/g)];
  checar(
    modos.length === 4 && modos.map((m) => m[1]).join(',') === 'tudo,vencendo,entregar,anexar',
    `painel: o bloco é o seletor de 4 modos — a união primeiro, cada natureza depois (${modos.map((m) => m[1]).join(', ')})`
  );
  checar(
    modos.filter((m) => m[2] === 'true').length === 1 && telaPainel.includes('data-mode="tudo" aria-pressed="true"'),
    'painel: o modo da união é o padrão (um modo pressionado, e é ele)'
  );
  // Rodada 9: a célula da união perdeu o nome de dev. "Em aberto" é estado, como
  // as três naturezas irmãs — e a nota embaixo continua explicando a soma.
  {
    const rotulos = [...telaPainel.matchAll(
      /data-mode="([a-z]+)" aria-pressed="[a-z]+"><span class="validity-pend__num">\d+<\/span><span class="validity-pend__label">([^<]+)</g
    )].map((m) => `${m[1]}:${m[2]}`);
    checar(
      rotulos.join('|') === 'tudo:Em aberto|vencendo:Vencendo|entregar:Falta entregar|anexar:Falta anexar' &&
        !telaPainel.includes('Tudo que pede ação'),
      `painel: o seletor abre em "Em aberto" e as naturezas seguem (${rotulos.join(' · ')})`
    );
  }
  // CORRIGIDO EM 26/11 pelo usuário: a matriz virou **lista expansível**. Ela
  // funcionava, mas com 12 requisitos exigia rolagem lateral e foi reprovada
  // ("ter o scroll lateral/horizontal é bem ruim"). O que a lista tem de provar:
  // uma linha por empresa, o resumo certo e uma etiqueta por requisito do
  // catálogo, com o tom batendo com o payload.
  checar(
    !telaPainel.includes('matrix__scroll') && !telaPainel.includes('matrix__cell'),
    'painel: a matriz (e a rolagem lateral) saiu'
  );
  checar(
    telaPainel.includes('class="validity-reqlist"') &&
      (telaPainel.match(/class="validity-reqline"/g) || []).length === (a.companies || []).length,
    `painel: uma linha expansível por empresa (${(telaPainel.match(/class="validity-reqline"/g) || []).length})`
  );
  checar(
    telaPainel.includes('class="validity-reqline__head"') &&
      telaPainel.includes('class="validity-reqline__chips"'),
    'painel: a linha abre no lugar e as etiquetas ficam dentro dela'
  );
  {
    // Uma etiqueta por requisito do catálogo, com o tom calculado do payload.
    // O tom sai da **faixa** (rodada 6): "em cobrança" é atributo e não troca mais
    // o tom do documento — um vencido cobrado continua vermelho de vencido.
    const tomDe = (doc) => {
      if (!doc) return 'falta';
      if (['vencido', 'emergencia', 'urgencia'].includes(doc.faixa)) return 'alerta';
      return doc.faixa === 'atencao' ? 'atencao' : 'ok';
    };
    const dias = (d) => (d.diasRestantes === null || d.diasRestantes === undefined ? 99999 : d.diasRestantes);
    const esperado = { falta: 0, alerta: 0, atencao: 0, ok: 0 };
    let totalCatalogo = 0;
    let resumoConferido = true;
    const bruto = (n) => new Intl.NumberFormat('pt-BR').format(Number(n) || 0);
    // Uma linha do Painel por empresa: o `<li>` carrega o `data-company`.
    const linhas = telaPainel.split('<li class="validity-reqline"').slice(1);
    for (const company of a.companies || []) {
      const catalogo = company.requirementIds || [];
      totalCatalogo += catalogo.length;
      let comDoc = 0;
      for (const id of catalogo) {
        const meus = (a.docs || [])
          .filter((d) => d.companyId === company.id && d.requirementId === id)
          .sort((x, y) => dias(x) - dias(y) || String(x.name).localeCompare(String(y.name), 'pt-BR'));
        if (meus.length) comDoc += 1;
        esperado[tomDe(meus[0] || null)] += 1;
      }
      const faltando = catalogo.length - comDoc;
      // Rodada 4: a confirmação da conta **saiu da linha fechada** e passou a
      // viver na parte que expande. No desenho ela é um `<span>` por frase
      // separados por `<i>·</i>`, então a conferência é por frase — e a linha
      // fechada é conferida pelo avesso (não pode trazer nenhuma delas).
      const frases = [
        catalogo.length ? `${comDoc} de ${catalogo.length} entregues` : '',
        catalogo.length ? (faltando ? `${faltando} faltando` : 'nada faltando') : '',
        company.stats?.pendentesAnexo ? `${bruto(company.stats.pendentesAnexo)} sem arquivo` : '',
      ].filter(Boolean);
      const linha = linhas.find((pedaco) => pedaco.includes(`data-company="${company.id}"`)) || '';
      const fechada = (linha.match(/<summary[\s\S]*?<\/summary>/) || [''])[0];
      const aberta = (linha.match(/class="validity-reqline__resumo"[\s\S]*?<\/p>/) || [''])[0];
      if (!frases.every((frase) => aberta.includes(frase))) resumoConferido = false;
      if (frases.some((frase) => fechada.includes(frase))) resumoConferido = false;
    }
    const contado = {};
    for (const m of telaPainel.matchAll(/class="chip validity-reqline__chip is-([a-z]+)"/g)) {
      contado[m[1]] = (contado[m[1]] || 0) + 1;
    }
    checar(
      Object.entries(esperado).every(([tom, n]) => (contado[tom] || 0) === n),
      `painel: uma etiqueta por requisito do catálogo (${totalCatalogo}), com o tom do payload — falta ${esperado.falta}, alerta ${esperado.alerta}, atenção ${esperado.atencao}, ok ${esperado.ok} (desenhado: ${JSON.stringify(contado)})`
    );
    checar(
      resumoConferido,
      'painel: a confirmação de quantidade diz “N de M entregues”, “K faltando” e “J sem arquivo” — dentro da linha que expande, e não na linha fechada'
    );
    checar(
      (telaPainel.match(/validity-reqline__ficha/g) || []).length === (a.companies || []).length,
      `painel: cada linha leva à ficha da empresa (${(telaPainel.match(/validity-reqline__ficha/g) || []).length} botões)`
    );
  }
  {
    // A lista ("Vencendo agora" — nome que voltou na rodada 7, porque o título
    // descreve a união que o operador quer ver de relance) leva para a ficha **já
    // no requisito do item clicado** — a linha carrega a mesma chave que o seletor
    // da ficha usa.
    const chaves = [...telaPainel.matchAll(/data-action="validity-open-req" data-req="([^"]*)"/g)].map(
      (m) => m[1]
    );
    const catalogoPorEmpresa = new Map((a.companies || []).map((c) => [c.id, c.requirementIds || []]));
    const chaveDoDoc = (doc) => {
      if (!doc.requirementId) return '__sem__';
      return (catalogoPorEmpresa.get(doc.companyId) || []).includes(doc.requirementId)
        ? doc.requirementId
        : '__fora__';
    };
    const doses = (a.criticos || []).map(chaveDoDoc);
    const semArquivo = (a.docs || []).filter((d) => d.pendenteAnexo).map(chaveDoDoc);
    const entregas = (a.companies || []).flatMap((c) => c.stats?.faltandoIds || []);
    const todas = [...new Set([...doses, ...semArquivo, ...entregas])];
    checar(
      chaves.length > 0 && todas.every((chave) => chaves.includes(chave)),
      `painel: “Vencendo agora” aponta o requisito de cada item (${chaves.length} linhas, ${todas.length} chaves distintas)`
    );
    checar(
      chaves.every((chave) => chave.length > 0),
      'painel: nenhuma linha de “Vencendo agora” fica sem a chave do requisito'
    );
  }
  {
    // Os tons que o seed do dev não tem no processo A (em cobrança) e a
    // diferença entre "sem data" e "ok" — com um payload montado à mão, sem
    // mexer no banco do servidor.
    const views = await import(pathToFileURL(path.join(JS_DIR, 'views', 'validity.js')).href);
    const doc = (extra) => ({
      id: extra.id,
      companyId: 'emp_teste',
      requirementId: extra.requirementId,
      name: extra.name,
      status: extra.status,
      faixa: extra.status,
      diasRestantes: extra.diasRestantes ?? null,
      hasValidity: extra.status !== 'sem_vencimento',
      pendenteAnexo: Boolean(extra.pendenteAnexo),
    });
    const sintetico = {
      process: { id: 'vpr_teste', name: 'Processo de teste' },
      requirements: [
        { id: 'req_t1', label: 'Requisito um' },
        { id: 'req_t2', label: 'Requisito dois' },
        { id: 'req_t3', label: 'Requisito três' },
        { id: 'req_t4', label: 'Requisito quatro' },
      ],
      companies: [
        {
          id: 'emp_teste',
          name: 'Empresa de teste',
          requirementIds: ['req_t1', 'req_t2', 'req_t3', 'req_t4'],
          stats: { docs: 3, faltando: 1, faltandoIds: ['req_t4'], pendentesAnexo: 0, pendencias: 1, faixas: {} },
        },
      ],
      docs: [
        doc({ id: 'doc_t1', requirementId: 'req_t1', name: 'Documento em dia', status: 'regular', diasRestantes: 400 }),
        doc({ id: 'doc_t2', requirementId: 'req_t2', name: 'Documento a vencer', status: 'emergencia', diasRestantes: 10 }),
        doc({ id: 'doc_t3', requirementId: 'req_t3', name: 'Documento vencido', status: 'vencido', diasRestantes: -2 }),
      ],
      counts: {},
      criticos: [],
    };
    const telaEstados = views.renderValidityPanel(sintetico);
    // A linha fechada é a `<summary>`; a conta vive no resto do `<li>`.
    const fechadaEstados = (telaEstados.match(/<summary[\s\S]*?<\/summary>/) || [''])[0];
    const abertaEstados = (telaEstados.match(/class="validity-reqline__resumo"[\s\S]*?<\/p>/) || [''])[0];
    checar(
      ['is-ok', 'is-alerta', 'is-falta'].every((classe) => telaEstados.includes(classe)) &&
        abertaEstados.includes('3 de 4 entregues') &&
        abertaEstados.includes('1 faltando') &&
        !fechadaEstados.includes('entregues') &&
        !fechadaEstados.includes('faltando'),
      'painel: a lista desenha “tenho” (ok), “vencido” (alerta) e “falta entregar”; a conta fica na parte que expande'
    );
    {
      sintetico.companies[0].stats.pendentesAnexo = 2;
      const telaPend = views.renderValidityPanel(sintetico);
      const fechadaPend = (telaPend.match(/<summary[\s\S]*?<\/summary>/) || [''])[0];
      checar(
        /class="validity-reqline__resumo"[\s\S]*?2 sem arquivo/.test(telaPend) && !fechadaPend.includes('sem arquivo'),
        'painel: “N sem arquivo” também desce para a parte que expande'
      );
      sintetico.companies[0].stats.pendentesAnexo = 0;
    }
    checar(
      telaEstados.includes('title="Falta entregar Requisito quatro em Empresa de teste"'),
      'painel: a etiqueta que falta se explica no rótulo'
    );
    // Rodada 6: a cobrança é **atributo**. O documento em cobrança mantém o tom da
    // faixa (regular continua ok) e a cobrança aparece no rótulo de contexto —
    // antes o campo `status` trocava a faixa e ele virava "alerta".
    sintetico.docs[0].emCobranca = true;
    const telaCobranca = views.renderValidityPanel(sintetico);
    checar(
      (telaCobranca.match(/chip validity-reqline__chip is-alerta/g) || []).length === 2 &&
        telaCobranca.includes('Documento em dia') &&
        telaCobranca.includes('· em cobrança'),
      'painel: documento em cobrança mantém o tom da faixa (2 alertas, os com prazo) e ganha a marca “em cobrança” no rótulo'
    );
    sintetico.docs[0].emCobranca = false;
    sintetico.docs[0].faixa = 'sem_vencimento';
    sintetico.docs[0].hasValidity = false;
    const telaSemData = views.renderValidityPanel(sintetico);
    checar(
      telaSemData.includes('sem vencimento informado') &&
        (telaSemData.match(/chip validity-reqline__chip is-alerta/g) || []).length === 2,
      'painel: documento sem validade fica com o prazo escrito e não vira alerta (os 2 alertas são os com prazo)'
    );
  }
  {
    // Canto perigoso da partição (rodada 7): documento **vencido E sem arquivo**.
    // Ele conta uma vez só, em "Falta anexar" — e o selo da faixa continua na
    // linha. É o que faz a soma das células fechar sem esconder o que venceu.
    const views7 = await import(pathToFileURL(path.join(JS_DIR, 'views', 'validity.js')).href);
    const vencidoSemArquivo = {
      id: 'doc_overlap',
      companyId: 'emp_teste',
      requirementId: 'req_t1',
      name: 'Vencido e sem arquivo',
      status: 'vencido',
      faixa: 'vencido',
      diasRestantes: -3,
      hasValidity: true,
      pendenteAnexo: true,
      emCobranca: false,
    };
    const payload = {
      process: { id: 'vpr_teste', name: 'Processo de teste' },
      requirements: [{ id: 'req_t1', label: 'Requisito um' }],
      companies: [
        {
          id: 'emp_teste',
          name: 'Empresa de teste',
          requirementIds: ['req_t1'],
          stats: { docs: 1, faltando: 0, faltandoIds: [], pendentesAnexo: 1, pendencias: 1, faixas: {} },
        },
      ],
      docs: [vencidoSemArquivo],
      criticos: [vencidoSemArquivo],
      counts: {},
    };
    const numerosDoBloco = (tela) => {
      const numeros = {};
      for (const [, chave, valor] of tela.matchAll(
        /data-action="validity-pend-mode" data-mode="([a-z]+)" aria-pressed="(?:true|false)"><span class="validity-pend__num">(\d+)</g
      )) {
        numeros[chave] = Number(valor);
      }
      return numeros;
    };
    const telaOverlap = views7.renderValidityPanel(payload, { pendMode: 'tudo' });
    const numeros = numerosDoBloco(telaOverlap);
    const linhasOverlap = (telaOverlap.match(/class="validity-critico"/g) || []).length;
    checar(
      numeros.vencendo === 0 &&
        numeros.anexar === 1 &&
        numeros.entregar === 0 &&
        numeros.tudo === linhasOverlap &&
        linhasOverlap === 1,
      `painel: documento vencido E sem arquivo conta uma vez só, em "Falta anexar" (vencendo ${numeros.vencendo}, anexar ${numeros.anexar}, tudo ${numeros.tudo}, ${linhasOverlap} linha)`
    );
    checar(
      /class="validity-critico__stamp">[\s\S]{0,400}?[Vv]encido/.test(telaOverlap),
      'painel: o documento sem arquivo e vencido mantém o selo da faixa na linha'
    );
  }
  {
    // O seletor filtra a lista dentro do Painel: os quatro modos mudam a lista
    // sem trocar de rota nem recarregar o processo. E, desde a rodada 7, o número
    // da célula **tem de ser** o número de linhas que ela abre — era o defeito
    // apontado pelo usuário: a célula dizia 15 e a lista mostrava 20.
    const rota = { ...ui.route };
    const entregas = (a.companies || []).reduce((t, c) => t + (c.stats.faltando || 0), 0);
    const semArquivo = (a.docs || []).filter((d) => d.pendenteAnexo).length;

    const medir = (modo) => {
      validity.validityActions['validity-pend-mode']({ dataset: { mode: modo } });
      const tela = html(validity.validityScreen(rota));
      const numeros = {};
      for (const [, chave, valor] of tela.matchAll(
        /data-action="validity-pend-mode" data-mode="([a-z]+)" aria-pressed="(?:true|false)"><span class="validity-pend__num">(\d+)</g
      )) {
        numeros[chave] = Number(valor);
      }
      const linhas =
        (tela.match(/class="validity-critico"/g) || []).length +
        (tela.match(/validity-critico--falta/g) || []).length;
      return { tela, numeros, linhas, pressionado: tela.includes(`data-mode="${modo}" aria-pressed="true"`) };
    };

    const tudo = medir('tudo');
    const vencendo = medir('vencendo');
    const entregar = medir('entregar');
    const anexar = medir('anexar');

    checar(
      [tudo, vencendo, entregar, anexar].every((m) => m.pressionado) &&
        tudo.numeros.tudo === tudo.linhas &&
        vencendo.numeros.vencendo === vencendo.linhas &&
        entregar.numeros.entregar === entregar.linhas &&
        anexar.numeros.anexar === anexar.linhas,
      `painel: em cada modo, o número da célula é o número de linhas que ela abre (tudo ${tudo.numeros.tudo}=${tudo.linhas} · vencendo ${vencendo.numeros.vencendo}=${vencendo.linhas} · entregar ${entregar.numeros.entregar}=${entregar.linhas} · anexar ${anexar.numeros.anexar}=${anexar.linhas})`
    );
    checar(
      tudo.numeros.tudo === vencendo.numeros.vencendo + entregar.numeros.entregar + anexar.numeros.anexar,
      `painel: as três naturezas somam a união (${vencendo.numeros.vencendo} + ${entregar.numeros.entregar} + ${anexar.numeros.anexar} = ${tudo.numeros.tudo})`
    );
    checar(
      (entregar.tela.match(/validity-critico--falta/g) || []).length === entregas &&
        (entregar.tela.match(/class="validity-critico"/g) || []).length === 0,
      `painel “Falta entregar”: só as ${entregas} linhas de requisito sem documento, sem documento nenhum na lista`
    );
    checar(
      (anexar.tela.match(/class="validity-critico"/g) || []).length === semArquivo &&
        (anexar.tela.match(/validity-critico--falta/g) || []).length === 0,
      `painel “Falta anexar”: só os ${semArquivo} documentos sem arquivo`
    );
    {
      const idsCriticos = new Set((a.criticos || []).map((d) => d.id));
      const semArquivoNovos = (a.docs || []).filter((d) => d.pendenteAnexo && !idsCriticos.has(d.id)).length;
      checar(
        (tudo.tela.match(/validity-critico--falta/g) || []).length === entregas &&
          (tudo.tela.match(/class="validity-critico"/g) || []).length === (a.criticos || []).length + semArquivoNovos &&
          ui.route.tab === 'painel',
        `painel “Em aberto”: a união (${(a.criticos || []).length} críticos + ${semArquivoNovos} sem arquivo fora deles + ${entregas} a entregar), sem trocar de tela`
      );
    }
    {
      // "Em cobrança" **não** é filtro do bloco de baixo (correção do usuário na
      // rodada 7): ele vive como **7ª célula** da régua de contadores, apontando
      // para Vencimentos com `?cobranca=1`. Aqui se prova isso e o selo na linha.
      const semChip = !/data-action="validity-pend-cobranca"/.test(tudo.tela);
      const celulaCobranca = /class="validity-count validity-count--docs" href="[^"]*\?cobranca=1"/.test(tudo.tela);
      checar(
        semChip && celulaCobranca,
        'painel: a cobrança é a 7ª célula da régua (abre o recorte de cobrança) e não um chip no bloco de baixo'
      );
      const idsCriticos = new Set((a.criticos || []).map((d) => d.id));
      const naUniao = (d) => idsCriticos.has(d.id) || d.pendenteAnexo;
      const cobradosNaUniao = (a.docs || []).filter((d) => d.emCobranca && naUniao(d)).length;
      const linhasComSelo = (tudo.tela.match(/<a class="validity-critico"[\s\S]*?<\/a>/g) || []).filter((l) =>
        l.includes('Em cobrança')
      ).length;
      checar(
        cobradosNaUniao === 0 || linhasComSelo === cobradosNaUniao,
        `painel: toda linha em cobrança traz o selo “Em cobrança” (${linhasComSelo} de ${cobradosNaUniao} cobrado(s))`
      );
    }
  }
}

/* --- aba Vencimentos: a lista filtrada --- */
{
  const rotaVenc = routes.rotaDoHash(`#/terceiros/${procA.id}/vencimentos/vencido`);
  const telaVenc = await irPara(
    rotaVenc,
    (t) => t.includes('validity-venc-faixas'),
    'aba Vencimentos (endereço com faixa)'
  );
  checar(
    rotaVenc.tab === 'vencimentos' && rotaVenc.faixa === 'vencido',
    'vencimentos: o endereço .../vencimentos/vencido é da aba e guarda a faixa'
  );
  checar(
    telaVenc.includes('validity-venc-faixas') && !telaVenc.includes('Vencendo agora') && !LIXO.test(telaVenc),
    `vencimentos: a aba renderiza a lista filtrada, e não o Painel (${telaVenc.length} caracteres)`
  );
  // O filtro é aplicado de verdade? Trocar a faixa tem de mudar a lista.
  const telaRegular = await irPara(
    routes.rotaDoHash(`#/terceiros/${procA.id}/vencimentos/regular`),
    (t) => t.includes('validity-venc-faixas'),
    'aba Vencimentos (faixa regular)'
  );
  checar(telaVenc !== telaRegular, 'vencimentos: trocar a faixa muda a lista (o filtro é aplicado)');

  // A lista é **agrupada por empresa**, no padrão de Apontamentos: um cartão por
  // empresa, com as linhas de documento dentro e as ações na própria linha.
  const vencidos = (a.docs || []).filter((d) => d.faixa === 'vencido');
  const empresasComVencido = new Set(vencidos.map((d) => d.companyId));
  const grupos = (telaVenc.match(/class="card venc-group"/g) || []).length;
  const linhasVenc = (telaVenc.match(/class="docrow docrow--venc"/g) || []).length;
  checar(
    grupos === empresasComVencido.size && linhasVenc === vencidos.length,
    `vencimentos: ${grupos} cartões (um por empresa com vencido) e ${linhasVenc} linhas de documento`
  );
  checar(
    ['validity-preview', 'validity-charge', 'validity-renew'].every((x) =>
      telaVenc.includes(`data-action="${x}"`)
    ),
    'vencimentos: prévia, cobrar e renovar ficam na própria linha'
  );
  checar(
    !telaVenc.includes('venc-bancada') && !telaVenc.includes('validity-venc-doc'),
    'vencimentos: a bancada de duas colunas foi aposentada (sem painel lateral)'
  );
}

/* --- aba Empresas (lista de linhas) --- */
const telaEmpresas = await irPara(
  { name: 'terceiro', id: procA.id, tab: 'empresas', empresa: null },
  (t) => t.includes('validity-results') && t.includes(empresaA.name),
  'aba Empresas'
);
checar(
  (a.companies || []).every((c) => telaEmpresas.includes(c.name)),
  `empresas: as 3 empresas do processo na lista`
);
checar(
  !telaEmpresas.includes(procB.companies?.[0]?.name || '\u0000') && !(b.companies || []).some((c) => telaEmpresas.includes(c.name)),
  'empresas: nenhuma empresa do outro processo aparece'
);
checar(
  ['data-action="validity-new-company"', 'data-filter="validity-query"', 'data-action="validity-filter"', 'id="validity-results"'].every(
    (pedaco) => telaEmpresas.includes(pedaco)
  ),
  'empresas: “Nova empresa”, busca por nome/CNPJ, filtro por situação e o alvo do redesenho parcial'
);
checar(
  telaEmpresas.includes(`/${procA.id}/empresas/${empresaA.id}`),
  'empresas: cada linha leva para a ficha dentro do processo (rota própria)'
);
{
  // CORRIGIDO EM 26/11 pelo usuário: a lista de empresas volta a ser uma **grade
  // de cartões** (`.validity-empresas` > `.validity-company`). A linha na espinha
  // do `.docrow` foi reprovada — "parece quebrado": a empresa tem informação
  // demais, de naturezas diferentes, para caber numa linha.
  const grades = (telaEmpresas.match(/class="validity-empresas"/g) || []).length;
  const cartoes = (telaEmpresas.match(/class="validity-company"/g) || []).length;
  checar(
    grades === 1 && cartoes === (a.companies || []).length,
    `empresas: uma grade com ${cartoes} cartões, um por empresa`
  );
  checar(
    !telaEmpresas.includes('docrow--empresa'),
    'empresas: a linha na espinha do .docrow (reprovada) saiu'
  );
  const primeira = a.companies[0];
  checar(
    telaEmpresas.includes('class="validity-company__name"') &&
      telaEmpresas.includes('class="validity-company__meta"') &&
      telaEmpresas.includes('class="validity-company__selos"') &&
      (telaEmpresas.includes('class="validity-company__pend"') ||
        telaEmpresas.includes('class="validity-company__ok"')) &&
      telaEmpresas.includes(primeira.cnpj),
    'empresas: o cartão tem nome, CNPJ, contagens, selos de faixa e pendência'
  );
  checar(
    a.companies.every((c) => telaEmpresas.includes(`data-company="${c.id}"`)),
    `empresas: os ${a.companies.length} cartões se identificam por data-company`
  );
}

/* --- ficha: catálogo à esquerda (seletor), documento do requisito à direita --- */
const telaFicha = await irPara(
  { name: 'terceiro', id: procA.id, tab: 'empresas', empresa: empresaA.id },
  (t) => t.includes('validity-ficha-doc'),
  'ficha da empresa'
);
checar(telaFicha.includes(empresaA.name) && telaFicha.includes(empresaA.cnpj), 'ficha: nome e CNPJ da empresa');
checar(
  telaFicha.includes('class="workspace"') && telaFicha.includes('id="validity-ficha-doc"'),
  'ficha: duas colunas no padrão da bancada (.workspace + coluna do documento)'
);
{
  // O seletor da esquerda é o catálogo da empresa: uma linha por requisito.
  const catalogo = empresaA.requirementIds || [];
  const linhas = (telaFicha.match(/data-action="validity-ficha-req"/g) || []).length;
  const faltam = catalogo.filter((id) => !escopo.docs.some((d) => d.requirementId === id)).length;
  const marcadas = (telaFicha.match(/queue__count is-falta/g) || []).length;
  checar(linhas === catalogo.length, `ficha: o seletor lista os ${catalogo.length} requisitos do catálogo (${linhas} linhas)`);
  checar(
    marcadas === faltam,
    `ficha: o seletor marca o que falta entregar (${marcadas} de ${catalogo.length} linhas)`
  );
  const semReq = escopo.docs.filter((d) => !d.requirementId).length;
  checar(
    (semReq > 0) === telaFicha.includes('>Sem requisito<'),
    `ficha: o grupo “Sem requisito” aparece exatamente quando existe documento sem requisito (${semReq})`
  );
  checar(
    telaFicha.includes('data-action="validity-copy-catalog"') &&
      telaFicha.includes('data-action="validity-add-requirements"'),
    'ficha: o catálogo tem “copiar de outra empresa” e “acrescentar requisitos”'
  );
  checar(
    telaFicha.includes(`/${procA.id}/empresas">`) || telaFicha.includes(`/${procA.id}/empresas`),
    'ficha: o voltar aponta para a lista de empresas do mesmo processo'
  );
}

{
  // A coluna da direita mostra **o documento do requisito escolhido**. Como a
  // tela só desenha o escolhido, a cobertura inteira sai do próprio renderizador,
  // requisito por requisito — é o caminho que a ação \`validity-ficha-req\` usa.
  const views = await import(pathToFileURL(path.join(JS_DIR, 'views', 'validity.js')).href);
  const catalogo = empresaA.requirementIds || [];
  const painelDe = (reqId) => views.painelDaEmpresa(escopo, empresaA.id, { fichaReq: reqId }).html;
  const todos = catalogo.map(painelDe).join('');
  const acoes = ['validity-attach', 'validity-charge', 'validity-renew', 'validity-edit-doc', 'validity-delete-doc', 'validity-trail'];
  checar(
    acoes.every((x) => todos.includes(`data-action="${x}"`)),
    `ficha: o documento escolhido tem as 6 ações (${acoes.join(', ')})`
  );
  checar(
    escopo.docs.every((d) => todos.includes(d.name.replace(/&/g, '&amp;'))),
    `ficha: os ${escopo.docs.length} documentos aparecem no painel do seu requisito`
  );
  checar(
    escopo.docs.filter((d) => d.faixa === 'vencido').every((d) => todos.includes(`venceu há ${Math.abs(d.diasRestantes)} dia`)),
    'ficha: explica os dias restantes (vencido há N dias)'
  );
  checar(escopo.docs.some((d) => d.pendenteAnexo) && todos.includes('Sem arquivo anexado'), 'ficha: avisa o documento sem anexo');
  checar(
    escopo.docs.every((d) => !d.descarteEm || todos.includes(String(d.descarteEm).split('-').reverse().join('/'))),
    'ficha: mostra o descarte previsto de cada documento (dentro do “Prazos e descarte”)'
  );
  checar(
    !todos.includes('target="_blank"') && !telaFicha.includes('target="_blank"'),
    'ficha: nenhum documento sai para o navegador (sem target="_blank")'
  );
  // O botão "Ver arquivo" continua abrindo a gaveta ampliada.
  const comArquivo = escopo.docs.filter((d) => d.file);
  checar(
    comArquivo.length > 0 && comArquivo.every((d) => todos.includes(`data-action="validity-preview" data-id="${d.id}"`)),
    `ficha: “Ver arquivo” abre a prévia aqui dentro (${comArquivo.length} documento(s) com arquivo)`
  );
  // A prévia vem **à mostra** (sem `<details>` e sem clique): o usuário não quer
  // clicar para ver o óbvio, e "Ver prévia" + "Ver arquivo" era redundante.
  const embutiveis = escopo.docs.filter(
    (d) => d.file && (String(d.file.mime || '').startsWith('image/') || String(d.file.mime || '') === 'application/pdf')
  );
  checar(
    embutiveis.length > 0 &&
      embutiveis.every((d) => {
        const html = painelDe(d.requirementId);
        return (
          html.includes('class="validity-doc__arquivo"') &&
          html.includes('preview-frame') &&
          !html.includes('validity-doc__previa')
        );
      }),
    `ficha: ${embutiveis.length} documento(s) com arquivo mostram a prévia já amostra (PDF/imagem), sem clique`
  );
  checar(
    todos.includes('Ampliar') && !todos.includes('Ver arquivo'),
    'ficha: o botão do arquivo é “Ampliar” (abre a gaveta), não um segundo “ver”'
  );
  // O painel de um requisito não mostra o documento dos outros: é o que a tela
  // promete ("o lado direito não vai mostrar todos").
  const semDoc = escopo.docs.find((d) => d.requirementId);
  if (semDoc) {
    const outros = escopo.docs.filter((d) => d.requirementId && d.requirementId !== semDoc.requirementId);
    checar(
      outros.length === 0 || outros.every((d) => !painelDe(semDoc.requirementId).includes(d.name.replace(/&/g, '&amp;'))),
      `ficha: o painel de um requisito não traz o documento dos outros (${outros.length} fora)`
    );
  }
}
/* --- rodada 4: um só lugar para criar documento --- */
{
  const views = await import(pathToFileURL(path.join(JS_DIR, 'views', 'validity.js')).href);
  const catalogo = empresaA.requirementIds || [];
  const painelDe = (reqId) => views.painelDaEmpresa(escopo, empresaA.id, { fichaReq: reqId }).html;
  const comDoc = catalogo.filter((id) => escopo.docs.some((d) => d.requirementId === id));
  const semDoc = catalogo.filter((id) => !escopo.docs.some((d) => d.requirementId === id));
  const cabecalhoDe = (texto) => (texto.match(/<div class="section-head"[\s\S]*?<\/div>/) || [''])[0];

  // O botão do cabeçalho do requisito era o **segundo** caminho para a mesma
  // ação do estado vazio (mesma `validity-new-doc`, mesmo `data-req`).
  checar(
    comDoc.length > 0 && comDoc.every((id) => !cabecalhoDe(painelDe(id)).includes('validity-new-doc')),
    `ficha: o cabeçalho do requisito não tem botão de criar documento (${comDoc.length} requisito(s) com documento)`
  );
  checar(
    comDoc.length > 0 &&
      comDoc.every((id) =>
        /class="validity-docs__foot"[\s\S]*?data-action="validity-new-doc"[\s\S]*?Cadastrar outro documento/.test(
          painelDe(id)
        )
      ),
    `ficha: requisito com documento tem “Cadastrar outro documento” no pé do cartão (${comDoc.length})`
  );
  checar(
    semDoc.length === 0 ||
      semDoc.every((id) => {
        const texto = painelDe(id);
        return (
          /class="validity-panel__empty"[\s\S]*?data-action="validity-new-doc"[\s\S]*?Cadastrar documento/.test(texto) &&
          !texto.includes('Cadastrar outro documento')
        );
      }),
    `ficha: requisito sem documento mantém “Cadastrar documento” no estado vazio (${semDoc.length})`
  );
  checar(
    catalogo.length > 0 &&
      catalogo.every((id) => (painelDe(id).match(/data-action="validity-new-doc"/g) || []).length === 1),
    `ficha: cada requisito tem **um** ponto de criação de documento, nunca dois (${catalogo.length} requisito(s))`
  );
  const acoesEmpresa = (telaFicha.match(/class="page__actions"[\s\S]*?<\/div>/) || [''])[0];
  checar(
    acoesEmpresa.includes('validity-edit-company') &&
      acoesEmpresa.includes('validity-delete-company') &&
      !acoesEmpresa.includes('validity-new-doc'),
    'ficha: o cabeçalho da empresa mantém “Editar empresa” e “Excluir”, sem botão de documento'
  );
}
checar(
  !(escopo.docs || []).some((d) =>
    (a.companies || [])
      .filter((c) => c.id !== empresaA.id)
      .some((c) => c.name && telaFicha.includes(c.name) && telaFicha.indexOf(c.name) < telaFicha.indexOf('Catálogo'))
  ),
  'ficha: a tela é de uma empresa só (não lista as outras antes do catálogo)'
);

/* --- Requisitos virou endereço antigo: cai no Ajustes --- */
{
  // A revisão 3 tirou a aba: quem tem `.../requisitos` no endereço (ou no
  // histórico) precisa cair numa tela de verdade, sem exceção.
  const rotaLegada = routes.rotaDoHash(`#/terceiros/${procA.id}/requisitos`);
  const telaLegada = await irPara(rotaLegada, (t) => t.includes('Dados do processo'), 'endereço antigo de Requisitos');
  checar(
    rotaLegada.tab === 'ajustes' && telaLegada.includes('validity-process-form'),
    'requisitos (endereço antigo): a rota cai no Ajustes e a tela abre sem exceção'
  );
}

/* --- aba Ajustes (dados do processo) --- */
const telaAjustes = await irPara(
  { name: 'terceiro', id: procA.id, tab: 'ajustes', empresa: null },
  (t) => t.includes('Dados do processo'),
  'aba Ajustes'
);
checar(
  telaAjustes.includes('id="validity-process-form"') && telaAjustes.includes(`value="${procA.name}"`),
  'ajustes: formulário com o nome do processo preenchido'
);
checar(telaAjustes.includes('v-pr-desc') && telaAjustes.includes(procA.description || 'Documentação'), 'ajustes: descrição do processo editável');
checar(
  telaAjustes.includes('data-action="validity-delete-process"') && telaAjustes.includes('Excluir processo'),
  'ajustes: excluir o processo'
);
/* --- rodada 4: o pé do Exportar segue o padrão dos outros cartões --- */
{
  // O botão estava **solto** no cartão: sem o invólucro dos outros pés
  // (`.validity-form`), ele encostava no texto acima e não seguia o padrão da
  // tela — que é botão primário no rodapé, alinhado à direita.
  const blocoExport = (telaAjustes.match(/aria-label="Exportar a lista em CSV"[\s\S]*?<\/section>/) || [''])[0];
  checar(
    /class="validity-form"[\s\S]*?class="validity-form__foot"[\s\S]*?class="btn btn--primary"[^>]*data-action="validity-export-csv"/.test(
      blocoExport
    ),
    'ajustes: Exportar CSV está no mesmo invólucro e no mesmo pé de cartão dos outros, como botão primário'
  );
  checar(
    !/btn--secondary[^>]*validity-export-csv/.test(blocoExport) && !/btn--sm[^>]*validity-export-csv/.test(blocoExport),
    'ajustes: o Exportar CSV não é mais um botão secundário pequeno solto no cartão'
  );
}
// O vocabulário é uma seção do Ajustes (não é mais "fatia seguinte"). O texto
// de apoio fala com quem usa: nada de "409" na tela.
checar(
  (lista.requirements || []).every((r) => telaAjustes.includes(r.label)) &&
    telaAjustes.includes('data-action="validity-new-requirement"') &&
    /atualização \d+ meses? · retenção \d+ meses?/.test(telaAjustes) &&
    !telaAjustes.includes('409'),
  `ajustes: o vocabulário (${(lista.requirements || []).length} requisitos, criar/renomear/excluir e meses) aparece junto dos dados do processo, sem jargão de erro`
);

// A configuração tem a **mesma estruturação** do Ajustes da verificação
// documental: duas colunas de cartões empilhados (`.settings`/`.settings__col`),
// com a configuração pesada à esquerda e o apoio à direita. Não é menu de seções.
{
  const marcas = [...telaAjustes.matchAll(/class="settings__col"/g)].map((m) => m.index);
  const cortes = [marcas[0] ?? 0, marcas[1] ?? telaAjustes.length, telaAjustes.length];
  const coluna1 = marcas.length > 1 ? telaAjustes.slice(cortes[0], cortes[1]) : '';
  const coluna2 = marcas.length > 1 ? telaAjustes.slice(cortes[1], cortes[2]) : '';
  checar(
    telaAjustes.includes('class="settings"') && marcas.length === 2,
    `ajustes: duas colunas de cartões empilhados, como o Ajustes documental (${marcas.length} colunas)`
  );
  checar(
    marcas.length === 2 &&
      coluna1.includes('Dados do processo') &&
      coluna1.includes('Vocabulário do módulo') &&
      coluna2.includes('Faixas de alerta') &&
      coluna2.includes('Exportar') &&
      coluna2.includes('Excluir processo'),
    'ajustes: Dados e Requisitos na coluna larga; Faixas, Exportar e Excluir na estreita'
  );
  checar(
    !telaAjustes.includes('ajustes__') && !telaAjustes.includes('data-action="validity-ajuste"'),
    'ajustes: o menu de seções (desenho que não existe no documental) saiu'
  );
}

/* --- cabeçalho de contexto do processo --- */
ui.route = { name: 'terceiro', id: procA.id, tab: 'painel', empresa: null };
validity.ensureValidityLoaded();
await esperarTela((t) => t.includes('Vencendo agora'));
const cabecalho = validity.validityMasthead(ui.route);
checar(cabecalho?.title === procA.name, `cabeçalho: título é o nome do processo (${cabecalho?.title})`);
checar(
  cabecalho?.metaHtml.includes(`${procA.stats.companies} empresas`) &&
    cabecalho?.metaHtml.includes(`${procA.stats.docs} documentos`),
  `cabeçalho: a linha de números traz empresas e documentos do processo (${procA.stats.companies}/${procA.stats.docs})`
);
semLixo(html(cabecalho?.metaHtml), 'cabeçalho');
checar(validity.validityMasthead({ name: 'terceiros', id: null }) === null, 'cabeçalho: na lista de processos não há contexto de processo (masthead simples)');

/* --- densidade: uma tela, um assunto (medida objetiva, sem navegador) --- */
console.log('\n5. Densidade: uma tela, um assunto');
checar(
  !telaPainel.includes('Catálogo de requisitos') && !telaPainel.includes('class="validity-company"'),
  'painel: não carrega catálogo nem a ficha de empresa'
);
checar(
  !telaEmpresas.includes('Vencendo agora') && !telaEmpresas.includes('Catálogo de requisitos') && !telaEmpresas.includes('class="validity-doc"'),
  'empresas: a lista não carrega o painel, o catálogo nem os documentos'
);
checar(
  !telaAjustes.includes('class="validity-company"') && !telaAjustes.includes('class="validity-doc"'),
  'ajustes: só os dados do processo'
);
{
  // O Painel tem quatro cartões: contadores, lista de empresas/requisitos, o
  // seletor (4 células de natureza) e a lista "Vencendo agora". O nome voltou na
  // rodada 7: o usuário usa o Painel para a leitura de relance e prefere o título
  // antigo — o que enganava era o rótulo da célula, não o título.
  const cardsPainel = (telaPainel.match(/<section class="card/g) || []).length;
  const contadores = (telaPainel.match(/class="validity-count /g) || []).length;
  checar(
    cardsPainel === 4 &&
      (telaPainel.match(/class="metric/g) || []).length === 0 &&
      contadores === 7 &&
      (telaPainel.match(/class="card validity-counts"/g) || []).length === 1,
    `painel: ${cardsPainel} cartões (contadores, matriz, seletor e lista) e as 7 células da régua em UM cartão (${contadores} células, 0 metric-cards)`
  );
  checar(
    (telaEmpresas.match(/class="card/g) || []).length === 0,
    `empresas: a lista não tem cartões empilhados em volta (${(telaEmpresas.match(/class="card/g) || []).length} .card)`
  );
  const cartoesEmpresa = (telaEmpresas.match(/class="validity-company"/g) || []).length;
  checar(
    cartoesEmpresa === (a.companies || []).length && !telaEmpresas.includes('docrow--empresa'),
    `empresas: um cartão por empresa (${cartoesEmpresa}), sem lista de linhas`
  );
}

/* --- folha de estilo: o badge ativo e as classes que a revisão 3 usa --- */
console.log('\n5b. CSS: badge da cápsula e as classes da revisão 3');
{
  const css = fs.readFileSync(path.join(AQUI, '..', 'public', 'styles', 'app.css'), 'utf8');
  const bloco = (seletor) => {
    const i = css.indexOf(seletor);
    return i < 0 ? '' : css.slice(i, css.indexOf('}', i) + 1);
  };
  const badgeAtivo = bloco('.nav__link[aria-current="page"] .nav__badge');
  const badgeInativo = bloco('.nav__badge {');
  checar(
    /display:\s*none/.test(badgeAtivo) && !/margin-left/.test(badgeAtivo),
    'css: na aba ativa o badge some (acabou o “Painel4”)'
  );
  checar(
    /position:\s*absolute/.test(badgeInativo) && /background:\s*#b8533d/.test(badgeInativo),
    'css: o badge inativo (canto do ícone, vermelho) continua como o usuário aprovou'
  );
  const usadas = [
    ['a.validity-count', 'contador clicável'],
    ['.validity-pend__item[aria-pressed="true"]', 'modo escolhido no seletor de pendências'],
    ['.validity-reqline__head', 'lista expansível do Painel'],
    ['.venc-group', 'vencimentos agrupados por empresa'],
    ['.settings__col', 'colunas do Ajustes'],
    ['.validity-doc__arquivo', 'prévia à mostra no cartão da ficha'],
    ['.queue__foot', 'rodapé do seletor de requisitos'],
  ];
  checar(
    usadas.every(([seletor]) => css.includes(seletor)),
    `css: as classes do módulo estão na folha (${usadas.map(([, nome]) => nome).join(', ')})`
  );

  // Defeitos que só aparecem na folha de estilo (o verificador lê o HTML, e o
  // layout mora aqui). Cada um é um achado do teste do usuário em 26/11.
  checar(
    !/max-width:\s*880px/.test(css) &&
      /\.validity-reqline__head \{[\s\S]{0,300}?grid-template-columns: 22px minmax\(0, 1fr\) auto 18px/.test(css),
    'css: a lista do Painel ocupa o cartão (sem teto) e a linha fechada é índice · empresa · selos · seta'
  );
  checar(
    /\.validity-reqline__resumo \{[\s\S]{0,260}?padding: 13px 18px 0 52px/.test(css) &&
      !css.includes('.validity-reqline__meta'),
    'css: a confirmação de quantidade tem regra própria, alinhada às etiquetas (e a classe antiga, da linha fechada, saiu)'
  );
  checar(
    /\.validity-docs__foot \{[\s\S]{0,160}?padding: 0 20px 18px/.test(css),
    'css: o pé do cartão do requisito — ponto único de criação — tem o respiro do cartão'
  );
  checar(
    /\.validity-form > \.validity-hint,[\s\S]{0,80}?\.validity-hint--inline \{[\s\S]{0,80}?padding: 0/.test(css),
    'css: texto de apoio dentro do formulário e no pé não ganha recuo duplicado (a `--inline` deixou de ser classe sem regra)'
  );
  checar(
    /@media \(max-width: 820px\)[\s\S]*?\.validity-reqline__go \{[\s\S]{0,60}?grid-column: 3;[\s\S]{0,40}?grid-row: 1/.test(css),
    'css: no iPad a seta da linha do Painel fica presa na primeira linha (não sozinha na terceira)'
  );

  /* --- rodada 5 --- */
  checar(
    !css.includes('.validity-pend__item--total') && !/validity-pend__item--total/.test(telaPainel),
    'css: nenhuma célula do seletor tem fundo próprio — quem marca a escolha é `[aria-pressed="true"]`'
  );
  /* --- rodada 7 --- */
  checar(
    /\.validity-counts__grid \{[\s\S]{0,120}?grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/.test(css) &&
      !css.includes('.validity-pend__cobranca'),
    'css: a régua tem as 7 colunas que as 7 células preenchem (sem vão vazio) e o chip de cobrança saiu do bloco de baixo'
  );
  checar(
    /@media \(max-width: 1099px\)[\s\S]{0,400}?\.validity-counts__grid > \.validity-count:last-child \{[\s\S]{0,60}?grid-column: span 2/.test(css),
    'css: no tablet a 7ª célula ocupa duas colunas e a fileira fecha sem vão'
  );
  checar(
    /\.validity-pend__item \{[\s\S]{0,520}?transition: background/.test(css),
    'css: a troca de filtro de pendências tem transição de fundo (a seleção não pisca)'
  );
  checar(
    /\.validity-reqline__body \{[\s\S]{0,120}?overflow: hidden/.test(css) &&
      (telaPainel.match(/class="validity-reqline__body"/g) || []).length === (a.companies || []).length,
    `css+html: cada linha do Painel tem o invólucro que permite animar a altura (${(telaPainel.match(/class="validity-reqline__body"/g) || []).length})`
  );
  checar(
    /class="validity-criticos" data-anima-lista/.test(telaPainel) &&
      /id="validity-results" data-anima-lista/.test(telaEmpresas) &&
      // Vencimentos: conferido no desenho do módulo (a tela medida naquela seção
      // estava em escopo de bloco) — a marca sai literal do template.
      fs
        .readFileSync(path.join(JS_DIR, 'views', 'validity.js'), 'utf8')
        .includes('id="validity-venc-results" data-anima-lista'),
    'html: as listas que trocam no lugar estão marcadas com `data-anima-lista` (Painel, Empresas, Vencimentos)'
  );
  {
    const ui = fs.readFileSync(path.join(JS_DIR, 'ui.js'), 'utf8');
    checar(
      /export function animarTroca\(/.test(ui) &&
        /export function animarListasMarcadas\(/.test(ui) &&
        /prefers-reduced-motion: reduce/.test(ui),
      'animação: existe uma receita só (`animarTroca`) e ela respeita “reduzir movimento”'
    );
    const app = fs.readFileSync(path.join(JS_DIR, 'app.js'), 'utf8');
    checar(
      /preserveScroll && !semAnimacao\) animarListasMarcadas/.test(app) && /cascata = false/.test(app),
      'animação: a troca no lugar anima a lista marcada, e a repintura com os dados do servidor vem com `semAnimacao`'
    );
    // O defeito que a rodada 5 encontrou medindo: a constante usada no boot
    // estava declarada depois da chamada de `boot()` e a primeira pintura
    // quebrava com TDZ (`Cannot access … before initialization`).
    checar(
      app.indexOf('const TELAS_COM_CASCATA') < app.indexOf('\nboot();'),
      'animação: a lista de telas com cascata é declarada antes do `boot()` (o boot pinta antes do fim do módulo)'
    );
    const fonte = fs.readFileSync(path.join(JS_DIR, 'validity.js'), 'utf8');
    checar(
      /export function montarLinhasExpansivas\(/.test(fonte) &&
        /animarTroca\(host\)/.test(fonte) &&
        /refreshFn\(\{ semAnimacao: true, cascata: true \}\)/.test(fonte),
      'animação: abrir/fechar a linha e trocar de requisito animam, e a leitura do módulo pede a cascata quando o conteúdo chega'
    );
  }
  checar(
    /\.validity-hint \{[\s\S]{0,160}?display:\s*block/.test(css) &&
      /\.validity-panel__foot \{[\s\S]{0,160}?display:\s*block/.test(css),
    'css: os textos de apoio são bloco, não flex (era o que picava a frase em colunas)'
  );
  checar(
    /\.field--check \.check-option \{[\s\S]{0,220}?display:\s*inline-flex/.test(css) &&
      /\.field--check \.check-option \{[\s\S]{0,220}?align-self:\s*flex-start/.test(css),
    'css: o checkbox do documento não ocupa a linha inteira'
  );
  checar(
    /\.validity-toolbar--venc \{[\s\S]{0,120}?padding:/.test(css) &&
      /\.validity-toolbar--venc select \{/.test(css) &&
      /\.validity-toolbar--venc \.search \{/.test(css),
    'css: a barra de filtros de Vencimentos tem respiro, select estilizado e busca contida'
  );
  checar(
    !css.includes('.ajustes__nav') && !css.includes('.ajustes__item'),
    'css: as classes do menu de seções (desenho descartado) saíram da folha'
  );
}

/* ------------------------------------------------------ 6. gavetas (diálogos) */

console.log('\n6. Diálogos: HTML de cada gaveta é montado');
const abrir = async (acao, dataset = {}) => {
  dialogs.length = 0;
  const retorno = validity.validityActions[acao]({ dataset });
  if (retorno && typeof retorno.then === 'function') await retorno;
  return dialogs[dialogs.length - 1] || null;
};
/** Ações com confirmação: a gaveta nasce na hora, mas a promessa só resolve no clique. */
const abrirSemEsperar = (acao, dataset = {}) => {
  dialogs.length = 0;
  validity.validityActions[acao]({ dataset });
  return dialogs[dialogs.length - 1] || null;
};

{
  const d = await abrir('validity-new-process');
  const corpo = html(d?.innerHTML);
  checar(
    corpo.includes('v-pr-new-name') && corpo.includes('v-pr-new-desc') && corpo.includes('começa vazio'),
    'Novo processo: nome, descrição e o aviso de que o processo começa vazio'
  );
}
{
  const d = await abrir('validity-new-company');
  const corpo = html(d?.innerHTML);
  checar(
    ['v-co-name', 'v-co-cnpj', 'v-co-contact', 'v-co-email', 'v-co-phone', 'v-co-notes', 'data-req-chiphost'].every((id) =>
      corpo.includes(id)
    ),
    'Nova empresa: nome, CNPJ, contato, e-mail, telefone/WhatsApp, observações e a seleção de requisitos'
  );
  const chips = html(d?.querySelector('[data-req-chiphost]')?.innerHTML);
  checar(
    lista.requirements.every((r) => chips.includes(r.label)) && chips.includes('data-req-toggle'),
    `Nova empresa: ${lista.requirements.length} requisitos como chips clicáveis`
  );
}
{
  const d = await abrir('validity-new-doc', { id: empresaA.id });
  const corpo = html(d?.innerHTML);
  checar(
    ['v-doc-name', 'v-doc-req', 'v-doc-resp', 'v-doc-has', 'v-doc-val', 'v-doc-months', 'v-doc-ret'].every((id) =>
      corpo.includes(id)
    ),
    'Novo documento: nome, requisito, responsável, validade, atualização e retenção'
  );
  checar(
    (escopo.company.requirementIds || []).every((id) => {
      const req = lista.requirements.find((r) => r.id === id);
      return !req || corpo.includes(req.label);
    }),
    'Novo documento: o requisito só oferece o catálogo da empresa'
  );
  // Rodada 5: o requisito **é** o documento, então o campo do título não nasce
  // como "Nome do documento" — vira complemento, e é o controlador que troca o
  // rótulo conforme o requisito escolhido (`sincronizarNome`).
  checar(
    corpo.includes('data-nome-rotulo') &&
      corpo.includes('data-nome-dica') &&
      /<select id="v-doc-req">/.test(corpo) &&
      corpo.indexOf('v-doc-req') < corpo.indexOf('v-doc-name'),
    'Novo documento: o requisito vem antes e o título é um campo que se adapta (complemento ou nome)'
  );
  {
    const fonte = fs.readFileSync(path.join(JS_DIR, 'validity.js'), 'utf8');
    checar(
      /function complementoDeDocumento\(/.test(fonte) &&
        /function tituloDoDocumento\(/.test(fonte) &&
        /rotuloDoNome\.innerHTML = 'Complemento/.test(fonte) &&
        /rotuloDoNome\.textContent = 'Nome do documento'/.test(fonte),
      'Novo documento: com requisito o título é "Requisito — complemento"; sem requisito, o campo volta a ser o nome'
    );
  }
}
{
  const comArquivo = escopo.docs.find((d) => d.file) || escopo.docs[0];
  const d = await abrir('validity-attach', { id: comArquivo.id });
  const corpo = html(d?.innerHTML);
  checar(corpo.includes('data-file-dropzone') && corpo.includes('data-file-input'), 'Anexar: dropzone + input de arquivo');
  checar(
    corpo.includes(comArquivo.file ? 'Substituir arquivo' : 'Anexar arquivo'),
    'Anexar: com arquivo existente, o botão vira “Substituir arquivo”'
  );
}
{
  const d = await abrir('validity-renew', { id: docId });
  const corpo = html(d?.innerHTML);
  checar(corpo.includes('v-ren-val') && corpo.includes('data-file-dropzone'), 'Renovar: nova validade + arquivo obrigatório');
  checar(
    corpo.includes('só se conclui com o arquivo') && !corpo.includes('409'),
    'Renovar: explica que a renovação só se conclui com o arquivo anexado (sem citar código de erro)'
  );
}
{
  const d = await abrir('validity-edit-doc', { id: docId });
  checar(html(d?.innerHTML).includes('v-doc-name'), 'Editar documento: formulário preenchido com o documento');
}
{
  const d = await abrir('validity-trail', { id: docId });
  const corpo = html(d?.querySelector('.sheet__body')?.innerHTML);
  checar(corpo.includes('validity-event') || corpo.includes('Sem eventos'), 'Trilha: lê GET docs/:id e desenha os eventos');
  checar(/Renovação|Cadastro|Anexo|Cobrança|Edição/.test(corpo), 'Trilha: traduz o tipo do evento');
  checar(corpo.includes(escopo.docs.find((x) => x.id === docId).name), 'Trilha: identifica o documento no topo');
}
{
  // Rodada 8: a trilha é prova para quem usa. O servidor grava `campo: 'status'`
  // com `de: 'vigente'` / `para: 'em_cobranca'`, e isso saía literal na tela.
  const fonte = fs.readFileSync(path.join(JS_DIR, 'validity.js'), 'utf8');
  checar(
    /CAMPO_LABEL\s*=\s*\{[\s\S]{0,160}?status: 'situação'/.test(fonte) &&
      /VALOR_LABEL\s*=\s*\{[\s\S]{0,120}?em_cobranca: 'Em cobrança'/.test(fonte),
    'Trilha: o campo técnico “status” e o valor “em_cobranca” têm rótulo de gente'
  );
  const cobrado = (escopo.docs || []).find((x) => x.emCobranca);
  if (cobrado) {
    const d = await abrir('validity-trail', { id: cobrado.id });
    const corpo = html(d?.querySelector('.sheet__body')?.innerHTML);
    const semTitles = corpo.replace(/title="[^"]*"/g, '');
    checar(
      corpo.includes('Em cobrança') && corpo.includes('situação') && !/em_cobranca/.test(semTitles),
      `Trilha: na tela do documento cobrado (${cobrado.name}) sai “situação: Vigente → Em cobrança”, sem o valor cru`
    );
  }
}
{
  /* --- rodada 9: telefone/WhatsApp e o canal da cobrança ---
     Fecha o ciclo sem sujar a bancada: guarda o telefone que estiver lá, escreve
     um de teste, confere a ida e volta + o link + o canal, e devolve o que era. */
  const lerEmpresa = async () =>
    (await json(`/api/validity/state?processId=${encodeURIComponent(procA.id)}&companyId=${encodeURIComponent(empresaA.id)}`))
      .dados?.company?.contactPhone || '';
  const gravarTelefone = (valor) =>
    json(`/api/validity/companies/${encodeURIComponent(empresaA.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-SCAD-Actor': 'usr_terceiros' },
      body: JSON.stringify({ contactPhone: valor }),
    });

  const antes = await lerEmpresa();
  checar((await gravarTelefone('(67) 99123-4567')).status === 200, 'empresa: PATCH grava o telefone');
  const lido = await lerEmpresa();
  checar(lido === '(67) 99123-4567', `empresa: o telefone volta do servidor como foi digitado (${lido})`);

  // A gaveta da cobrança (que agora só faz a prévia, sem registrar nada) monta o
  // link do WhatsApp com DDI e o texto pronto.
  const d = await abrir('validity-charge', { id: docId });
  const corpo = html(d?.innerHTML);
  const link = (corpo.match(/data-wa="([^"]+)"/) || [])[1] || '';
  checar(
    link.startsWith('https://wa.me/5567991234567?text=') &&
      decodeURIComponent(link).includes('Solicitação de documentação atualizada'),
    `cobrança: o botão do WhatsApp traz DDI + assunto + mensagem (${link.slice(0, 56)}…)`
  );
  checar(
    corpo.includes('Abrir e-mail') && corpo.includes('Abrir no WhatsApp') && corpo.includes('quando você abrir um dos aplicativos'),
    'cobrança: a gaveta oferece os dois caminhos e avisa que o registro sai na escolha'
  );

  // O canal entra no registro e na trilha.
  const zap = await json(`/api/validity/docs/${docId}/charge`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-SCAD-Actor': 'usr_terceiros',
      'X-SCAD-Charge-Channel': 'whatsapp',
    },
  });
  checar(zap.dados?.email?.channel === 'whatsapp', `cobrança: o servidor registra por WhatsApp (${zap.dados?.email?.channel})`);
  const depois = (await json(`/api/validity/docs/${docId}`)).dados?.document;
  const ultima = (depois?.charges || [])[0] || {};
  checar(
    ultima.channel === 'whatsapp' && String(ultima.to || '').includes('99123'),
    `cobrança: a última guarda canal e destino (${ultima.channel} · ${ultima.to})`
  );
  checar(
    /por WhatsApp/.test((depois?.events || []).find((e) => e.type === 'cobranca')?.note || ''),
    `cobrança: o evento da trilha diz por onde saiu (“${(depois?.events || []).find((e) => e.type === 'cobranca')?.note}”)`
  );
  // Compatibilidade, sem depender do histórico: o campo é aditivo, e o
  // serializador responde 'email' para tudo que não for 'whatsapp' — é o que
  // faz a cobrança gravada ANTES do campo existir continuar legível.
  const fonteServidor = fs.readFileSync(path.join(AQUI, '..', 'server.mjs'), 'utf8');
  checar(
    /channel: charge\.channel === 'whatsapp' \? 'whatsapp' : 'email'/.test(fonteServidor) &&
      /'x-scad-charge-channel'\] === 'whatsapp' \? 'whatsapp' : 'email'/.test(fonteServidor),
    'cobrança: campo aditivo — sem o cabeçalho (e sem o campo gravado) o caminho é e-mail'
  );
  checar(
    (depois?.charges || []).every((c) => c.channel === 'email' || c.channel === 'whatsapp'),
    `cobrança: toda cobrança da trilha sai com canal (${(depois?.charges || []).length} registros)`
  );

  await gravarTelefone(antes);
  checar((await lerEmpresa()) === antes, 'empresa: o telefone da bancada volta ao que estava antes da checagem');
}
{
  const d = await abrir('validity-add-requirements', { id: empresaA.id });
  const corpo = html(d?.innerHTML);
  checar(corpo.includes('v-req-label') && corpo.includes('data-new-req'), 'Catálogo: permite criar requisito novo');
  const chips = html(d?.querySelector('[data-req-chiphost]')?.innerHTML);
  checar(
    (escopo.company.requirementIds || []).every((id) => chips.includes(`data-req-toggle="${id}" aria-pressed="true"`)),
    'Catálogo: os requisitos da empresa abrem marcados'
  );
}
{
  const d = await abrir('validity-copy-catalog', { id: empresaA.id });
  const corpo = html(d?.innerHTML);
  checar(corpo.includes('v-copy-from') && corpo.includes('Empresa de origem'), 'Copiar catálogo: escolhe a empresa de origem');
  checar(
    a.companies.filter((c) => c.id !== empresaA.id).every((c) => corpo.includes(c.name)),
    `Copiar catálogo: lista só as outras empresas DO PROCESSO (${a.companies.length - 1})`
  );
}
{
  const d = await abrir('validity-edit-company', { id: empresaA.id });
  checar(html(d?.innerHTML).includes(empresaA.cnpj), 'Editar empresa: formulário vem preenchido');
}
{
  const d = await abrir('validity-new-requirement');
  const corpo = html(d?.innerHTML);
  checar(
    corpo.includes('v-req-label') && corpo.includes('v-req-months') && corpo.includes('v-req-ret') && corpo.includes('todos os processos'),
    'Novo requisito: nome, meses, retenção e o aviso de que o vocabulário vale para todos os processos'
  );
}
{
  const alvo = lista.requirements[0];
  const d = await abrir('validity-edit-requirement', { id: alvo.id });
  const corpo = html(d?.innerHTML);
  checar(corpo.includes(alvo.label) && corpo.includes('Editar requisito'), `Editar requisito: formulário preenchido (${alvo.label})`);
}
{
  const alvo = lista.requirements[0];
  const d = abrirSemEsperar('validity-delete-requirement', { id: alvo.id });
  const corpo = html(d?.innerHTML);
  checar(
    corpo.includes(alvo.label) && corpo.includes('SCAD recusa a exclusão') && !corpo.includes('409'),
    'Excluir requisito: confirmação explica a recusa em uso — em linguagem de quem usa, sem código de erro'
  );
}
{
  const d = abrirSemEsperar('validity-delete-process', { id: procA.id });
  const corpo = html(d?.innerHTML);
  checar(
    corpo.includes('Excluir processo') && corpo.includes('empresa'),
    'Excluir processo: confirmação diz o que sai junto (empresas, documentos e arquivos)'
  );
}
{
  const d = abrirSemEsperar('validity-delete-company', { id: empresaA.id });
  checar(html(d?.innerHTML).includes(empresaA.name), 'Excluir empresa: confirmação nomeia a empresa');
}
{
  const alvoDoc = escopo.docs[0];
  const d = abrirSemEsperar('validity-delete-doc', { id: alvoDoc.id });
  checar(html(d?.innerHTML).includes(alvoDoc.name), 'Excluir documento: confirmação nomeia o documento');
}

/* ------------------------------------------------------------------- resumo */

console.log(`\n${total - falhas - pendentes}/${total} verificações passaram.`);
if (pendentes) {
  console.log(
    `${pendentes} pendência(s) [fatia seguinte] — o vocabulário de requisitos dentro do Ajustes e a lista filtrada de Vencimentos.`
  );
}
if (falhas) console.log(`${falhas} falha(s) — veja as linhas FALHA acima.`);
