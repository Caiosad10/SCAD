/**
 * Rotas, ambientes e cápsula — as regras que as revisões 2 e 3 do módulo
 * **Gestão de Terceiros** mudaram.
 *
 * Por que num módulo separado: são regras puras (hash → rota, ambiente → destino
 * permitido, processo → itens da cápsula) e são exatamente o que o usuário
 * reprovou na revisão 1 — "Gestão de Terceiros" dentro do fluxo documental. Aqui
 * elas ficam testáveis sem navegador (`scripts/validity-check.mjs` importa este
 * módulo direto), em vez de escondidas no meio dos eventos do `app.js`.
 *
 * Ambientes:
 *   `sgq`       — fluxo documental: Coleções, processos, análise, apontamentos;
 *   `terceiros` — Gestão de Terceiros: processos de validade, empresas, docs.
 * O ambiente vem do PERFIL (`profile.area`), não de um seletor na tela.
 */

export const AREA_SGQ = 'sgq';
export const AREA_TERCEIROS = 'terceiros';

/** Home de cada ambiente — para onde o app leva ao escolher um perfil. */
export const HOME_DO_AMBIENTE = {
  [AREA_SGQ]: '#/',
  [AREA_TERCEIROS]: '#/terceiros',
};

/** Normaliza o que vem do perfil: perfil antigo, sem `area`, é do fluxo documental. */
export const areaDoPerfil = (profile) => (profile?.area === AREA_TERCEIROS ? AREA_TERCEIROS : AREA_SGQ);

/** Nome e explicação de cada ambiente — o mesmo texto na tela de perfil e no chip. */
export const AREA_INFO = {
  [AREA_SGQ]: { label: 'Fluxo documental', hint: 'Coleções, processos, análise e apontamentos.' },
  [AREA_TERCEIROS]: { label: 'Gestão de Terceiros', hint: 'Processos de validade, empresas e documentos.' },
};

export const areaInfo = (area) => AREA_INFO[area] || AREA_INFO[AREA_SGQ];

/** As quatro abas de um processo de validade, na ordem em que o setor lê.
 *
 * Revisão 3: **Requisitos** saiu da cápsula (virou seção do Ajustes, como os
 * critérios moram no Ajustes documental) e entrou **Vencimentos**, que é onde se
 * trabalha em cima do que vence. A ordem é a do dia de trabalho: o painel
 * primeiro, depois quem são as empresas, depois o que aperta, depois o ajuste. */
export const ABAS_VALIDADE = [
  { id: 'v-painel', tab: 'painel', label: 'Painel', icon: 'panel' },
  { id: 'v-empresas', tab: 'empresas', label: 'Empresas', icon: 'docs' },
  { id: 'v-vencimentos', tab: 'vencimentos', label: 'Vencimentos', icon: 'clock' },
  { id: 'v-ajustes', tab: 'ajustes', label: 'Ajustes', icon: 'settings' },
];

/**
 * As **seis faixas** de vencimento, do mais grave ao mais brando. É a mesma ordem
 * do servidor (campo `faixa` do documento) e é o vocabulário aceito no endereço
 * da aba Vencimentos: `.../vencimentos/<faixa>`.
 *
 * "Em cobrança" saiu daqui na rodada 6: é **atributo** do documento, filtrado
 * pelo parâmetro `?cobranca=1` (que se combina com a faixa), e não uma faixa que
 * competia com "Vencido" na contagem.
 */
export const FAIXAS_VALIDADE = [
  'vencido',
  'emergencia',
  'urgencia',
  'atencao',
  'regular',
  'sem_vencimento',
];

/** Endereço antigo que tratava cobrança como faixa: vira o filtro de cobrança. */
const FAIXA_LEGADA_COBRANCA = 'em_cobranca';

/** Aba antiga que deixou de existir: quem tem o endereço velho cai no Ajustes. */
const ABA_LEGADA_REQUISITOS = 'requisitos';

const TABS = ABAS_VALIDADE.map((aba) => aba.tab);

const ROTA_VAZIA = () => ({
  name: 'dashboard',
  id: null,
  tab: null,
  empresa: null,
  faixa: null,
  requisito: null,
  busca: null,
  cobranca: null,
});

/** Filtros da aba Vencimentos quando a rota não é de lá. */
const SEM_FILTROS = () => ({ empresa: null, requisito: null, busca: null, cobranca: null });

/**
 * Query (depois do `?`, dentro do hash) → filtros de Vencimentos.
 *
 * A **faixa** continua no terceiro segmento (`.../vencimentos/<faixa>`, o
 * formato que o Painel já usa nos contadores); empresa, requisito e busca vão
 * na query porque são opcionais e independentes — em segmento fixo seria
 * preciso inventar um marcador de "vazio" a cada combinação.
 *
 * Valor vazio ou só espaços é "sem filtro", e o tamanho é limitado para um
 * endereço absurdo não virar payload.
 */
function filtrosDaQuery(query) {
  let params;
  try {
    params = new URLSearchParams(String(query || ''));
  } catch {
    params = new URLSearchParams('');
  }
  const limpo = (valor, max) => {
    const texto = String(valor || '').trim().slice(0, max);
    return texto || null;
  };
  return {
    empresa: limpo(params.get('empresa'), 80),
    requisito: limpo(params.get('req'), 80),
    busca: limpo(params.get('q'), 120),
    cobranca: params.get('cobranca') === '1' ? true : null,
  };
}

/**
 * Rota de `#/terceiros/...`: a lista, o processo (com a aba, a ficha da empresa
 * e a faixa de Vencimentos escolhida no endereço).
 *
 * A faixa vive na URL de propósito: clicar num contador do Painel leva para
 * `.../vencimentos/<faixa>` já filtrado, e o endereço pode ser copiado para
 * outra pessoa ver o mesmo recorte. Faixa desconhecida é ignorada (não inventa
 * tela) — sem faixa, a lista mostra o processo inteiro. Os outros filtros de
 * Vencimentos (empresa, requisito e busca) viajam na query do hash.
 */
export function rotaTerceiros(parts = [], query = '') {
  const processId = parts[1] || null;
  if (!processId) return { name: 'terceiros', id: null, tab: null, ...SEM_FILTROS(), faixa: null };
  const bruto = parts[2] === ABA_LEGADA_REQUISITOS ? 'ajustes' : parts[2];
  const tab = TABS.includes(bruto) ? bruto : 'painel';
  const filtros = tab === 'vencimentos' ? filtrosDaQuery(query) : SEM_FILTROS();
  const empresa = tab === 'empresas' ? parts[3] || null : filtros.empresa;
  // Endereço antigo `.../vencimentos/em_cobranca` continua abrindo o recorte
  // certo: vira o filtro de cobrança em vez de virar faixa inexistente.
  const legadoCobranca = tab === 'vencimentos' && parts[3] === FAIXA_LEGADA_COBRANCA;
  const faixa = tab === 'vencimentos' && FAIXAS_VALIDADE.includes(parts[3]) ? parts[3] : null;
  return {
    name: 'terceiro',
    id: processId,
    tab,
    empresa,
    faixa,
    requisito: filtros.requisito,
    busca: filtros.busca,
    cobranca: filtros.cobranca || (legadoCobranca ? true : null),
  };
}

/** Hash → rota. Cobre as telas todas, como o `parseRoute` do app. */
export function rotaDoHash(hash) {
  const raw = String(hash || '#/').replace(/^#/, '');
  const semCerquilha = raw.startsWith('/') ? raw.slice(1) : raw;
  // A query do hash é lida à parte: os segmentos continuam sendo só caminho.
  const corte = semCerquilha.indexOf('?');
  const caminho = corte < 0 ? semCerquilha : semCerquilha.slice(0, corte);
  const query = corte < 0 ? '' : semCerquilha.slice(corte + 1);
  let parts = [];
  try {
    parts = caminho.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  } catch {
    parts = caminho.split('/').filter(Boolean);
  }

  if (parts[0] === 'colecoes') return parts[1] ? { name: 'collection', id: parts[1] } : { name: 'collections' };
  if (parts[0] === 'documentos') return parts[1] ? { name: 'document', id: parts[1] } : { name: 'documents' };
  if (parts[0] === 'analisar') return { name: 'workbench', id: parts[1] || null };
  if (parts[0] === 'apontamentos') return { name: 'findings' };
  if (parts[0] === 'ajustes') return { name: 'settings' };
  if (parts[0] === 'perfil') return { name: 'perfil', id: null, tab: null, ...SEM_FILTROS(), faixa: null };
  if (parts[0] === 'terceiros') return rotaTerceiros(parts, query);
  return ROTA_VAZIA();
}

/**
 * Query da aba Vencimentos, na ordem fixa em que o endereço canônico escreve —
 * ordem fixa é o que faz dois recortes iguais darem o mesmo endereço.
 */
function queryDoVencimento(route = {}) {
  const partes = [];
  if (route.empresa) partes.push(`empresa=${encodeURIComponent(route.empresa)}`);
  if (route.requisito) partes.push(`req=${encodeURIComponent(route.requisito)}`);
  if (route.busca) partes.push(`q=${encodeURIComponent(route.busca)}`);
  if (route.cobranca) partes.push('cobranca=1');
  return partes.length ? `?${partes.join('&')}` : '';
}

/**
 * Endereço canônico da rota — usado para corrigir o hash sem sujar o histórico:
 * `#/terceiros/<pid>` vira `.../painel`, aba desconhecida cai no painel, a ficha
 * é sempre `<pid>/empresas/<cid>` e a faixa de Vencimentos é preservada só
 * quando existe (`.../vencimentos/<faixa>`), seguida dos filtros da query.
 * `null` quando a rota não é da área.
 */
export function hashCanonico(route) {
  if (route?.name === 'terceiros') return '#/terceiros';
  if (route?.name !== 'terceiro' || !route.id) return null;
  let hash = `#/terceiros/${encodeURIComponent(route.id)}/${route.tab || 'painel'}`;
  if (route.tab === 'empresas' && route.empresa) hash += `/${encodeURIComponent(route.empresa)}`;
  if (route.tab === 'vencimentos') {
    if (FAIXAS_VALIDADE.includes(route.faixa)) hash += `/${route.faixa}`;
    hash += queryDoVencimento(route);
  }
  return hash;
}

/** Filtros de Vencimentos que a rota carrega, já normalizados. */
export function filtrosDoVencimento(route = {}) {
  return {
    faixa: FAIXAS_VALIDADE.includes(route?.faixa) ? route.faixa : null,
    empresa: route?.empresa || null,
    requisito: route?.requisito || null,
    busca: route?.busca || null,
    cobranca: route?.cobranca ? true : null,
  };
}

/**
 * Endereço da aba Vencimentos com os filtros aplicados — o mesmo que o canônico
 * escreve. É o que os botões de faixa e os seletores de empresa/requisito usam,
 * para o recorte ficar no endereço (e copiável) em vez de só na memória.
 */
export function hashVencimentos(processId, filtros = {}) {
  if (!processId) return '#/terceiros';
  return hashCanonico({
    name: 'terceiro',
    id: processId,
    tab: 'vencimentos',
    faixa: FAIXAS_VALIDADE.includes(filtros.faixa) ? filtros.faixa : null,
    empresa: filtros.empresa || null,
    requisito: filtros.requisito || null,
    busca: filtros.busca || null,
    cobranca: filtros.cobranca ? true : null,
  });
}

/**
 * Para onde o ambiente EMPURRA uma rota que não lhe pertence. `null` = a tela é
 * daquele ambiente e fica.
 *
 *   terceiros + qualquer tela documental → `#/terceiros` (nunca Coleções);
 *   sgq       + qualquer tela do módulo  → `#/` (nunca a Gestão de Terceiros);
 *   `#/perfil` é de todos: é a porta de entrada, antes de existir ambiente.
 */
export function destinoDoAmbiente(area, route) {
  const nome = route?.name;
  if (!nome) return null;
  if (area === AREA_TERCEIROS) {
    if (nome === 'terceiros' || nome === 'terceiro' || nome === 'perfil') return null;
    return '#/terceiros';
  }
  if (nome === 'terceiro' || nome === 'terceiros') return '#/';
  return null;
}

/**
 * Itens da cápsula DENTRO de um processo de validade. Fora de um processo não há
 * cápsula: é a mesma régua de Coleções (a cápsula é do processo, não da área).
 */
export function abasTerceiros(processId) {
  if (!processId) return [];
  return ABAS_VALIDADE.map((aba) => ({
    id: aba.id,
    tab: aba.tab,
    label: aba.label,
    icon: aba.icon,
    href: `#/terceiros/${encodeURIComponent(processId)}/${aba.tab}`,
  }));
}

/** Rótulo da tela no título do documento. */
export function rotuloDaAba(tab) {
  const aba = ABAS_VALIDADE.find((item) => item.tab === (tab || 'painel'));
  return aba ? aba.label : 'Painel';
}
