/** Cliente da API do SCAD v2 (escopo de processo + autor). */

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let actorId = null;
let processId = null;

export function configure({ actor, process }) {
  if (actor !== undefined) actorId = actor || null;
  if (process !== undefined) processId = process || null;
}

async function request(method, url, body, extraHeaders) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (actorId) headers['X-SCAD-Actor'] = actorId;
  if (processId) headers['X-SCAD-Process'] = processId;
  if (extraHeaders) Object.assign(headers, extraHeaders);

  let response;
  try {
    response = await fetch(url, {
      method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Não foi possível falar com o servidor. Ele ainda está rodando?', 0);
  }

  const raw = await response.text();
  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new ApiError(data?.error || `Falha na operação (${response.status}).`, response.status);
  }
  return data;
}

export const api = {
  health: () => request('GET', '/api/health'),
  state: (pid = processId) => request('GET', `/api/state${pid ? `?processId=${encodeURIComponent(pid)}` : ''}`),

  createCollection: (payload) => request('POST', '/api/collections', payload),
  updateCollection: (id, payload) => request('PATCH', `/api/collections/${encodeURIComponent(id)}`, payload),
  deleteCollection: (id) => request('DELETE', `/api/collections/${encodeURIComponent(id)}`),

  createProcess: (payload) => request('POST', '/api/processes', payload),
  updateProcess: (id, payload) => request('PATCH', `/api/processes/${encodeURIComponent(id)}`, payload),
  deleteProcess: (id) => request('DELETE', `/api/processes/${encodeURIComponent(id)}`),

  addCriterion: (pid, payload) => request('POST', '/api/criteria', { processId: pid, ...payload }),
  updateCriterion: (id, payload) => request('PATCH', `/api/criteria/${encodeURIComponent(id)}`, payload),
  deleteCriterion: (id) => request('DELETE', `/api/criteria/${encodeURIComponent(id)}`),
  reorderCriteria: (ids) => request('POST', '/api/criteria/reorder', { ids }),
  copyCriteria: (payload) => request('POST', '/api/criteria/copy', payload),

  addDocument: (pid, payload) => request('POST', '/api/documents', { processId: pid, ...payload }),
  addItem: (pid, payload) => request('POST', '/api/items', { processId: pid, ...payload }),
  updateDocument: (id, payload) => request('PATCH', `/api/documents/${encodeURIComponent(id)}`, payload),
  deleteDocument: (id) => request('DELETE', `/api/documents/${encodeURIComponent(id)}`),
  addCorrection: (id, payload) => request('POST', `/api/documents/${encodeURIComponent(id)}/correction`, payload),
  setChangeNote: (id, changeNote) =>
    request('PATCH', `/api/documents/${encodeURIComponent(id)}/correction`, { changeNote }),
  removeCorrection: (id) => request('DELETE', `/api/documents/${encodeURIComponent(id)}/correction`),

  updateCheck: (id, patch) => request('PATCH', `/api/checks/${encodeURIComponent(id)}`, patch),
  setMeta: (pid, payload) => request('POST', '/api/meta', { processId: pid, ...payload }),

  approveReview: (docId, message = '') => request('POST', '/api/review/approve', { docId, message }),
  flagReview: (docId, checkId, message, checkVersion) =>
    request('POST', '/api/review/flag', { docId, checkId, message, checkVersion }),
  reopenReview: (docId, reason) => request('POST', '/api/review/reopen', { docId, reason }),
  presence: (docId) => request('POST', '/api/presence', { docId }),

  reset: () => request('POST', '/api/reset', { confirm: true }),
  importState: (state) => request('POST', '/api/import', { state }),
  exportUrl: '/api/export',
  fileUrl: (stored, download = false) => `/files/${encodeURIComponent(stored)}${download ? '?download=1' : ''}`,

  /* ------------------- módulo gestão de terceiros (controle de validade) --
   * Rotas próprias, sob /api/validity. Nada do fluxo documental muda de
   * significado. O ator continua vindo do X-SCAD-Actor de `configure`.
   *
   * `validityState` tem três leituras, todas na mesma rota:
   *   sem nada            → só a lista de processos (com `stats`) + vocabulário;
   *   com `processId`     → o processo, as empresas dele e os documentos;
   *   com `companyId`     → o mesmo, focado na ficha de uma empresa.
   * A revisão 1 lia o módulo inteiro de uma vez (endpoint global); a revisão 2
   * lê por processo, porque cada empresa pertence a um processo. */
  validityState: ({ processId = null, companyId = null } = {}) => {
    const query = [];
    if (processId) query.push(`processId=${encodeURIComponent(processId)}`);
    if (companyId) query.push(`companyId=${encodeURIComponent(companyId)}`);
    return request('GET', `/api/validity/state${query.length ? `?${query.join('&')}` : ''}`);
  },
  validityDoc: (id) => request('GET', `/api/validity/docs/${encodeURIComponent(id)}`),

  validityAddProcess: (payload) => request('POST', '/api/validity/processes', payload),
  validityUpdateProcess: (id, payload) =>
    request('PATCH', `/api/validity/processes/${encodeURIComponent(id)}`, payload),
  validityDeleteProcess: (id) => request('DELETE', `/api/validity/processes/${encodeURIComponent(id)}`),

  validityAddRequirement: (payload) => request('POST', '/api/validity/requirements', payload),
  validityUpdateRequirement: (id, payload) =>
    request('PATCH', `/api/validity/requirements/${encodeURIComponent(id)}`, payload),
  validityDeleteRequirement: (id) => request('DELETE', `/api/validity/requirements/${encodeURIComponent(id)}`),

  validityAddCompany: (payload) => request('POST', '/api/validity/companies', payload),
  validityUpdateCompany: (id, payload) => request('PATCH', `/api/validity/companies/${encodeURIComponent(id)}`, payload),
  validityDeleteCompany: (id) => request('DELETE', `/api/validity/companies/${encodeURIComponent(id)}`),
  validityCopyRequirements: (id, fromCompanyId) =>
    request('POST', `/api/validity/companies/${encodeURIComponent(id)}/copy-requirements`, { fromCompanyId }),

  validityAddDoc: (payload) => request('POST', '/api/validity/docs', payload),
  validityUpdateDoc: (id, payload) => request('PATCH', `/api/validity/docs/${encodeURIComponent(id)}`, payload),
  validityAttachFile: (id, payload) => request('POST', `/api/validity/docs/${encodeURIComponent(id)}/file`, payload),
  // A prévia monta o texto sem registrar nada; o POST registra e diz por onde
  // saiu (`channel`: 'email' | 'whatsapp' — rodada 9).
  validityChargePreview: (id) =>
    request('GET', `/api/validity/docs/${encodeURIComponent(id)}/charge-preview`),
  validityCharge: (id, extras = {}) =>
    request('POST', `/api/validity/docs/${encodeURIComponent(id)}/charge`, undefined, {
      ...(extras.to ? { 'X-SCAD-Charge-To': extras.to } : {}),
      ...(extras.channel ? { 'X-SCAD-Charge-Channel': extras.channel } : {}),
    }),
  validityRenew: (id, payload) => request('POST', `/api/validity/docs/${encodeURIComponent(id)}/renew`, payload),
  validityDeleteDoc: (id) => request('DELETE', `/api/validity/docs/${encodeURIComponent(id)}`),
};
