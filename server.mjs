#!/usr/bin/env node
/**
 * SCAD v2 — Coleções → Processos, perfis, autoria e situação do documento.
 * Servidor local sem dependências; dados em data/db.json e data/files.
 * A produção só deve receber este arquivo após migração testada e backup.
 */
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { exec, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.SCAD_DATA ? path.resolve(process.env.SCAD_DATA) : path.join(ROOT, 'data');
const FILES_DIR = path.join(DATA_DIR, 'files');
/* Cópias de .docx com os desenhos do Visio já em PNG (ver scripts/emf2png.ps1). */
const DERIVED_DIR = path.join(DATA_DIR, 'derived');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT || process.argv[2] || 4177);
const HOST = process.env.HOST || '0.0.0.0';
const VERSION = '2.4.0';
const MAX_BODY = 48 * 1024 * 1024;
/* Estados base de check; processos "requirements" adicionam até 2 customizados. */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
};

const FILE_MIME = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
};

const requestContext = new AsyncLocalStorage();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ---------------------------------------------------------------- estado */

const now = () => new Date().toISOString();
const uid = (prefix) => `${prefix}_${crypto.randomBytes(5).toString('hex')}`;

const SERGIO_ID = 'usr_sergio';
const DIOGENES_ID = 'usr_diogenes';
const TERCEIROS_ID = 'usr_terceiros';

/**
 * O perfil decide em que ambiente a pessoa entra (`area`). Sergio e Diogenes
 * continuam no fluxo documental; a Gestão de Terceiros tem o perfil dele, e é
 * isso — não um seletor na tela — que abre a área do módulo.
 */
function defaultProfiles() {
  return [
    { id: SERGIO_ID, name: 'Sergio', role: 'analyst', area: 'sgq', createdAt: now() },
    { id: DIOGENES_ID, name: 'Diogenes', role: 'reviewer', area: 'sgq', createdAt: now() },
    { id: TERCEIROS_ID, name: 'Gestão de Terceiros', role: 'analyst', area: 'terceiros', createdAt: now() },
  ];
}

/** Qualquer perfil antigo, sem o campo, é do fluxo documental. */
const profileArea = (profile) => (profile?.area === 'terceiros' ? 'terceiros' : 'sgq');

function emptyState() {
  return {
    schemaVersion: 2,
    rev: 1,
    createdAt: now(),
    updatedAt: now(),
    profiles: defaultProfiles(),
    collections: [],
    processes: [],
    criteria: [],
    documents: [],
    checks: [],
    meta: { lastDocByProcess: {}, lastCheckId: null },
    activity: [],
    /* Módulo Gestão de Terceiros (controle de validade). Aditivo: o fluxo
       documental nunca lê esta chave, e ela pode ficar vazia sem efeito. */
    validity: emptyValidity(),
  };
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeCustomStatuses(value) {
  const raw = array(value).slice(0, 2);
  const out = [];
  const seenLabels = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const label = String(item.label ?? '').trim().slice(0, 40);
    if (label.length < 2) continue;
    if (seenLabels.has(label.toLowerCase())) continue;
    seenLabels.add(label.toLowerCase());
    const id =
      typeof item.id === 'string' && /^cs_[a-z0-9]{4,}$/.test(item.id)
        ? item.id
        : `cs_${crypto.randomBytes(5).toString('hex')}`;
    out.push({ id, label });
  }
  return out;
}

function processStatuses(process) {
  const base = ['pending', 'ok', 'nc', 'obs'];
  if (process?.flow !== 'requirements') return base;
  return [...base, ...normalizeCustomStatuses(process.customStatuses).map((item) => item.id)];
}

/* ------------------------------------------------- correção e versões */

/** Correção pendente e versões arquivadas compartilham o mesmo formato de arquivo. */
function normalizeStoredFile(source) {
  if (!source || typeof source !== 'object') return null;
  if (typeof source.stored !== 'string' || !source.stored) return null;
  const file = {
    stored: source.stored,
    name: String(source.name || 'arquivo').slice(0, 220),
    mime: typeof source.mime === 'string' ? source.mime : '',
    size: Number(source.size) || 0,
    addedAt: source.addedAt || null,
    by: source.by || null,
    byName: source.byName || null,
  };
  if (source.replacedAt) file.replacedAt = source.replacedAt;
  if (source.replacedBy) file.replacedBy = source.replacedBy;
  if (source.replacedByName) file.replacedByName = source.replacedByName;
  return file;
}

/**
 * "O que mudou" escrito por quem corrigiu. Serve para o revisor quando o diff
 * não roda (PDF digitalizado, imagem): o painel deixa de vir vazio.
 */
function changeNoteOf(source) {
  const note = typeof source?.changeNote === 'string' ? source.changeNote.trim() : '';
  return note.slice(0, 1200);
}

function normalizeCorrection(source) {
  const file = normalizeStoredFile(source);
  if (!file) return null;
  const note = changeNoteOf(source);
  if (note) file.changeNote = note;
  return file;
}

function normalizeVersions(list) {
  return array(list)
    .map((item) => {
      const file = normalizeStoredFile(item);
      if (!file) return null;
      const note = changeNoteOf(item);
      if (note) file.changeNote = note;
      return file;
    })
    .filter(Boolean);
}

/** Reabertura da revisão: fica no documento até a próxima aprovação. */
function normalizeReopen(source) {
  if (!source || typeof source !== 'object') return null;
  const reason = typeof source.reason === 'string' ? source.reason.trim().slice(0, 1000) : '';
  if (!source.at || !reason) return null;
  return {
    at: source.at,
    by: source.by || null,
    byName: source.byName || null,
    reason,
  };
}

/** v1 é o arquivo atual; cada versão arquivada empurra a correção seguinte em +1. */
function correctionVersion(doc) {
  return 2 + array(doc?.versions).length;
}

function normalizeState(input) {
  const base = emptyState();
  const s = input && typeof input === 'object' ? input : {};
  /* Perfis gravados ganham `area` e os perfis padrão que faltarem são
     acrescentados: é assim que o perfil da Gestão de Terceiros passa a
     existir sem apagar nem reescrever os que já estão em uso. */
  const profiles = (array(s.profiles).length ? array(s.profiles) : base.profiles).map((profile) => ({
    ...profile,
    area: profileArea(profile),
  }));
  for (const padrao of base.profiles) {
    if (!profiles.some((profile) => profile.id === padrao.id)) profiles.push(padrao);
  }
  const processes = array(s.processes).map((process) => ({
    ...process,
    flow: process.flow === 'requirements' ? 'requirements' : 'documents',
    customStatuses: normalizeCustomStatuses(process.customStatuses),
  }));
  const documents = array(s.documents).map((doc) => ({
    ...doc,
    active: doc.active !== false,
    inactiveReason: typeof doc.inactiveReason === 'string' ? doc.inactiveReason : '',
    itemKind: doc.itemKind === 'item' ? 'item' : 'document',
    itemId: doc.itemId && typeof doc.itemId === 'string' ? doc.itemId : null,
    correction: normalizeCorrection(doc.correction),
    versions: normalizeVersions(doc.versions),
    reopen: normalizeReopen(doc.reopen),
  }));
  const meta = s.meta && typeof s.meta === 'object' ? s.meta : {};
  return {
    ...base,
    ...s,
    schemaVersion: 2,
    profiles,
    collections: array(s.collections),
    processes,
    criteria: array(s.criteria),
    documents,
    checks: array(s.checks).map((check) => ({
      ...check,
      review: normalizeReview(check.review),
      attachments: array(check.attachments).map((id) => String(id)).filter(Boolean),
    })),
    meta: {
      lastDocByProcess: meta.lastDocByProcess && typeof meta.lastDocByProcess === 'object' ? meta.lastDocByProcess : {},
      lastCheckId: meta.lastCheckId || null,
    },
    activity: array(s.activity).slice(0, 300),
    validity: normalizeValidity(s.validity),
  };
}

function slug(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toUpperCase();
}

function makeProcessCode(collectionName, processName, processes) {
  const collectionPart = slug(String(collectionName || '').split(':')[0]) || 'COL';
  const processPart = slug(processName) || 'PROC';
  const base = `${collectionPart}-${processPart}`.slice(0, 28);
  let code = base;
  let index = 2;
  while (processes.some((process) => process.code === code)) {
    code = `${base}-${index}`;
    index += 1;
  }
  return code;
}

/** Converte o estado v1 (processo único) para v2 preservando ids, checks e notas. */
function migrateV1(raw) {
  const state = emptyState();
  state.rev = Number(raw.rev) || 1;
  state.createdAt = raw.createdAt || now();
  state.updatedAt = raw.updatedAt || now();
  state.activity = array(raw.activity).map((item) => ({ ...item, processId: item.processId || null }));
  state.profiles = defaultProfiles();

  const oldProcess = raw.process;
  if (!oldProcess) return state;

  const nameParts = String(oldProcess.name || '').split(' - ');
  const collectionName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' - ').trim() : 'Coleção principal';
  const processName = nameParts.length > 1 ? nameParts[nameParts.length - 1].trim() : String(oldProcess.name || 'Processo');

  const collection = {
    id: uid('col'),
    name: collectionName,
    description: '',
    createdAt: oldProcess.createdAt || state.createdAt,
    updatedAt: oldProcess.updatedAt || state.updatedAt,
  };
  const process = {
    id: oldProcess.id || uid('prc'),
    collectionId: collection.id,
    name: processName,
    code: makeProcessCode(collectionName, processName, []),
    legacyCode: oldProcess.code || null,
    description: oldProcess.description || '',
    createdAt: oldProcess.createdAt || state.createdAt,
    updatedAt: oldProcess.updatedAt || state.updatedAt,
  };

  state.collections = [collection];
  state.processes = [process];
  state.criteria = array(raw.criteria).map((criterion) => ({ ...criterion, processId: process.id }));
  state.documents = array(raw.documents).map((doc) => ({
    ...doc,
    processId: process.id,
    active: true,
    inactiveReason: '',
  }));
  state.checks = array(raw.checks).map((check) => ({ ...check, authorId: SERGIO_ID }));
  state.meta = {
    lastDocByProcess: raw.meta?.lastDocId ? { [process.id]: raw.meta.lastDocId } : {},
    lastCheckId: raw.meta?.lastCheckId || null,
  };
  state.activity = state.activity.map((item) => ({
    ...item,
    processId: process.id,
    collectionId: collection.id,
    actorId: item.actorId || null,
    actorName: item.actorName || null,
  }));
  state.activity.unshift({
    id: uid('act'),
    at: now(),
    text: 'Migração para schema v2: coleções, processos, perfis e situação do documento',
    actorId: null,
    actorName: null,
    processId: process.id,
    collectionId: collection.id,
  });
  state.rev += 1;
  state.updatedAt = now();
  return state;
}

let state = emptyState();

let saveChain = Promise.resolve();
function persist() {
  const snapshot = JSON.stringify(state, null, 2);
  saveChain = saveChain
    .catch(() => {})
    .then(async () => {
      const tmp = `${DB_PATH}.tmp`;
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, DB_PATH);
    })
    .catch((err) => console.error('[scad] falha ao gravar estado:', err));
  return saveChain;
}

let mutex = Promise.resolve();
function mutate(fn) {
  const run = mutex.catch(() => {}).then(async () => {
    const result = fn();
    state.rev += 1;
    state.updatedAt = now();
    await persist();
    if (result && typeof result === 'object' && 'rev' in result) result.rev = state.rev;
    return result;
  });
  mutex = run;
  return run;
}

/* --------------------------------------------------------------- helpers */

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Conteúdo grande demais: limite de ~34 MB por arquivo.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buffer = await readBody(req);
  if (!buffer.length) return {};
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON inválido no corpo da requisição.');
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function text(value, max, field) {
  if (typeof value !== 'string') throw new HttpError(400, `Campo "${field}" é obrigatório.`);
  const v = value.trim();
  if (!v) throw new HttpError(400, `Campo "${field}" não pode ficar vazio.`);
  if (v.length > max) throw new HttpError(400, `Campo "${field}" excede ${max} caracteres.`);
  return v;
}

function optionalText(value, max, field) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw new HttpError(400, `Campo "${field}" inválido.`);
  const v = value.trim();
  if (v.length > max) throw new HttpError(400, `Campo "${field}" excede ${max} caracteres.`);
  return v;
}

function findProcess(id) {
  return state.processes.find((process) => process.id === id) || null;
}

function findCollection(id) {
  return state.collections.find((collection) => collection.id === id) || null;
}

function requireProcess(id, field = 'processo') {
  const process = findProcess(id);
  if (!process) throw new HttpError(404, `Processo não encontrado (${field}).`);
  return process;
}

function findDoc(id) {
  return state.documents.find((doc) => doc.id === id) || null;
}

function lanUrls() {
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push({ label: net.address, url: `http://${net.address}:${PORT}` });
      }
    }
  }
  return urls;
}

function actorFrom(req) {
  const id = req.headers['x-scad-actor'];
  if (!id) return null;
  return state.profiles.find((profile) => profile.id === id) || null;
}

function processFromRequest(req) {
  const id = req.headers['x-scad-process'];
  return id && findProcess(id) ? id : null;
}

/* ---------------------------------------------------------------- revisão */

const REVIEW_STATUSES = new Set(['pending', 'approved', 'flagged']);

function normalizeReview(review) {
  const source = review && typeof review === 'object' ? review : {};
  return {
    status: REVIEW_STATUSES.has(source.status) ? source.status : 'pending',
    by: source.by || null,
    byName: source.byName || null,
    at: source.at || null,
    note: typeof source.note === 'string' ? source.note : '',
    checkVersion: source.checkVersion || null,
    history: array(source.history).slice(-8),
  };
}

function setReview(check, status, actor, extra = {}) {
  const entry = {
    status,
    by: actor?.id || null,
    byName: actor?.name || null,
    at: now(),
    note: extra.note || '',
    ...(extra.auto ? { auto: true } : {}),
  };
  const history = array(check.review?.history).slice(-7);
  history.push(entry);
  check.review = {
    status,
    by: entry.by,
    byName: entry.byName,
    at: entry.at,
    note: entry.note,
    checkVersion: check.updatedAt || null,
    history,
  };
}

function requireReviewer(actor) {
  if (!actor) throw new HttpError(401, 'Selecione o perfil do revisor (Diogenes) para aprovar ou sinalizar.');
  if (actor.role !== 'reviewer') throw new HttpError(403, 'Apenas o revisor pode aprovar ou sinalizar verificações.');
  return actor;
}

/** Estado de revisão derivado dos checks, da correção pendente e da reabertura. */
function docReview(doc) {
  const checks = state.checks.filter((check) => check.docId === doc.id);
  const done = checks.filter((check) => check.status !== 'pending');
  const flagged = done.filter((check) => check.review?.status === 'flagged');
  const approved = done.filter((check) => check.review?.status === 'approved');
  let status = 'analysis';
  if (doc.active === false) status = 'dispensed';
  else if (!checks.length) status = 'empty';
  else if (done.length < checks.length) status = 'analysis';
  else if (flagged.length) status = 'attention';
  // Correção pendente ou revisão reaberta devolvem o documento à revisão mesmo
  // com todas as verificações aprovadas.
  else if (doc.correction || doc.reopen) status = 'awaiting';
  else if (approved.length === done.length) status = 'approved';
  else status = 'awaiting';
  return {
    status,
    total: checks.length,
    done: done.length,
    approved: approved.length,
    flagged: flagged.length,
    awaiting: Math.max(0, done.length - approved.length - flagged.length),
    correction: Boolean(doc.correction),
    reopened: Boolean(doc.reopen),
    versions: array(doc.versions).length,
  };
}

/* --------------------------------------------------------------- presença */

const PRESENCE_TTL = 45000;
const presence = new Map();

function prunePresence() {
  const limit = Date.now() - PRESENCE_TTL;
  for (const [key, item] of presence) {
    if (item.at < limit) presence.delete(key);
  }
}

function presenceFor(processId, selfActorId) {
  prunePresence();
  return [...presence.values()]
    .filter((item) => item.processId === processId && item.actorId !== selfActorId && item.docId)
    .map((item) => ({
      actorId: item.actorId,
      actorName: item.actorName,
      docId: item.docId,
      at: new Date(item.at).toISOString(),
    }));
}


function log(text, extra = {}) {
  const context = requestContext.getStore() || {};
  const actor = extra.actor || context.actor || null;
  const processId = extra.processId !== undefined ? extra.processId : context.processId || null;
  const process = processId ? findProcess(processId) : null;
  const collectionId = extra.collectionId || process?.collectionId || null;
  state.activity.unshift({
    id: uid('act'),
    at: now(),
    text,
    actorId: actor?.id || null,
    actorName: actor?.name || null,
    actorRole: actor?.role || null,
    processId,
    collectionId,
  });
  state.activity = state.activity.slice(0, 300);
}

/* ---------------------------------------------------------- estatísticas */

function processStats(processId) {
  const docs = state.documents.filter((doc) => doc.processId === processId);
  const inactiveDocs = docs.filter((doc) => doc.active === false).length;
  const activeDocs = docs.filter((doc) => doc.active !== false);
  const activeDocIds = new Set(activeDocs.map((doc) => doc.id));
  const checks = state.checks.filter((check) => activeDocIds.has(check.docId));
  const total = checks.length;
  const done = checks.filter((check) => check.status !== 'pending').length;
  const nc = checks.filter((check) => check.status === 'nc').length;
  const obs = checks.filter((check) => check.status === 'obs').length;
  const pendingDocs = activeDocs.filter((doc) => {
    const docChecks = checks.filter((check) => check.docId === doc.id);
    return docChecks.some((check) => check.status === 'pending');
  }).length;
  const verifiedDocs = docs.filter((doc) => {
    if (doc.active === false) return true;
    const docChecks = state.checks.filter((check) => check.docId === doc.id);
    return docChecks.length > 0 && docChecks.every((check) => check.status !== 'pending');
  }).length;
  const pct = total
    ? Math.round((done / total) * 100)
    : docs.length > 0 && inactiveDocs === docs.length
      ? 100
      : 0;
  const reviewStates = activeDocs.map((doc) => docReview(doc).status);
  return {
    docs: docs.length,
    activeDocs: activeDocs.length,
    inactiveDocs,
    verifiedDocs,
    pendingDocs,
    checks: total,
    done,
    pending: total - done,
    nc,
    obs,
    pct,
    awaitingDocs: reviewStates.filter((value) => value === 'awaiting').length,
    attentionDocs: reviewStates.filter((value) => value === 'attention').length,
    approvedDocs: reviewStates.filter((value) => value === 'approved').length,
    reviewDocs: reviewStates.filter((value) => value === 'awaiting' || value === 'attention').length,
    suspendedChecks: state.checks.filter(
      (check) => activeDocIds.has(check.docId) === false && docs.some((doc) => doc.id === check.docId)
    ).length,
  };
}

function collectionStats(collectionId) {
  const processes = state.processes.filter((process) => process.collectionId === collectionId);
  const stats = processes.map((process) => processStats(process.id));
  const total = stats.reduce((sum, item) => sum + item.checks, 0);
  const done = stats.reduce((sum, item) => sum + item.done, 0);
  const docs = stats.reduce((sum, item) => sum + item.docs, 0);
  const inactiveDocs = stats.reduce((sum, item) => sum + item.inactiveDocs, 0);
  return {
    processes: processes.length,
    docs,
    inactiveDocs,
    checks: total,
    done,
    pending: stats.reduce((sum, item) => sum + item.pending, 0),
    nc: stats.reduce((sum, item) => sum + item.nc, 0),
    obs: stats.reduce((sum, item) => sum + item.obs, 0),
    awaitingDocs: stats.reduce((sum, item) => sum + item.awaitingDocs, 0),
    attentionDocs: stats.reduce((sum, item) => sum + item.attentionDocs, 0),
    approvedDocs: stats.reduce((sum, item) => sum + item.approvedDocs, 0),
    reviewDocs: stats.reduce((sum, item) => sum + item.reviewDocs, 0),
    pct: total
      ? Math.round((done / total) * 100)
      : docs > 0 && inactiveDocs === docs
        ? 100
        : 0,
  };
}

function scopedActivity(processId, limit = 40) {
  return state.activity
    .filter((item) => (processId ? item.processId === processId : false))
    .slice(0, limit);
}

function scopedState(processId) {
  const collections = state.collections.map((collection) => ({
    ...collection,
    stats: collectionStats(collection.id),
  }));
  const processes = state.processes.map((process) => ({
    ...process,
    stats: processStats(process.id),
  }));
  const base = {
    schemaVersion: 2,
    rev: state.rev,
    updatedAt: state.updatedAt,
    profiles: state.profiles,
    collections,
    processes,
    criteriaCatalog: state.criteria.map(({ id, processId: pid, label, hint }) => ({
      id,
      processId: pid,
      label,
      hint,
    })),
    process: null,
    collection: null,
    criteria: [],
    documents: [],
    checks: [],
    meta: { lastDocId: null, lastCheckId: null },
    activity: [],
    counts: {
      docs: 0,
      inactiveDocs: 0,
      checks: 0,
      done: 0,
      pending: 0,
      nc: 0,
      obs: 0,
      pct: 0,
      suspendedChecks: 0,
    },
  };

  if (!processId) return base;
  const process = findProcess(processId);
  if (!process) return base;
  const collection = findCollection(process.collectionId);
  const docs = state.documents.filter((doc) => doc.processId === processId);
  const docIds = new Set(docs.map((doc) => doc.id));
  const checks = state.checks.filter((check) => docIds.has(check.docId));
  return {
    ...base,
    process,
    collection,
    criteria: state.criteria
      .filter((criterion) => criterion.processId === processId)
      .sort((a, b) => a.order - b.order),
    documents: docs.map((doc) => ({ ...doc, review: docReview(doc) })),
    checks,
    meta: {
      lastDocId: state.meta.lastDocByProcess[processId] || null,
      lastCheckId: state.meta.lastCheckId || null,
    },
    activity: scopedActivity(processId),
    counts: processStats(processId),
  };
}

function sendState(res, processId, extra = {}) {
  return sendJson(res, 200, { rev: state.rev, state: scopedState(processId), ...extra });
}

/* ---------------------------------------------------- gestão de terceiros */

/**
 * Módulo de controle de validade (Gestão de Terceiros).
 *
 * Mora na mesma db.json, em `state.validity`, com rotas próprias. Nada aqui é
 * lido pelo fluxo documental (coleções → processos → verificações): se este
 * módulo falhar, a análise continua funcionando. O que ele acrescenta é o que
 * não existia em lugar nenhum do SCAD: datas, faixas de vencimento, descarte
 * previsto e trilha de renovação.
 */

const DIA_MS = 24 * 60 * 60 * 1000;
/** Régua de vencimento padrão — a mesma que o app em uso já trazia. */
const VALIDITY_LIMITES = { emergencia: 30, urgencia: 60, atencao: 90 };
const VALIDITY_FAIXAS = ['vencido', 'emergencia', 'urgencia', 'atencao', 'regular', 'sem_vencimento'];

/**
 * Cada processo tem a sua régua de alerta (o setor pode querer 45/75/105).
 * Os limites são normalizados e mantidos em ordem crescente: sem isso as
 * faixas se sobrepõem e a contagem passa a mentir.
 */
function normalizeLimites(input) {
  const l = input && typeof input === 'object' ? input : {};
  const inteiro = (valor, padrao) => {
    const n = Math.round(Number(valor));
    return Number.isFinite(n) && n >= 1 && n <= 3650 ? n : padrao;
  };
  const emergencia = inteiro(l.emergencia, VALIDITY_LIMITES.emergencia);
  const urgencia = Math.max(inteiro(l.urgencia, VALIDITY_LIMITES.urgencia), emergencia);
  const atencao = Math.max(inteiro(l.atencao, VALIDITY_LIMITES.atencao), urgencia);
  return { emergencia, urgencia, atencao };
}

/** Régua do processo a que a empresa pertence (a padrão, se não houver). */
function limitesDaEmpresa(companyId) {
  const v = validity();
  const company = v.companies.find((item) => item.id === companyId);
  const processo = company ? v.processes.find((item) => item.id === company.processId) : null;
  return processo?.limites || VALIDITY_LIMITES;
}

function emptyValidity() {
  return { schemaVersion: 2, requirements: [], processes: [], companies: [], docs: [] };
}

/** Acesso defensivo: estado vindo de backup antigo pode não ter a chave. */
function validity() {
  if (!state.validity || typeof state.validity !== 'object') state.validity = emptyValidity();
  const v = state.validity;
  v.requirements = array(v.requirements);
  v.companies = array(v.companies);
  v.docs = array(v.docs);
  return v;
}

function isoHoje() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Aceita aaaa-mm-dd (o formato que fica gravado) e devolve null se não for data. */
function isoDate(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

/** Aceita dd/mm/aaaa na digitação e converte. */
function isoDeBr(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

function dataDigitada(value, campo) {
  if (value == null || value === '') return null;
  const iso = isoDate(value) || isoDeBr(value);
  if (!iso) throw new HttpError(400, `Data inválida em ${campo}: use dd/mm/aaaa.`);
  return iso;
}

/** Prazo em meses (1 a 1200). Zero/negativo/nulo significam "sem prazo". */
function meses(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.round(n), 1200);
}

/** Prazo em dias (1 a 3650) — periodicidade diária, semanal e quinzenal. */
function dias(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.round(n), 3650);
}

/** Soma meses mantendo o dia quando ele existe no mês de destino. */
function addMonths(dateStr, count) {
  const base = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(base.getTime())) return null;
  const dia = base.getDate();
  const alvo = new Date(base.getFullYear(), base.getMonth() + Number(count), 1);
  const ultimoDia = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  alvo.setDate(Math.min(dia, ultimoDia));
  return `${alvo.getFullYear()}-${String(alvo.getMonth() + 1).padStart(2, '0')}-${String(alvo.getDate()).padStart(2, '0')}`;
}

/** Dias inteiros entre hoje e a data (negativo = já passou). */
function diasAte(dateStr) {
  const alvo = isoDate(dateStr);
  if (!alvo) return null;
  const hoje = new Date();
  const base = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const fim = new Date(`${alvo}T00:00:00`);
  if (Number.isNaN(fim.getTime())) return null;
  return Math.round((fim - base) / DIA_MS);
}

function faixaDe(dias, limites = VALIDITY_LIMITES) {
  if (dias === null) return 'sem_vencimento';
  if (dias < 0) return 'vencido';
  if (dias <= limites.emergencia) return 'emergencia';
  if (dias <= limites.urgencia) return 'urgencia';
  if (dias <= limites.atencao) return 'atencao';
  return 'regular';
}

function normalizeValidityFile(source) {
  if (!source || typeof source !== 'object') return null;
  if (typeof source.stored !== 'string' || !source.stored) return null;
  return {
    stored: source.stored,
    name: String(source.name || 'arquivo').slice(0, 220),
    mime: typeof source.mime === 'string' ? source.mime : '',
    size: Number(source.size) || 0,
    addedAt: source.addedAt || null,
    by: source.by || null,
    byName: source.byName || null,
  };
}

function normalizeValidity(input) {
  const base = emptyValidity();
  const v = input && typeof input === 'object' ? input : {};
  const requirements = array(v.requirements)
    .map((item, index) => ({
      id: typeof item.id === 'string' && item.id ? item.id : uid('req'),
      label: String(item.label || '').trim().slice(0, 160),
      hint: String(item.hint || '').slice(0, 400),
      validityMonths: meses(item.validityMonths),
      validityDays: dias(item.validityDays),
      retentionMonths: meses(item.retentionMonths),
      order: Number.isFinite(Number(item.order)) ? Number(item.order) : index,
      createdAt: item.createdAt || now(),
    }))
    .filter((item) => item.label.length >= 2);
  const idsRequisito = new Set(requirements.map((item) => item.id));
  let processes = array(v.processes)
    .map((item) => ({
      id: typeof item.id === 'string' && item.id ? item.id : uid('vpr'),
      kind: 'validade',
      name: String(item.name || '').trim().slice(0, 160),
      description: String(item.description || '').slice(0, 1000),
      limites: normalizeLimites(item.limites),
      createdAt: item.createdAt || now(),
      updatedAt: item.updatedAt || item.createdAt || now(),
    }))
    .filter((item) => item.name.length >= 2);
  /* Dados da revisão 1: as empresas existiam sem processo. Em vez de
     descartá-las, nasce um processo que as adota — migração que não perde nada. */
  if (!processes.length && array(v.companies).length) {
    processes = [
      {
        id: uid('vpr'),
        kind: 'validade',
        name: 'Controle de Validade',
        description: 'Processo criado ao migrar as empresas que existiam sem processo.',
        createdAt: now(),
        updatedAt: now(),
      },
    ];
  }
  const processosValidos = new Set(processes.map((item) => item.id));
  const processoPadrao = processes[0]?.id || null;
  const companies = array(v.companies)
    .map((item) => ({
      id: typeof item.id === 'string' && item.id ? item.id : uid('emp'),
      name: String(item.name || '').trim().slice(0, 160),
      cnpj: String(item.cnpj || '').slice(0, 24),
      contactName: String(item.contactName || '').slice(0, 120),
      contactEmail: String(item.contactEmail || '').slice(0, 160),
      // Telefone/WhatsApp (rodada 9): campo aditivo — empresa antiga continua
      // válida e a cobrança cai no e-mail quando ele não existe.
      contactPhone: String(item.contactPhone || '').slice(0, 40),
      notes: String(item.notes || '').slice(0, 1000),
      processId: processosValidos.has(String(item.processId)) ? String(item.processId) : processoPadrao,
      requirementIds: array(item.requirementIds)
        .map(String)
        .filter((id) => idsRequisito.has(id)),
      createdAt: item.createdAt || now(),
      updatedAt: item.updatedAt || item.createdAt || now(),
    }))
    .filter((item) => item.name.length >= 2);
  const idsEmpresa = new Set(companies.map((item) => item.id));
  const docs = array(v.docs)
    .map((item) => ({
      id: typeof item.id === 'string' && item.id ? item.id : uid('vdc'),
      companyId: String(item.companyId || ''),
      requirementId: idsRequisito.has(String(item.requirementId)) ? String(item.requirementId) : null,
      name: String(item.name || '').trim().slice(0, 220),
      responsible: String(item.responsible || '').slice(0, 120),
      file: normalizeValidityFile(item.file),
      hasValidity: item.hasValidity !== false,
      validade: isoDate(item.validade),
      atualizacaoMeses: meses(item.atualizacaoMeses),
      atualizacaoDias: dias(item.atualizacaoDias),
      retencaoMeses: meses(item.retencaoMeses),
      statusRenovacao: item.statusRenovacao === 'em_cobranca' ? 'em_cobranca' : 'vigente',
      cobradoEm: item.cobradoEm || null,
      charges: array(item.charges).slice(0, 60).map((charge) => ({
        at: charge.at || null,
        by: charge.by || null,
        byName: charge.byName || null,
        to: String(charge.to || '').slice(0, 200),
        subject: String(charge.subject || '').slice(0, 200),
        // Por onde a cobrança saiu. As antigas (antes da rodada 9) não têm o
        // campo e contam como e-mail, que era o único caminho então.
        channel: charge.channel === 'whatsapp' ? 'whatsapp' : 'email',
      })),
      events: array(item.events).slice(0, 200).map((evento) => ({
        at: evento.at || null,
        by: evento.by || null,
        byName: evento.byName || null,
        type: String(evento.type || 'edicao').slice(0, 40),
        campo: evento.campo ? String(evento.campo).slice(0, 40) : null,
        de: evento.de == null ? null : String(evento.de).slice(0, 220),
        para: evento.para == null ? null : String(evento.para).slice(0, 220),
        note: evento.note ? String(evento.note).slice(0, 400) : null,
      })),
      createdAt: item.createdAt || now(),
      updatedAt: item.updatedAt || item.createdAt || now(),
    }))
    .filter((item) => item.name.length >= 2 && idsEmpresa.has(item.companyId));
  return { ...base, schemaVersion: 2, requirements, processes, companies, docs };
}

/** Campos derivados — nunca gravados, sempre calculados na leitura. */
function decorarValidityDoc(doc, { completo = false, limites = null } = {}) {
  const faltam = doc.hasValidity ? diasAte(doc.validade) : null;
  const regua = limites || limitesDaEmpresa(doc.companyId);
  const faixa = doc.hasValidity ? faixaDe(faltam, regua) : 'sem_vencimento';
  const descarteEm = doc.validade && doc.retencaoMeses ? addMonths(doc.validade, doc.retencaoMeses) : null;
  const descarteDias = descarteEm ? diasAte(descarteEm) : null;
  const saida = {
    ...doc,
    diasRestantes: faltam,
    faixa,
    // `emCobranca` é **atributo**, não faixa (rodada 6). Antes existia um campo
    // `status` que trocava a faixa por "em cobrança" quando havia cobrança
    // registrada, e as telas liam esse campo no lugar da faixa: um contrato
    // vencido e cobrado saía de "Vencido" e entrava em "Em cobrança", deixando o
    // contador de vencidos em 0 enquanto o documento estava vencido. A faixa
    // (dias) é o único eixo; a cobrança é selo.
    emCobranca: doc.statusRenovacao === 'em_cobranca',
    pendenteAnexo: !doc.file,
    descarteEm,
    descarteVencido: descarteDias !== null && descarteDias < 0,
    cobrancas: doc.charges.length,
  };
  if (!completo) {
    delete saida.events;
    delete saida.charges;
  }
  return saida;
}

/**
 * Valor "não informado" no cadastro de documento: ausente, nulo ou vazio.
 *
 * Rodada 6: a checagem era só `!== undefined`, então o `null` que o formulário
 * manda quando o campo está em branco derrubava o padrão do requisito — o
 * cadastro conhecia a periodicidade e não a entregava. (`atualizacaoDias` não é
 * enviado pelo formulário, e por isso esse fallback sempre funcionou: o mesmo
 * campo com dois comportamentos opostos.)
 */
const naoInformado = (value) => value === undefined || value === null || value === '';

/** Periodicidade padrão do requisito, para o documento herdar no cadastro. */
function padraoDoRequisito(requirementId) {
  const req = validity().requirements.find((item) => item.id === requirementId) || null;
  return {
    atualizacaoMeses: req?.validityMonths || null,
    atualizacaoDias: req?.validityDays || null,
    retencaoMeses: req?.retentionMonths || null,
  };
}

/** Quantos documentos faltam por requisito, quantos anexos pendentes. */
function validityStatsEmpresa(company, docs) {
  const meus = docs.filter((doc) => doc.companyId === company.id);
  const faixas = { vencido: 0, emergencia: 0, urgencia: 0, atencao: 0, regular: 0, sem_vencimento: 0 };
  // Uma contagem, um eixo: a faixa manda. "Em cobrança" é contado à parte.
  for (const doc of meus) faixas[doc.faixa] = (faixas[doc.faixa] || 0) + 1;
  const emCobranca = meus.filter((doc) => doc.emCobranca).length;
  const usados = new Set(meus.map((doc) => doc.requirementId).filter(Boolean));
  const faltando = company.requirementIds.filter((id) => !usados.has(id));
  const pendentesAnexo = meus.filter((doc) => doc.pendenteAnexo).length;
  const criticos = faixas.vencido + faixas.emergencia + faixas.urgencia;
  return {
    docs: meus.length,
    faixas,
    emCobranca,
    faltando: faltando.length,
    faltandoIds: faltando,
    pendentesAnexo,
    criticos,
    pendencias: faltando.length + pendentesAnexo,
  };
}

/** Resumo de um processo: quantas empresas, quantos documentos e o que aperta. */
function validityStatsProcesso(processo, companies, docs) {
  const empresas = companies.filter((company) => company.processId === processo.id);
  const ids = new Set(empresas.map((company) => company.id));
  const meus = docs.filter((doc) => ids.has(doc.companyId));
  return {
    companies: empresas.length,
    docs: meus.length,
    criticos: meus.filter((doc) => ['vencido', 'emergencia', 'urgencia'].includes(doc.faixa)).length,
    emCobranca: meus.filter((doc) => doc.emCobranca).length,
    pendencias: empresas.reduce((total, company) => total + validityStatsEmpresa(company, meus).pendencias, 0),
  };
}

/**
 * Payload do módulo. Sem `processId` devolve só a lista de processos (leve);
 * com `processId` devolve o processo inteiro; com `companyId` também, foca a
 * ficha de uma empresa. O fluxo documental nunca chama isto.
 */
function validityState(processId = null, companyId = null) {
  const v = validity();
  const todos = v.docs.map((doc) => decorarValidityDoc(doc));
  const processes = v.processes.map((processo) => ({
    ...processo,
    stats: validityStatsProcesso(processo, v.companies, todos),
  }));
  const requirements = v.requirements.slice().sort((a, b) => a.order - b.order);
  const base = {
    schemaVersion: 2,
    rev: state.rev,
    hoje: isoHoje(),
    requirements,
    processes,
    process: null,
    company: null,
    companies: [],
    docs: [],
    counts: {
      processes: processes.length,
      companies: 0,
      docs: 0,
      requisitos: requirements.length,
      vencido: 0,
      emergencia: 0,
      urgencia: 0,
      atencao: 0,
      regular: 0,
      sem_vencimento: 0,
      emCobranca: 0,
      pendentes: 0,
    },
    criticos: [],
  };
  const processo = processId ? processes.find((item) => item.id === processId) || null : null;
  if (!processo) return base;

  const idsEmpresas = new Set(
    v.companies.filter((company) => company.processId === processo.id).map((company) => company.id)
  );
  const doProcesso = todos.filter((doc) => idsEmpresas.has(doc.companyId));
  const companies = v.companies
    .filter((company) => idsEmpresas.has(company.id))
    .map((company) => ({ ...company, stats: validityStatsEmpresa(company, doProcesso) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const empresa = companyId ? companies.find((company) => company.id === companyId) || null : null;
  const docs = empresa ? doProcesso.filter((doc) => doc.companyId === empresa.id) : doProcesso;

  const porFaixa = { vencido: 0, emergencia: 0, urgencia: 0, atencao: 0, regular: 0, sem_vencimento: 0 };
  for (const doc of doProcesso) porFaixa[doc.faixa] = (porFaixa[doc.faixa] || 0) + 1;
  const emCobranca = doProcesso.filter((doc) => doc.emCobranca).length;

  const nomeDaEmpresa = new Map(companies.map((company) => [company.id, company.name]));
  // "Crítico" tem **uma** regra (rodada 6): vencido + emergência + urgência — a
  // mesma do card do processo e do `stats.criticos` por empresa. Antes a lista
  // usava outro critério (tudo que não fosse regular/sem vencimento, incluindo
  // atenção) e os números não batiam entre a tela e a fonte.
  const criticos = doProcesso
    .filter((doc) => ['vencido', 'emergencia', 'urgencia'].includes(doc.faixa))
    .sort((a, b) => {
      const da = a.diasRestantes === null ? 99999 : a.diasRestantes;
      const db = b.diasRestantes === null ? 99999 : b.diasRestantes;
      if (da !== db) return da - db;
      return a.name.localeCompare(b.name, 'pt-BR');
    })
    .slice(0, 100)
    .map((doc) => ({ ...doc, companyName: nomeDaEmpresa.get(doc.companyId) || '' }));

  return {
    ...base,
    process: processo,
    company: empresa,
    companies,
    docs,
    counts: {
      ...base.counts,
      companies: companies.length,
      docs: doProcesso.length,
      ...porFaixa,
      emCobranca,
      pendentes: companies.reduce((total, company) => total + company.stats.pendencias, 0),
    },
    criticos,
  };
}

function requireValidityCompany(id) {
  const company = validity().companies.find((item) => item.id === id);
  if (!company) throw new HttpError(404, 'Empresa não encontrada.');
  return company;
}

function requireValidityDoc(id) {
  const doc = validity().docs.find((item) => item.id === id);
  if (!doc) throw new HttpError(404, 'Documento não encontrado.');
  return doc;
}

function requireValidityProcess(id) {
  const processo = validity().processes.find((item) => item.id === id);
  if (!processo) throw new HttpError(404, 'Processo não encontrado.');
  return processo;
}

/** O processo a que uma empresa pertence — usado para devolver o estado certo. */
function processoDaEmpresa(companyId) {
  return validity().companies.find((item) => item.id === companyId)?.processId || null;
}

/** Toda mudança de campo relevante deixa rastro na trilha do documento. */
function registrarEvento(doc, actor, type, campos = {}) {
  doc.events.unshift({
    at: now(),
    by: actor?.id || null,
    byName: actor?.name || null,
    type,
    campo: campos.campo || null,
    de: campos.de == null ? null : String(campos.de),
    para: campos.para == null ? null : String(campos.para),
    note: campos.note || null,
  });
  doc.events = doc.events.slice(0, 200);
}

/** Grava o arquivo enviado em data/files e devolve a referência. */
async function gravarArquivoValidity(body, actor) {
  const name = text(body.name, 220, 'nome do arquivo');
  if (typeof body.data !== 'string' || !body.data) throw new HttpError(400, 'Conteúdo do arquivo ausente.');
  let buffer;
  try {
    buffer = Buffer.from(body.data, 'base64');
  } catch {
    throw new HttpError(400, 'Não foi possível ler o arquivo enviado.');
  }
  if (!buffer.length) throw new HttpError(400, 'Arquivo vazio.');
  const ext = (name.includes('.') ? name.split('.').pop() : '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
  const stored = `${uid('vdc')}${ext ? `.${ext}` : '.bin'}`;
  try {
    await fs.writeFile(path.join(FILES_DIR, stored), buffer);
  } catch (err) {
    throw new HttpError(500, `Não foi possível gravar o arquivo: ${err.message}`);
  }
  return {
    stored,
    name,
    mime: FILE_MIME[ext] || 'application/octet-stream',
    size: buffer.length,
    addedAt: now(),
    by: actor?.id || null,
    byName: actor?.name || null,
  };
}

/** Texto padronizado da cobrança (o envio é do cliente, por mailto). */
function validityCobranca(company, docs) {
  const lista = docs
    .map((doc) => {
      const vence = doc.validade ? doc.validade.split('-').reverse().join('/') : 'sem validade informada';
      return `- ${doc.name} — vence em ${vence}`;
    })
    .join('\n');
  const subject = `Solicitação de documentação atualizada — ${company.name}`;
  const body = [
    `Prezados,`,
    ``,
    `Solicitamos o envio da documentação atualizada abaixo, referente à ${company.name}:`,
    ``,
    lista,
    ``,
    `Pedimos a gentileza de encaminhar os documentos renovados para que possamos regularizar o controle.`,
    ``,
    `Atenciosamente,`,
    `Gestão de Terceiros — CITRA`,
  ].join('\n');
  return { to: company.contactEmail || '', phone: company.contactPhone || '', subject, body };
}

/* ------------------------------------------------------------------ API */

async function handleApi(req, res, pathname, url) {
  const method = req.method;

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      app: 'scad',
      version: VERSION,
      schemaVersion: 2,
      port: PORT,
      lan: lanUrls(),
      uptime: Math.round(process.uptime()),
    });
  }

  if (pathname === '/api/state' && method === 'GET') {
    const processId = url.searchParams.get('processId') || processFromRequest(req);
    return sendJson(res, 200, scopedState(processId));
  }

  if (pathname === '/api/collections' && method === 'POST') {
    const body = await readJson(req);
    const name = text(body.name, 120, 'nome da coleção');
    const description = optionalText(body.description, 600, 'descrição');
    const result = await mutate(() => {
      if (state.collections.some((collection) => collection.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpError(409, 'Já existe uma coleção com esse nome.');
      }
      const collection = { id: uid('col'), name, description, createdAt: now(), updatedAt: now() };
      state.collections.push(collection);
      log(`Coleção criada: ${name}`, { collectionId: collection.id, processId: null });
      return { rev: state.rev, state: scopedState(null), createdCollection: collection };
    });
    return sendJson(res, 201, result);
  }

  const collectionIdMatch = pathname.match(/^\/api\/collections\/([^/]+)$/);
  if (collectionIdMatch) {
    const id = decodeURIComponent(collectionIdMatch[1]);
    if (method === 'PATCH') {
      const body = await readJson(req);
      const result = await mutate(() => {
        const collection = findCollection(id);
        if (!collection) throw new HttpError(404, 'Coleção não encontrada.');
        if (body.name != null) collection.name = text(body.name, 120, 'nome da coleção');
        if (body.description != null) collection.description = optionalText(body.description, 600, 'descrição');
        collection.updatedAt = now();
        log(`Coleção atualizada: ${collection.name}`, { collectionId: id, processId: null });
        return { rev: state.rev, state: scopedState(processFromRequest(req)) };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const result = await mutate(() => {
        const collection = findCollection(id);
        if (!collection) throw new HttpError(404, 'Coleção não encontrada.');
        if (state.processes.some((process) => process.collectionId === id)) {
          throw new HttpError(409, 'Exclua ou mova os processos antes de excluir a coleção.');
        }
        state.collections = state.collections.filter((item) => item.id !== id);
        log(`Coleção removida: ${collection.name}`, { collectionId: null, processId: null });
        return { rev: state.rev, state: scopedState(null) };
      });
      return sendJson(res, 200, result);
    }
  }

  if (pathname === '/api/processes' && method === 'POST') {
    const body = await readJson(req);
    const collection = findCollection(body.collectionId);
    if (!collection) throw new HttpError(404, 'Coleção não encontrada.');
    const name = text(body.name, 120, 'nome do processo');
    const description = optionalText(body.description, 1000, 'descrição');
    const result = await mutate(() => {
      if (state.processes.some((p) => p.collectionId === collection.id && p.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpError(409, 'Já existe um processo com esse nome nesta coleção.');
      }
      const flow = body.flow === 'requirements' ? 'requirements' : 'documents';
      const process = {
        id: uid('prc'),
        collectionId: collection.id,
        name,
        code: makeProcessCode(collection.name, name, state.processes),
        description,
        flow,
        customStatuses: flow === 'requirements' ? normalizeCustomStatuses(body.customStatuses) : [],
        createdAt: now(),
        updatedAt: now(),
      };
      state.processes.push(process);
      const criteria = array(body.criteria);
      criteria.forEach((item, index) => {
        const label = text(item?.label, 160, 'critério');
        state.criteria.push({
          id: uid('crit'),
          processId: process.id,
          label,
          hint: optionalText(item?.hint, 400, 'orientação'),
          order: index,
        });
      });
      log(`Processo criado: ${collection.name} - ${name}`, {
        processId: process.id,
        collectionId: collection.id,
      });
      return { rev: state.rev, state: scopedState(process.id), createdProcess: process };
    });
    return sendJson(res, 201, result);
  }

  const processIdMatch = pathname.match(/^\/api\/processes\/([^/]+)$/);
  if (processIdMatch) {
    const id = decodeURIComponent(processIdMatch[1]);
    if (method === 'PATCH') {
      const body = await readJson(req);
      const result = await mutate(() => {
        const process = requireProcess(id);
        if (body.name != null) process.name = text(body.name, 120, 'nome do processo');
        if (body.description != null) process.description = optionalText(body.description, 1000, 'descrição');
        if (body.customStatuses !== undefined && process.flow === 'requirements') {
          const used = new Set(
            state.checks
              .filter((check) => {
                const doc = findDoc(check.docId);
                return doc && doc.processId === id;
              })
              .map((check) => check.status)
          );
          const next = normalizeCustomStatuses(body.customStatuses);
          const removed = process.customStatuses.filter((item) => !next.some((n) => n.id === item.id));
          for (const item of removed) {
            if (used.has(item.id)) {
              throw new HttpError(
                409,
                `O estado “${item.label}” já está em uso em verificações e não pode ser removido. Adapte o rótulo dele ou altere as verificações antes.`
              );
            }
          }
          process.customStatuses = next;
        }
        process.updatedAt = now();
        log(`Processo atualizado: ${process.name}`, { processId: id });
        return { rev: state.rev, state: scopedState(id) };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      let doomed = [];
      let removed = { documents: 0, checks: 0, criteria: 0 };
      const result = await mutate(() => {
        const process = requireProcess(id);
        doomed = state.documents.filter((doc) => doc.processId === id);
        const docIds = new Set(doomed.map((doc) => doc.id));
        const criteriaIds = new Set(state.criteria.filter((criterion) => criterion.processId === id).map((c) => c.id));
        removed = {
          documents: doomed.length,
          checks: state.checks.filter((check) => docIds.has(check.docId)).length,
          criteria: criteriaIds.size,
        };
        state.processes = state.processes.filter((item) => item.id !== id);
        state.criteria = state.criteria.filter((criterion) => criterion.processId !== id);
        state.documents = state.documents.filter((doc) => doc.processId !== id);
        state.checks = state.checks.filter((check) => !docIds.has(check.docId));
        // Evidências de outros processos que apontavam para arquivos daqui perdem o vínculo.
        if (docIds.size) {
          state.checks = state.checks.map((check) =>
            check.attachments?.some((att) => docIds.has(att))
              ? { ...check, attachments: (check.attachments || []).filter((att) => !docIds.has(att)) }
              : check
          );
        }
        if (state.meta.lastDocByProcess) delete state.meta.lastDocByProcess[id];
        if (state.meta.lastCheckId && !state.checks.some((check) => check.id === state.meta.lastCheckId)) {
          state.meta.lastCheckId = null;
        }
        for (const key of [...presence.keys()]) {
          if (key.startsWith(`${id}:`)) presence.delete(key);
        }
        log(
          `Processo removido: ${process.name} — ${removed.documents} documento(s), ${removed.checks} verificação(ões), ${removed.criteria} critério(s)`,
          { processId: null }
        );
        return { rev: state.rev, state: scopedState(processFromRequest(req)), removed };
      });
      for (const doc of doomed) {
        for (const nome of [
          doc.stored,
          doc.correction?.stored,
          ...array(doc.versions).map((version) => version.stored),
        ].filter(Boolean)) {
          await esquecerDerivado(nome);
        }
        if (!doc.stored) continue;
        try {
          await fs.unlink(path.join(FILES_DIR, doc.stored));
        } catch {
          /* arquivo já ausente */
        }
      }
      return sendJson(res, 200, result);
    }
  }

  if (pathname === '/api/criteria' && method === 'POST') {
    const body = await readJson(req);
    const process = requireProcess(body.processId);
    const label = text(body.label, 160, 'critério');
    const hint = optionalText(body.hint, 400, 'orientação');
    const result = await mutate(() => {
      const criterion = { id: uid('crit'), processId: process.id, label, hint, order: state.criteria.filter((c) => c.processId === process.id).length };
      state.criteria.push(criterion);
      for (const doc of state.documents.filter((item) => item.processId === process.id && !item.itemId)) {
        state.checks.push({
          id: uid('chk'),
          docId: doc.id,
          criterionId: criterion.id,
          status: 'pending',
          note: '',
          updatedAt: now(),
          authorId: null,
          attachments: [],
        });
      }
      log(`Critério adicionado: ${label}`, { processId: process.id });
      return { rev: state.rev, state: scopedState(process.id) };
    });
    return sendJson(res, 201, result);
  }

  if (pathname === '/api/criteria/copy' && method === 'POST') {
    const body = await readJson(req);
    const target = requireProcess(body.targetProcessId, 'processo de destino');
    const source = requireProcess(body.sourceProcessId, 'processo de origem');
    if (target.id === source.id) throw new HttpError(400, 'Escolha um processo de origem diferente.');
    const ids = Array.isArray(body.criterionIds) ? body.criterionIds.map(String) : null;
    const result = await mutate(() => {
      const sourceCriteria = state.criteria
        .filter((criterion) => criterion.processId === source.id)
        .filter((criterion) => !ids || ids.includes(criterion.id));
      if (!sourceCriteria.length) throw new HttpError(400, 'Nenhum critério selecionado.');
      const existing = new Set(
        state.criteria.filter((criterion) => criterion.processId === target.id).map((criterion) => criterion.label.toLowerCase())
      );
      let order = state.criteria.filter((criterion) => criterion.processId === target.id).length;
      const created = [];
      for (const criterion of sourceCriteria) {
        if (existing.has(criterion.label.toLowerCase())) continue;
        const copy = {
          id: uid('crit'),
          processId: target.id,
          label: criterion.label,
          hint: criterion.hint || '',
          order: order++,
        };
        state.criteria.push(copy);
        existing.add(copy.label.toLowerCase());
        created.push(copy);
        for (const doc of state.documents.filter((item) => item.processId === target.id && !item.itemId)) {
          state.checks.push({
            id: uid('chk'),
            docId: doc.id,
            criterionId: copy.id,
            status: 'pending',
            note: '',
            updatedAt: now(),
            authorId: null,
            attachments: [],
          });
        }
      }
      log(
        `Critérios copiados de ${source.name} para ${target.name}: ${created.length}`,
        { processId: target.id }
      );
      return { rev: state.rev, state: scopedState(target.id), copied: created.length };
    });
    return sendJson(res, 200, result);
  }

  const criteriaReorder = pathname.match(/^\/api\/criteria\/reorder$/);
  if (criteriaReorder && method === 'POST') {
    const body = await readJson(req);
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;
    if (!ids) throw new HttpError(400, 'Lista de critérios inválida.');
    const result = await mutate(() => {
      const processId = processFromRequest(req);
      if (!processId) throw new HttpError(400, 'Processo não informado.');
      const byId = new Map(state.criteria.filter((criterion) => criterion.processId === processId).map((criterion) => [criterion.id, criterion]));
      const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
      if (ordered.length !== state.criteria.filter((criterion) => criterion.processId === processId).length) {
        throw new HttpError(400, 'A nova ordem precisa conter todos os critérios do processo.');
      }
      state.criteria = state.criteria.map((criterion) => {
        const index = ordered.findIndex((item) => item.id === criterion.id);
        return index >= 0 ? { ...criterion, order: index } : criterion;
      });
      return { rev: state.rev, state: scopedState(processId) };
    });
    return sendJson(res, 200, result);
  }

  const criterionIdMatch = pathname.match(/^\/api\/criteria\/([^/]+)$/);
  if (criterionIdMatch) {
    const id = decodeURIComponent(criterionIdMatch[1]);
    const criterion = state.criteria.find((item) => item.id === id);
    if (!criterion) throw new HttpError(404, 'Critério não encontrado.');
    if (method === 'PATCH') {
      const body = await readJson(req);
      const result = await mutate(() => {
        if (body.label != null) criterion.label = text(body.label, 160, 'critério');
        if (body.hint != null) criterion.hint = optionalText(body.hint, 400, 'orientação');
        log(`Critério atualizado: ${criterion.label}`, { processId: criterion.processId });
        return { rev: state.rev, state: scopedState(criterion.processId) };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const result = await mutate(() => {
        const processId = criterion.processId;
        state.criteria = state.criteria.filter((item) => item.id !== id);
        state.checks = state.checks.filter((check) => check.criterionId !== id);
        log(`Critério removido: ${criterion.label}`, { processId });
        return { rev: state.rev, state: scopedState(processId) };
      });
      return sendJson(res, 200, result);
    }
  }

  if (pathname === '/api/items' && method === 'POST') {
    const body = await readJson(req);
    const process = requireProcess(body.processId);
    if (process.flow !== 'requirements') {
      throw new HttpError(409, 'Itens só podem ser criados em processos de fluxo "requisitos" (listagem).');
    }
    const name = text(body.name, 220, 'nome do item');
    const id = uid('doc');
    const item = {
      id,
      processId: process.id,
      name,
      mime: null,
      size: 0,
      stored: null,
      addedAt: now(),
      active: true,
      inactiveReason: '',
      itemKind: 'item',
      itemId: null,
    };
    const result = await mutate(() => {
      state.documents.push(item);
      for (const criterion of state.criteria.filter((criterion) => criterion.processId === process.id)) {
        state.checks.push({
          id: uid('chk'),
          docId: item.id,
          criterionId: criterion.id,
          status: 'pending',
          note: '',
          updatedAt: now(),
          authorId: null,
          attachments: [],
        });
      }
      log(`Item criado: ${name}`, { processId: process.id });
      return { rev: state.rev, state: scopedState(process.id), document: item };
    });
    return sendJson(res, 201, result);
  }

  if (pathname === '/api/documents' && method === 'POST') {
    const body = await readJson(req);
    const process = requireProcess(body.processId);
    const name = text(body.name, 220, 'nome do arquivo');
    if (typeof body.data !== 'string' || !body.data) throw new HttpError(400, 'Conteúdo do arquivo ausente.');
    let buffer;
    try {
      buffer = Buffer.from(body.data, 'base64');
    } catch {
      throw new HttpError(400, 'Não foi possível ler o arquivo enviado.');
    }
    if (!buffer.length) throw new HttpError(400, 'Arquivo vazio.');
    const ext = (name.includes('.') ? name.split('.').pop() : '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
    const id = uid('doc');
    const stored = `${id}${ext ? `.${ext}` : '.bin'}`;
    let parentItem = null;
    if (body.itemId != null && body.itemId !== '') {
      parentItem = findDoc(String(body.itemId));
      if (!parentItem || parentItem.itemKind !== 'item' || parentItem.processId !== process.id) {
        throw new HttpError(404, 'Item de destino não encontrado neste processo.');
      }
    }
    const doc = {
      id,
      processId: process.id,
      name,
      mime: FILE_MIME[ext] || 'application/octet-stream',
      size: buffer.length,
      stored,
      addedAt: now(),
      active: true,
      inactiveReason: '',
      itemKind: 'document',
      itemId: parentItem ? parentItem.id : null,
    };
    try {
      await fs.writeFile(path.join(FILES_DIR, stored), buffer);
    } catch (err) {
      throw new HttpError(500, `Não foi possível gravar o arquivo: ${err.message}`);
    }
    const result = await mutate(() => {
      state.documents.push(doc);
      if (!parentItem) {
        for (const criterion of state.criteria.filter((item) => item.processId === process.id)) {
          state.checks.push({
            id: uid('chk'),
            docId: doc.id,
            criterionId: criterion.id,
            status: 'pending',
            note: '',
            updatedAt: now(),
            authorId: null,
            attachments: [],
          });
        }
        log(`Documento importado: ${name}`, { processId: process.id });
      } else {
        log(`Evidência anexada ao item: ${name}`, { processId: process.id });
      }
      return { rev: state.rev, state: scopedState(process.id), document: doc };
    });
    return sendJson(res, 201, result);
  }

  const docIdMatch = pathname.match(/^\/api\/documents\/([^/]+)$/);
  if (docIdMatch) {
    const id = decodeURIComponent(docIdMatch[1]);
    const doc = findDoc(id);
    if (!doc) throw new HttpError(404, 'Documento não encontrado.');
    if (method === 'PATCH') {
      const body = await readJson(req);
      const result = await mutate(() => {
        if (body.name != null) doc.name = text(body.name, 220, 'nome do arquivo');
        if (body.active != null) {
          const active = Boolean(body.active);
          if (!active) {
            const reason = text(body.inactiveReason, 500, 'motivo da inatividade');
            doc.active = false;
            doc.inactiveReason = reason;
            doc.inactiveAt = now();
            doc.inactiveBy = requestContext.getStore()?.actor?.id || null;
            log(`Documento inativado: ${doc.name} — ${reason}`, { processId: doc.processId });
          } else {
            doc.active = true;
            doc.inactiveReason = '';
            doc.inactiveAt = null;
            doc.inactiveBy = null;
            log(`Documento reativado: ${doc.name}`, { processId: doc.processId });
          }
        }
        return { rev: state.rev, state: scopedState(doc.processId) };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const doomed = [doc];
      if (doc.itemKind === 'item') {
        doomed.push(...state.documents.filter((item) => item.itemId === doc.id));
      }
      const doomedIds = doomed.map((item) => item.id);
      const result = await mutate(() => {
        state.documents = state.documents.filter((item) => !doomedIds.includes(item.id));
        state.checks = state.checks.filter((check) => !doomedIds.includes(check.docId));
        state.checks = state.checks.map((check) =>
          doomedIds.some((id) => check.attachments?.includes(id))
            ? { ...check, attachments: (check.attachments || []).filter((id) => !doomedIds.includes(id)) }
            : check
        );
        const meta = state.meta.lastDocByProcess[doc.processId];
        if (doomedIds.includes(meta)) delete state.meta.lastDocByProcess[doc.processId];
        log(doc.itemKind === 'item' ? `Item removido: ${doc.name}` : `Documento removido: ${doc.name}`, {
          processId: doc.processId,
        });
        return { rev: state.rev, state: scopedState(doc.processId) };
      });
      for (const item of doomed) {
        const files = [
          item.stored,
          item.correction?.stored,
          ...array(item.versions).map((version) => version.stored),
        ].filter(Boolean);
        for (const stored of files) {
          await esquecerDerivado(stored);
          try {
            await fs.unlink(path.join(FILES_DIR, stored));
          } catch {
            /* arquivo já ausente */
          }
        }
      }
      return sendJson(res, 200, result);
    }
  }

  const correctionMatch = pathname.match(/^\/api\/documents\/([^/]+)\/correction$/);
  if (correctionMatch) {
    const doc = findDoc(decodeURIComponent(correctionMatch[1]));
    if (!doc) throw new HttpError(404, 'Documento não encontrado.');
    if (doc.itemKind === 'item') throw new HttpError(400, 'Item de listagem não tem arquivo para corrigir.');
    const actor = requestContext.getStore()?.actor || null;
    if (method === 'POST') {
      const body = await readJson(req);
      if (doc.active === false) throw new HttpError(409, 'Documento inativo: reative antes de enviar correção.');
      if (doc.correction) {
        throw new HttpError(409, 'Já existe uma correção pendente: remova-a antes de enviar outra.');
      }
      const name = text(body.name, 220, 'nome do arquivo');
      if (typeof body.data !== 'string' || !body.data) throw new HttpError(400, 'Conteúdo do arquivo ausente.');
      let buffer;
      try {
        buffer = Buffer.from(body.data, 'base64');
      } catch {
        throw new HttpError(400, 'Não foi possível ler o arquivo enviado.');
      }
      if (!buffer.length) throw new HttpError(400, 'Arquivo vazio.');
      const ext = (name.includes('.') ? name.split('.').pop() : '')
        .toLowerCase()
        .replace(/[^.a-z0-9]/g, '')
        .slice(0, 10);
      const version = correctionVersion(doc);
      const stored = `${doc.id}-v${version}-${crypto.randomBytes(4).toString('hex')}${ext ? `.${ext}` : '.bin'}`;
      try {
        await fs.writeFile(path.join(FILES_DIR, stored), buffer);
      } catch (err) {
        throw new HttpError(500, `Não foi possível gravar o arquivo: ${err.message}`);
      }
      const result = await mutate(() => {
        const changeNote = optionalText(body.changeNote, 1200, 'o que mudou');
        doc.correction = {
          stored,
          name,
          mime: FILE_MIME[ext] || 'application/octet-stream',
          size: buffer.length,
          addedAt: now(),
          by: actor?.id || null,
          byName: actor?.name || null,
        };
        if (changeNote) doc.correction.changeNote = changeNote;
        log(
          `Correção enviada (v${version}): ${name}${actor ? ` — por ${actor.name}` : ''}${
            changeNote ? ' — com o relato do que mudou' : ''
          }`,
          { processId: doc.processId }
        );
        return {
          rev: state.rev,
          state: scopedState(doc.processId),
          correction: doc.correction,
          review: docReview(doc),
          activity: scopedActivity(doc.processId, 40),
        };
      });
      return sendJson(res, 201, result);
    }
    if (method === 'PATCH') {
      // Quem corrigiu conta o que mudou quando o diff não roda (PDF, imagem).
      // Pode escrever junto com o envio ou depois; o revisor lê na comparação.
      const body = await readJson(req);
      const correction = doc.correction;
      if (!correction) throw new HttpError(409, 'Não há correção pendente neste documento.');
      if (actor && correction.by && actor.id !== correction.by) {
        throw new HttpError(403, 'Só quem enviou a correção pode descrever o que mudou.');
      }
      const changeNote = optionalText(body.changeNote, 1200, 'o que mudou');
      const version = correctionVersion(doc);
      const result = await mutate(() => {
        if (changeNote) correction.changeNote = changeNote;
        else delete correction.changeNote;
        doc.correction = correction;
        log(
          changeNote
            ? `Correção v${version}: relato do que mudou atualizado${actor ? ` por ${actor.name}` : ''}`
            : `Correção v${version}: relato do que mudou apagado`,
          { processId: doc.processId }
        );
        return {
          rev: state.rev,
          state: scopedState(doc.processId),
          correction: doc.correction,
          review: docReview(doc),
          activity: scopedActivity(doc.processId, 40),
        };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const correction = doc.correction;
      if (!correction) throw new HttpError(409, 'Não há correção pendente neste documento.');
      if (actor && correction.by && actor.id !== correction.by) {
        throw new HttpError(403, 'Só quem enviou a correção pode removê-la.');
      }
      const result = await mutate(() => {
        doc.correction = null;
        log(`Correção removida: ${correction.name}`, { processId: doc.processId });
        return {
          rev: state.rev,
          state: scopedState(doc.processId),
          review: docReview(doc),
          activity: scopedActivity(doc.processId, 40),
        };
      });
      await esquecerDerivado(correction.stored);
      try {
        await fs.unlink(path.join(FILES_DIR, correction.stored));
      } catch {
        /* arquivo já ausente */
      }
      return sendJson(res, 200, result);
    }
    throw new HttpError(405, 'Método não permitido.');
  }

  const checkIdMatch = pathname.match(/^\/api\/checks\/([^/]+)$/);
  if (checkIdMatch && method === 'PATCH') {
    const id = decodeURIComponent(checkIdMatch[1]);
    const body = await readJson(req);
    const resolvedAttachments = body.attachments !== undefined ? body.attachments : undefined;
    if (resolvedAttachments !== undefined) {
      if (!Array.isArray(resolvedAttachments)) throw new HttpError(400, 'Lista de evidências inválida.');
      if (resolvedAttachments.length > 12) throw new HttpError(400, 'Máximo de 12 evidências por verificação.');
    }
    const status = body.status != null ? String(body.status) : undefined;
    if (status !== undefined) {
      const checkRec = state.checks.find((item) => item.id === id);
      const checkDoc = checkRec ? findDoc(checkRec.docId) : null;
      const checkProcess = checkDoc ? findProcess(checkDoc.processId) : null;
      if (!processStatuses(checkProcess).includes(status)) {
        throw new HttpError(400, 'Resultado de verificação inválido.');
      }
    }
    const note = body.note != null ? optionalText(body.note, 5000, 'nota') : undefined;
    const result = await mutate(() => {
      const check = state.checks.find((item) => item.id === id);
      if (!check) throw new HttpError(404, 'Verificação não encontrada.');
      const doc = findDoc(check.docId);
      if (!doc) throw new HttpError(404, 'Documento da verificação não encontrado.');
      if (doc.active === false) throw new HttpError(409, 'Documento inativo: reative para editar verificações.');
      const previous = check.status;
      const previousNote = check.note || '';
      if (body.status != null) check.status = body.status;
      if (body.attachments !== undefined) {
        const itemDoc = findDoc(check.docId);
        const ids = [...new Set(resolvedAttachments.map(String))];
        for (const attId of ids) {
          const child = findDoc(attId);
          if (!child) throw new HttpError(404, `Documento de evidência não encontrado (${attId}).`);
          if (child.itemId !== itemDoc.id) {
            throw new HttpError(400, 'Uma evidência não pertence ao item deste processo.');
          }
        }
        check.attachments = ids;
      }
      if (note !== undefined) check.note = note;
      check.updatedAt = now();
      const actor = requestContext.getStore()?.actor;
      if (actor) check.authorId = actor.id;
      // Anexos não alteram a regra de revisão por enquanto (só status e nota).
      const contentChanged = previous !== check.status || (note !== undefined && note !== previousNote);
      // Revisão: verificação feita pelo revisor é auto-aprovada; alteração do
      // analista em check aprovado/sinalizado devolve o check para a revisão.
      if (check.status !== 'pending') {
        if (actor?.role === 'reviewer') {
          if (contentChanged || check.review?.status !== 'approved') {
            setReview(check, 'approved', actor, { auto: true });
          }
        } else if (contentChanged && (check.review?.status === 'approved' || check.review?.status === 'flagged')) {
          setReview(check, 'pending', actor, {});
        }
      } else if (check.review?.status !== 'pending') {
        setReview(check, 'pending', actor, {});
      }
      state.meta.lastDocByProcess[doc.processId] = check.docId;
      state.meta.lastCheckId = check.id;
      const criterion = state.criteria.find((item) => item.id === check.criterionId);
      if (body.status != null && previous !== check.status) {
        const statusProcess = findProcess(doc.processId);
        const customLabels = (statusProcess?.customStatuses || []).reduce((acc, item) => {
          acc[item.id] = item.label;
          return acc;
        }, {});
        const statusLabels = {
          ok: 'Conforme',
          nc: 'Não conforme',
          obs: 'Observação',
          pending: 'Verificação reaberta',
          ...customLabels,
        };
        log(`${statusLabels[check.status] || check.status}: ${doc.name} — ${criterion?.label || 'critério'}`, {
          processId: doc.processId,
        });
      }
      return {
        rev: state.rev,
        check: { ...check },
        docReview: docReview(doc),
        activity: scopedActivity(doc.processId, 40),
      };
    });
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/review/approve' && method === 'POST') {
    const body = await readJson(req);
    const doc = findDoc(String(body.docId || ''));
    if (!doc) throw new HttpError(404, 'Documento não encontrado.');
    const actor = requireReviewer(requestContext.getStore()?.actor);
    const message = optionalText(body.message, 2000, 'mensagem da aprovação');
    const result = await mutate(() => {
      if (doc.active === false) {
        throw new HttpError(409, 'Documento inativo: a dispensa tem fluxo próprio de revisão.');
      }
      const checks = state.checks.filter((check) => check.docId === doc.id);
      const done = checks.filter((check) => check.status !== 'pending');
      if (!checks.length) throw new HttpError(409, 'Documento sem verificações para revisar.');
      if (done.length < checks.length) {
        throw new HttpError(409, 'Ainda há verificações pendentes: o documento não está pronto para revisão.');
      }
      const flagged = done.filter((check) => check.review?.status === 'flagged');
      if (flagged.length) {
        throw new HttpError(
          409,
          'Há critérios sinalizados: o analista precisa corrigir e devolver o documento à revisão antes da aprovação.'
        );
      }
      done.forEach((check) => setReview(check, 'approved', actor, { note: message }));

      // A correção pendente vira o arquivo atual; o anterior vai para o histórico
      // de versões. O arquivo antigo nunca é apagado — fica disponível para
      // comparação a qualquer tempo.
      const reopened = doc.reopen ? doc.reopen.byName || 'revisor' : null;
      let promoted = null;
      let changeNote = '';
      if (doc.correction) {
        const correction = doc.correction;
        changeNote = changeNoteOf(correction);
        const previous = normalizeStoredFile({
          stored: doc.stored,
          name: doc.name,
          mime: doc.mime,
          size: doc.size,
          addedAt: doc.addedAt,
        });
        if (previous) {
          // O relato de quem corrigiu fica no registro da versão substituída:
          // "o que mudou da v1 para a v2" continua legível no histórico.
          const registro = {
            ...previous,
            replacedAt: now(),
            replacedBy: actor.id,
            replacedByName: actor.name,
          };
          if (changeNote) registro.changeNote = changeNote;
          doc.versions = array(doc.versions).concat([registro]);
          promoted = array(doc.versions).length + 1;
        }
        doc.stored = correction.stored;
        doc.name = correction.name;
        doc.mime = correction.mime;
        doc.size = correction.size;
        doc.correction = null;
      }
      doc.reopen = null;

      const parts = ['Documento aprovado'];
      if (reopened) parts.push(`revisão reaberta por ${reopened} aprovada`);
      if (promoted) parts.push(`correção v${promoted} promovida e versão anterior arquivada`);
      if (changeNote) parts.push(`o que mudou: “${changeNote}”`);
      log(`${parts.join(' — ')}${message ? `: “${message}”` : ''}: ${doc.name}`, {
        processId: doc.processId,
      });
      return {
        rev: state.rev,
        state: scopedState(doc.processId),
        review: docReview(doc),
        activity: scopedActivity(doc.processId, 40),
      };
    });
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/review/reopen' && method === 'POST') {
    const body = await readJson(req);
    const doc = findDoc(String(body.docId || ''));
    if (!doc) throw new HttpError(404, 'Documento não encontrado.');
    const actor = requireReviewer(requestContext.getStore()?.actor);
    const reason = text(body.reason, 1000, 'motivo da reabertura');
    const result = await mutate(() => {
      if (doc.active === false) throw new HttpError(409, 'Documento inativo: reative antes de reabrir a revisão.');
      const review = docReview(doc);
      if (review.status !== 'approved') {
        throw new HttpError(409, 'Só é possível reabrir a revisão de um documento aprovado.');
      }
      doc.reopen = { at: now(), by: actor.id, byName: actor.name, reason };
      state.checks
        .filter((check) => check.docId === doc.id && check.status !== 'pending')
        .forEach((check) => setReview(check, 'pending', actor, { note: `Reaberto: ${reason}` }));
      log(`Revisão reaberta por ${actor.name} — motivo: ${reason}`, { processId: doc.processId });
      return {
        rev: state.rev,
        state: scopedState(doc.processId),
        review: docReview(doc),
        activity: scopedActivity(doc.processId, 40),
      };
    });
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/review/flag' && method === 'POST') {
    const body = await readJson(req);
    const doc = findDoc(String(body.docId || ''));
    if (!doc) throw new HttpError(404, 'Documento não encontrado.');
    const actor = requireReviewer(requestContext.getStore()?.actor);
    const check = state.checks.find((item) => item.id === String(body.checkId || ''));
    if (!check || check.docId !== doc.id) {
      throw new HttpError(404, 'Verificação não encontrada neste documento.');
    }
    const message = text(body.message, 2000, 'mensagem da sinalização');
    const result = await mutate(() => {
      if (doc.active === false) throw new HttpError(409, 'Documento inativo: não há o que sinalizar.');
      if (check.status === 'pending') {
        throw new HttpError(409, 'Só é possível sinalizar verificações já avaliadas.');
      }
      if (body.checkVersion && check.updatedAt && body.checkVersion !== check.updatedAt) {
        throw new HttpError(409, 'A verificação mudou desde que você abriu o documento. Recarregue e revise de novo.');
      }
      state.checks
        .filter((item) => item.docId === doc.id && item.id !== check.id)
        .filter((item) => item.status !== 'pending' && item.review?.status !== 'flagged')
        .forEach((item) => {
          if (item.review?.status !== 'approved') setReview(item, 'approved', actor, { auto: true });
        });
      setReview(check, 'flagged', actor, { note: message });
      const criterion = state.criteria.find((item) => item.id === check.criterionId);
      log(`Critério sinalizado (${criterion?.label || 'critério'}): ${message}`, { processId: doc.processId });
      return {
        rev: state.rev,
        state: scopedState(doc.processId),
        review: docReview(doc),
        activity: scopedActivity(doc.processId, 40),
      };
    });
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/presence' && method === 'POST') {
    const body = await readJson(req);
    const actor = requestContext.getStore()?.actor;
    const processId = processFromRequest(req);
    if (!actor || !processId) return sendJson(res, 200, { present: [] });
    const requested = body.docId ? String(body.docId) : null;
    const doc = requested ? findDoc(requested) : null;
    const docId = doc && doc.processId === processId ? doc.id : null;
    if (docId) {
      presence.set(`${processId}:${actor.id}`, {
        processId,
        actorId: actor.id,
        actorName: actor.name,
        docId,
        at: Date.now(),
      });
    } else {
      presence.delete(`${processId}:${actor.id}`);
    }
    return sendJson(res, 200, { present: presenceFor(processId, actor.id) });
  }

  if (pathname === '/api/meta' && method === 'POST') {
    const body = await readJson(req);
    const process = requireProcess(body.processId);
    const result = await mutate(() => {
      if (body.lastDocId !== undefined) {
        const id = body.lastDocId == null ? null : String(body.lastDocId);
        const doc = id ? findDoc(id) : null;
        if (doc && doc.processId === process.id) state.meta.lastDocByProcess[process.id] = id;
        else delete state.meta.lastDocByProcess[process.id];
      }
      return { rev: state.rev, state: scopedState(process.id) };
    });
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/export' && method === 'GET') {
    const process = processFromRequest(req);
    const payload = process
      ? {
          schemaVersion: 2,
          exportedAt: now(),
          processId: process,
          state,
        }
      : state;
    const body = JSON.stringify(payload, null, 2);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="scad-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    });
    return res.end(body);
  }

  if (pathname === '/api/import' && method === 'POST') {
    const body = await readJson(req);
    const incoming = body.state?.state || body.state || body;
    if (!incoming || typeof incoming !== 'object') throw new HttpError(400, 'Backup inválido.');
    const result = await mutate(() => {
      state = incoming.schemaVersion >= 2 ? normalizeState(incoming) : migrateV1(incoming);
      state.rev = (Number(incoming.rev) || 1) + 1;
      state.updatedAt = now();
      log('Backup restaurado', { processId: null });
      return { rev: state.rev, state: scopedState(null) };
    });
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/reset' && method === 'POST') {
    const body = await readJson(req);
    if (body.confirm !== true) throw new HttpError(400, 'Confirmação ausente.');
    const result = await mutate(() => {
      const profiles = state.profiles;
      state = emptyState();
      state.profiles = profiles;
      state.rev = 1;
      log('Dados reiniciados', { processId: null });
      return { rev: state.rev, state: scopedState(null) };
    });
    try {
      const entries = await fs.readdir(FILES_DIR);
      await Promise.all(entries.map((entry) => fs.rm(path.join(FILES_DIR, entry), { force: true })));
    } catch {
      /* pasta vazia */
    }
    try {
      const derivadas = await fs.readdir(DERIVED_DIR);
      await Promise.all(derivadas.map((entry) => fs.rm(path.join(DERIVED_DIR, entry), { force: true })));
    } catch {
      /* pasta vazia */
    }
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/preview/derive' && method === 'POST') {
    const body = await readJson(req);
    const stored = typeof body.stored === 'string' ? body.stored.trim() : '';
    if (!stored) throw new HttpError(400, 'Arquivo ausente.');
    if (!fileOwner(stored)) throw new HttpError(404, 'Arquivo não encontrado.');
    if (!/\.docx$/i.test(stored)) {
      return sendJson(res, 200, { converted: false, reason: 'só converto .docx', url: null });
    }
    const resultado = await derivedFor(stored);
    return sendJson(res, 200, {
      converted: Boolean(resultado.ok),
      cached: Boolean(resultado.cached),
      figures: resultado.figuras ?? null,
      reason: resultado.reason || null,
      url: resultado.ok ? `/derived/${encodeURIComponent(stored)}` : null,
    });
  }

  /* ---------------------------------------- módulo gestão de terceiros */

  if (pathname === '/api/validity/state' && method === 'GET') {
    return sendJson(
      res,
      200,
      validityState(url.searchParams.get('processId') || null, url.searchParams.get('companyId') || null)
    );
  }

  if (pathname === '/api/validity/processes' && method === 'POST') {
    const body = await readJson(req);
    const name = text(body.name, 160, 'nome do processo');
    const result = await mutate(() => {
      const v = validity();
      if (v.processes.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpError(409, 'Já existe um processo com esse nome.');
      }
      const processo = {
        id: uid('vpr'),
        kind: 'validade',
        name,
        description: optionalText(body.description, 1000, 'descrição'),
        limites: normalizeLimites(body.limites),
        createdAt: now(),
        updatedAt: now(),
      };
      v.processes.push(processo);
      log(`Processo de validade criado: ${name}`, { processId: null });
      return { rev: state.rev, state: validityState(processo.id), process: processo };
    });
    return sendJson(res, 201, result);
  }

  const validityProcessMatch = pathname.match(/^\/api\/validity\/processes\/([^/]+)$/);
  if (validityProcessMatch) {
    const id = decodeURIComponent(validityProcessMatch[1]);
    if (method === 'PATCH') {
      const body = await readJson(req);
      const result = await mutate(() => {
        const v = validity();
        const processo = requireValidityProcess(id);
        if (body.name != null) {
          const name = text(body.name, 160, 'nome do processo');
          if (v.processes.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
            throw new HttpError(409, 'Já existe um processo com esse nome.');
          }
          processo.name = name;
        }
        if (body.description != null) processo.description = optionalText(body.description, 1000, 'descrição');
        if (body.limites != null) processo.limites = normalizeLimites(body.limites);
        processo.updatedAt = now();
        return { rev: state.rev, state: validityState(id), process: processo };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const arquivos = [];
      const result = await mutate(() => {
        const v = validity();
        requireValidityProcess(id);
        const ids = new Set(v.companies.filter((item) => item.processId === id).map((item) => item.id));
        for (const doc of v.docs.filter((item) => ids.has(item.companyId))) {
          if (doc.file?.stored) arquivos.push(doc.file.stored);
        }
        v.docs = v.docs.filter((doc) => !ids.has(doc.companyId));
        v.companies = v.companies.filter((company) => company.processId !== id);
        v.processes = v.processes.filter((item) => item.id !== id);
        return { rev: state.rev, state: validityState(null) };
      });
      for (const stored of arquivos) {
        fs.rm(path.join(FILES_DIR, stored), { force: true }).catch(() => {});
      }
      return sendJson(res, 200, result);
    }
  }

  if (pathname === '/api/validity/requirements' && method === 'POST') {
    const body = await readJson(req);
    const label = text(body.label, 160, 'requisito');
    const result = await mutate(() => {
      const v = validity();
      if (v.requirements.some((item) => item.label.toLowerCase() === label.toLowerCase())) {
        throw new HttpError(409, 'Já existe um requisito com esse nome.');
      }
      const requirement = {
        id: uid('req'),
        label,
        hint: optionalText(body.hint, 400, 'orientação'),
        validityMonths: meses(body.validityMonths),
        validityDays: dias(body.validityDays),
        retentionMonths: meses(body.retentionMonths),
        order: v.requirements.length,
        createdAt: now(),
      };
      v.requirements.push(requirement);
      return { rev: state.rev, state: validityState(null), requirement };
    });
    return sendJson(res, 201, result);
  }

  const validityRequirementMatch = pathname.match(/^\/api\/validity\/requirements\/([^/]+)$/);
  if (validityRequirementMatch) {
    const id = decodeURIComponent(validityRequirementMatch[1]);
    if (method === 'PATCH') {
      const body = await readJson(req);
      const result = await mutate(() => {
        const requirement = validity().requirements.find((item) => item.id === id);
        if (!requirement) throw new HttpError(404, 'Requisito não encontrado.');
        if (body.label != null) requirement.label = text(body.label, 160, 'requisito');
        if (body.hint != null) requirement.hint = optionalText(body.hint, 400, 'orientação');
        if (body.validityMonths !== undefined) requirement.validityMonths = meses(body.validityMonths);
        if (body.validityDays !== undefined) requirement.validityDays = dias(body.validityDays);
        if (body.retentionMonths !== undefined) requirement.retentionMonths = meses(body.retentionMonths);
        return { rev: state.rev, state: validityState(null), requirement };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const result = await mutate(() => {
        const v = validity();
        if (!v.requirements.some((item) => item.id === id)) throw new HttpError(404, 'Requisito não encontrado.');
        const emUso =
          v.companies.some((company) => company.requirementIds.includes(id)) ||
          v.docs.some((doc) => doc.requirementId === id);
        if (emUso) {
          throw new HttpError(409, 'Este requisito está em uso por empresas ou documentos. Remova dos dois antes de excluir.');
        }
        v.requirements = v.requirements.filter((item) => item.id !== id);
        return { rev: state.rev, state: validityState(null) };
      });
      return sendJson(res, 200, result);
    }
  }

  if (pathname === '/api/validity/companies' && method === 'POST') {
    const body = await readJson(req);
    const name = text(body.name, 160, 'nome da empresa');
    const processId = requireValidityProcess(String(body.processId || '')).id;
    const result = await mutate(() => {
      const v = validity();
      if (v.companies.some((company) => company.processId === processId && company.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpError(409, 'Já existe uma empresa com esse nome neste processo.');
      }
      const validos = new Set(v.requirements.map((item) => item.id));
      const company = {
        id: uid('emp'),
        processId,
        name,
        cnpj: optionalText(body.cnpj, 24, 'CNPJ'),
        contactName: optionalText(body.contactName, 120, 'contato'),
        contactEmail: optionalText(body.contactEmail, 160, 'e-mail de contato'),
        contactPhone: optionalText(body.contactPhone, 40, 'telefone'),
        notes: optionalText(body.notes, 1000, 'observações'),
        requirementIds: array(body.requirementIds).map(String).filter((id) => validos.has(id)),
        createdAt: now(),
        updatedAt: now(),
      };
      v.companies.push(company);
      log(`Empresa cadastrada na gestão de terceiros: ${name}`, { processId: null });
      return { rev: state.rev, state: validityState(processId, company.id), company };
    });
    return sendJson(res, 201, result);
  }

  const validityCompanyCopyMatch = pathname.match(/^\/api\/validity\/companies\/([^/]+)\/copy-requirements$/);
  if (validityCompanyCopyMatch && method === 'POST') {
    const id = decodeURIComponent(validityCompanyCopyMatch[1]);
    const body = await readJson(req);
    const result = await mutate(() => {
      const company = requireValidityCompany(id);
      const origem = requireValidityCompany(String(body.fromCompanyId || ''));
      company.requirementIds = array(origem.requirementIds).map(String);
      company.updatedAt = now();
      return { rev: state.rev, state: validityState(company.processId, company.id), company };
    });
    return sendJson(res, 200, result);
  }

  const validityCompanyMatch = pathname.match(/^\/api\/validity\/companies\/([^/]+)$/);
  if (validityCompanyMatch) {
    const id = decodeURIComponent(validityCompanyMatch[1]);
    if (method === 'PATCH') {
      const body = await readJson(req);
      const result = await mutate(() => {
        const v = validity();
        const company = requireValidityCompany(id);
        if (body.name != null) {
          const name = text(body.name, 160, 'nome da empresa');
          if (
            v.companies.some(
              (item) =>
                item.id !== id &&
                item.processId === company.processId &&
                item.name.toLowerCase() === name.toLowerCase()
            )
          ) {
            throw new HttpError(409, 'Já existe uma empresa com esse nome neste processo.');
          }
          company.name = name;
        }
        if (body.cnpj != null) company.cnpj = optionalText(body.cnpj, 24, 'CNPJ');
        if (body.contactName != null) company.contactName = optionalText(body.contactName, 120, 'contato');
        if (body.contactEmail != null) company.contactEmail = optionalText(body.contactEmail, 160, 'e-mail de contato');
        if (body.contactPhone != null) company.contactPhone = optionalText(body.contactPhone, 40, 'telefone');
        if (body.notes != null) company.notes = optionalText(body.notes, 1000, 'observações');
        if (body.requirementIds != null) {
          const validos = new Set(v.requirements.map((item) => item.id));
          company.requirementIds = array(body.requirementIds).map(String).filter((rid) => validos.has(rid));
        }
        company.updatedAt = now();
        return { rev: state.rev, state: validityState(company.processId, company.id), company };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const arquivos = [];
      const result = await mutate(() => {
        const v = validity();
        const empresa = requireValidityCompany(id);
        const processo = empresa.processId;
        for (const doc of v.docs.filter((item) => item.companyId === id)) {
          if (doc.file?.stored) arquivos.push(doc.file.stored);
        }
        v.docs = v.docs.filter((doc) => doc.companyId !== id);
        v.companies = v.companies.filter((company) => company.id !== id);
        return { rev: state.rev, state: validityState(processo) };
      });
      for (const stored of arquivos) {
        fs.rm(path.join(FILES_DIR, stored), { force: true }).catch(() => {});
      }
      return sendJson(res, 200, result);
    }
  }

  if (pathname === '/api/validity/docs' && method === 'POST') {
    const body = await readJson(req);
    const actor = actorFrom(req);
    const company = requireValidityCompany(String(body.companyId || ''));
    const name = text(body.name, 220, 'nome do documento');
    const requirementId =
      body.requirementId && validity().requirements.some((item) => item.id === body.requirementId)
        ? String(body.requirementId)
        : null;
    // Periodicidade que o documento herda do requisito quando o campo vem em
    // branco (rodada 6) — antes esse padrão era engolido pelo `null` do form.
    const padrao = padraoDoRequisito(requirementId);
    const doc = {
      id: uid('vdc'),
      companyId: company.id,
      requirementId,
      name,
      responsible: optionalText(body.responsible, 120, 'responsável'),
      file: null,
      hasValidity: body.hasValidity !== false,
      validade: dataDigitada(body.validade, 'validade'),
      atualizacaoMeses: naoInformado(body.atualizacaoMeses) ? padrao.atualizacaoMeses : meses(body.atualizacaoMeses),
      atualizacaoDias: naoInformado(body.atualizacaoDias) ? padrao.atualizacaoDias : dias(body.atualizacaoDias),
      retencaoMeses: naoInformado(body.retencaoMeses) ? padrao.retencaoMeses : meses(body.retencaoMeses),
      statusRenovacao: 'vigente',
      cobradoEm: null,
      charges: [],
      events: [],
      createdAt: now(),
      updatedAt: now(),
    };
    registrarEvento(doc, actor, 'criacao', { note: 'Documento cadastrado' });
    const result = await mutate(() => {
      validity().docs.push(doc);
      return { rev: state.rev, state: validityState(company.processId, company.id), document: decorarValidityDoc(doc, { completo: true }) };
    });
    return sendJson(res, 201, result);
  }

  const validityDocFileMatch = pathname.match(/^\/api\/validity\/docs\/([^/]+)\/file$/);
  if (validityDocFileMatch && method === 'POST') {
    const id = decodeURIComponent(validityDocFileMatch[1]);
    const body = await readJson(req);
    const actor = actorFrom(req);
    const doc = requireValidityDoc(id);
    const arquivo = await gravarArquivoValidity(body, actor);
    const result = await mutate(() => {
      const anterior = doc.file?.name || null;
      doc.file = arquivo;
      doc.updatedAt = now();
      registrarEvento(doc, actor, 'anexo', {
        campo: 'arquivo',
        de: anterior,
        para: arquivo.name,
        note: anterior ? 'Arquivo substituído' : 'Arquivo anexado',
      });
      return { rev: state.rev, state: validityState(processoDaEmpresa(doc.companyId), doc.companyId), document: decorarValidityDoc(doc, { completo: true }) };
    });
    return sendJson(res, 200, result);
  }

  /**
   * Prévia da cobrança (rodada 9): o mesmo texto do e-mail, para a gaveta montar
   * o e-mail **ou** o WhatsApp sem registrar nada ainda. O registro acontece no
   * POST abaixo, quando o operador escolhe por onde mandar.
   */
  const validityDocChargePreviewMatch = pathname.match(/^\/api\/validity\/docs\/([^/]+)\/charge-preview$/);
  if (validityDocChargePreviewMatch && method === 'GET') {
    const id = decodeURIComponent(validityDocChargePreviewMatch[1]);
    const doc = requireValidityDoc(id);
    const company = requireValidityCompany(doc.companyId);
    return sendJson(res, 200, { email: validityCobranca(company, [decorarValidityDoc(doc)]) });
  }

  const validityDocChargeMatch = pathname.match(/^\/api\/validity\/docs\/([^/]+)\/charge$/);
  if (validityDocChargeMatch && method === 'POST') {
    const id = decodeURIComponent(validityDocChargeMatch[1]);
    const actor = actorFrom(req);
    const doc = requireValidityDoc(id);
    // Por onde a cobrança sai. Sem o cabeçalho é e-mail — o caminho de sempre.
    const channel = req.headers['x-scad-charge-channel'] === 'whatsapp' ? 'whatsapp' : 'email';
    const result = await mutate(() => {
      const company = requireValidityCompany(doc.companyId);
      const email = validityCobranca(company, [decorarValidityDoc(doc)]);
      const padrao = channel === 'whatsapp' ? email.phone : email.to;
      const to = optionalText(req.headers['x-scad-charge-to'], 200, 'destinatário') || padrao;
      doc.statusRenovacao = 'em_cobranca';
      doc.cobradoEm = now();
      doc.charges.unshift({ at: now(), by: actor?.id || null, byName: actor?.name || null, to, subject: email.subject, channel });
      doc.charges = doc.charges.slice(0, 60);
      doc.updatedAt = now();
      const comoFoi = channel === 'whatsapp' ? 'por WhatsApp' : 'por e-mail';
      registrarEvento(doc, actor, 'cobranca', { campo: 'status', de: 'vigente', para: 'em_cobranca', note: to ? `Cobrança ${comoFoi} para ${to}` : 'Cobrança registrada' });
      return {
        rev: state.rev,
        state: validityState(processoDaEmpresa(doc.companyId), doc.companyId),
        document: decorarValidityDoc(doc, { completo: true }),
        email: { ...email, to, channel },
      };
    });
    return sendJson(res, 200, result);
  }

  const validityDocRenewMatch = pathname.match(/^\/api\/validity\/docs\/([^/]+)\/renew$/);
  if (validityDocRenewMatch && method === 'POST') {
    const id = decodeURIComponent(validityDocRenewMatch[1]);
    const body = await readJson(req);
    const actor = actorFrom(req);
    const doc = requireValidityDoc(id);
    const nova = dataDigitada(body.validade, 'nova validade');
    if (!nova) throw new HttpError(400, 'Informe a nova validade.');
    /* Regra do módulo: renovação só se concretiza com o documento atualizado. */
    if (typeof body.data !== 'string' || !body.data) {
      throw new HttpError(409, 'Anexe o documento atualizado para concluir a renovação.');
    }
    const arquivo = await gravarArquivoValidity(body, actor);
    const result = await mutate(() => {
      const anterior = doc.validade;
      const arquivoAnterior = doc.file?.stored || null;
      doc.file = arquivo;
      doc.validade = nova;
      doc.statusRenovacao = 'vigente';
      doc.cobradoEm = null;
      doc.updatedAt = now();
      registrarEvento(doc, actor, 'renovacao', {
        campo: 'validade',
        de: anterior,
        para: nova,
        note: arquivoAnterior ? `Documento anterior: ${arquivoAnterior}` : 'Renovação com anexo',
      });
      return { rev: state.rev, state: validityState(processoDaEmpresa(doc.companyId), doc.companyId), document: decorarValidityDoc(doc, { completo: true }) };
    });
    return sendJson(res, 200, result);
  }

  const validityDocMatch = pathname.match(/^\/api\/validity\/docs\/([^/]+)$/);
  if (validityDocMatch) {
    const id = decodeURIComponent(validityDocMatch[1]);
    if (method === 'GET') {
      const doc = requireValidityDoc(id);
      const company = validity().companies.find((item) => item.id === doc.companyId) || null;
      const requirement = validity().requirements.find((item) => item.id === doc.requirementId) || null;
      return sendJson(res, 200, { rev: state.rev, document: decorarValidityDoc(doc, { completo: true }), company, requirement });
    }
    if (method === 'PATCH') {
      const body = await readJson(req);
      const actor = actorFrom(req);
      const result = await mutate(() => {
        const v = validity();
        const doc = requireValidityDoc(id);
        if (body.name != null) {
          const nome = text(body.name, 220, 'nome do documento');
          registrarEvento(doc, actor, 'edicao', { campo: 'nome', de: doc.name, para: nome });
          doc.name = nome;
        }
        if (body.responsible != null) {
          const responsavel = optionalText(body.responsible, 120, 'responsável');
          if (responsavel !== doc.responsible) {
            registrarEvento(doc, actor, 'edicao', { campo: 'responsável', de: doc.responsible, para: responsavel });
          }
          doc.responsible = responsavel;
        }
        if (body.requirementId !== undefined) {
          doc.requirementId = v.requirements.some((item) => item.id === body.requirementId) ? String(body.requirementId) : null;
        }
        if (body.hasValidity !== undefined) doc.hasValidity = body.hasValidity !== false;
        if (body.validade !== undefined) {
          const nova = dataDigitada(body.validade, 'validade');
          if (doc.statusRenovacao === 'em_cobranca' && nova !== doc.validade) {
            throw new HttpError(409, 'Documento em cobrança: a nova validade só entra com o anexo do documento atualizado (use "Renovar").');
          }
          if (nova !== doc.validade) {
            registrarEvento(doc, actor, 'edicao', { campo: 'validade', de: doc.validade, para: nova });
          }
          doc.validade = nova;
        }
        // Campo em branco = "usa o padrão do requisito" (rodada 6): o formulário
        // já vem preenchido, então limpar o campo é pedir o padrão de volta.
        const padrao = padraoDoRequisito(doc.requirementId);
        if (body.atualizacaoMeses !== undefined) {
          doc.atualizacaoMeses = naoInformado(body.atualizacaoMeses) ? padrao.atualizacaoMeses : meses(body.atualizacaoMeses);
        }
        if (body.atualizacaoDias !== undefined) {
          doc.atualizacaoDias = naoInformado(body.atualizacaoDias) ? padrao.atualizacaoDias : dias(body.atualizacaoDias);
        }
        if (body.retencaoMeses !== undefined) {
          doc.retencaoMeses = naoInformado(body.retencaoMeses) ? padrao.retencaoMeses : meses(body.retencaoMeses);
        }
        doc.updatedAt = now();
        return { rev: state.rev, state: validityState(processoDaEmpresa(doc.companyId), doc.companyId), document: decorarValidityDoc(doc, { completo: true }) };
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      let arquivo = null;
      let companyId = null;
      const result = await mutate(() => {
        const v = validity();
        const doc = requireValidityDoc(id);
        companyId = doc.companyId;
        arquivo = doc.file?.stored || null;
        v.docs = v.docs.filter((item) => item.id !== id);
        return { rev: state.rev, state: validityState(processoDaEmpresa(companyId), companyId) };
      });
      if (arquivo) fs.rm(path.join(FILES_DIR, arquivo), { force: true }).catch(() => {});
      return sendJson(res, 200, result);
    }
  }

  throw new HttpError(404, 'Rota de API não encontrada.');
}

/* --------------------------------------------------------------- arquivos */

/**
 * Encontra o arquivo pedido em qualquer lugar do documento: arquivo atual,
 * correção pendente ou versão arquivada (o arquivo antigo continua servível).
 */
function fileOwner(stored) {
  for (const doc of state.documents) {
    if (doc.stored === stored) return { doc, file: doc };
    if (doc.correction?.stored === stored) return { doc, file: doc.correction };
    const version = array(doc.versions).find((item) => item.stored === stored);
    if (version) return { doc, file: version };
  }
  /* Arquivos do módulo de validade usam a mesma pasta e o mesmo /files/. */
  for (const doc of validity().docs) {
    if (doc.file?.stored === stored) return { doc, file: doc.file };
  }
  return null;
}

async function serveFile(req, res, stored) {
  const owner = fileOwner(stored);
  if (!owner) throw new HttpError(404, 'Arquivo não encontrado.');
  const file = owner.file;
  const full = path.join(FILES_DIR, stored);
  let stat;
  try {
    stat = await fs.stat(full);
  } catch {
    throw new HttpError(404, 'Arquivo não encontrado no disco.');
  }
  const mime = file.mime || FILE_MIME[stored.split('.').pop().toLowerCase()] || 'application/octet-stream';
  const download = new URL(req.url, 'http://localhost').searchParams.get('download') === '1';
  const INLINE_MIME = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/heic',
    'text/plain; charset=utf-8',
  ]);
  const inline = !download && INLINE_MIME.has(mime);
  const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name || stored)}`;
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      let start = match[1] ? Number(match[1]) : 0;
      let end = match[2] ? Number(match[2]) : stat.size - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        return res.end();
      }
      end = Math.min(end, stat.size - 1);
      res.writeHead(206, {
        'Content-Type': mime,
        'Content-Length': end - start + 1,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Disposition': disposition,
        'Cache-Control': 'private, max-age=3600',
      });
      return createReadStream(full, { start, end }).pipe(res);
    }
  }

  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': disposition,
    'Cache-Control': 'private, max-age=3600',
  });
  createReadStream(full).pipe(res);
}

/* ------------------------------------------------- desenho do Visio (EMF) */

/**
 * Fluxograma colado do Visio entra no .docx como EMF/WMF, formato que nenhum
 * navegador desenha. A prévia chama este pedido quando encontra uma dessas
 * figuras; aqui a cópia é preparada por `scripts/emf2png.ps1` (GDI+ do próprio
 * Windows) e guardada em data/derived. O arquivo original nunca é alterado.
 */
const conversionJobs = new Map();
/* Sobe quando a conversão muda: cópias antigas são refeitas. */
const DERIVED_VERSION = 2;
const DERIVED_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Descarta a cópia derivada de um arquivo (usado quando ele sai do banco). */
async function esquecerDerivado(stored) {
  await fs.rm(path.join(DERIVED_DIR, stored), { force: true }).catch(() => {});
  await fs.rm(path.join(DERIVED_DIR, `${stored}.json`), { force: true }).catch(() => {});
}

function converterDesenhos(origem, destino) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      return resolve({ ok: false, reason: 'a conversão só existe no Windows' });
    }
    const relatorio = `${destino}.relatorio.json`;
    let encerrado = false;
    let timer = null;
    const terminar = (resultado) => {
      if (encerrado) return;
      encerrado = true;
      if (timer) clearTimeout(timer);
      resolve(resultado);
    };
    let filho;
    try {
      // stdio 'ignore' de propósito: o relatório volta por arquivo, não por pipe.
      filho = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(ROOT, 'scripts', 'emf2png.ps1'),
          '-Origem',
          origem,
          '-Destino',
          destino,
          '-Relatorio',
          relatorio,
        ],
        { windowsHide: true, stdio: 'ignore' }
      );
    } catch (err) {
      return terminar({ ok: false, reason: `não consegui chamar o PowerShell (${err.message})` });
    }
    timer = setTimeout(() => {
      try {
        filho.kill();
      } catch {
        /* já saiu */
      }
      terminar({ ok: false, reason: 'a conversão demorou demais' });
    }, 45000);
    filho.on('error', (err) => terminar({ ok: false, reason: `PowerShell indisponível (${err.message})` }));
    filho.on('close', async (codigo) => {
      let info = null;
      try {
        info = JSON.parse(await fs.readFile(relatorio, 'utf8'));
      } catch {
        /* sem relatório */
      }
      await fs.rm(relatorio, { force: true }).catch(() => {});
      if (codigo === 0 && info) return terminar({ ok: true, figuras: info.figuras ?? null });
      if (codigo === 3) return terminar({ ok: false, reason: 'este documento não tem desenho para converter' });
      return terminar({ ok: false, reason: info?.erro || `a conversão falhou (código ${codigo})` });
    });
  });
}

/** Prepara (ou reaproveita) a cópia desenhável de um .docx. */
async function derivedFor(stored) {
  const origem = path.join(FILES_DIR, stored);
  const destino = path.join(DERIVED_DIR, stored);
  const marca = path.join(DERIVED_DIR, `${stored}.json`);
  let statOrigem;
  try {
    statOrigem = await fs.stat(origem);
  } catch {
    return { ok: false, reason: 'arquivo não está no disco' };
  }
  try {
    const statDestino = await fs.stat(destino);
    const info = JSON.parse(await fs.readFile(marca, 'utf8'));
    if (statDestino.mtimeMs >= statOrigem.mtimeMs && info?.version === DERIVED_VERSION) {
      return { ok: true, cached: true, figuras: info.figures ?? null };
    }
  } catch {
    /* ainda não existe (ou é de uma versão antiga da conversão): refaz */
  }
  if (conversionJobs.has(stored)) return conversionJobs.get(stored);
  const tarefa = (async () => {
    await fs.mkdir(DERIVED_DIR, { recursive: true });
    const resultado = await converterDesenhos(origem, destino);
    if (resultado.ok) {
      await fs
        .writeFile(
          marca,
          JSON.stringify({ version: DERIVED_VERSION, figures: resultado.figuras, at: now() }),
          'utf8'
        )
        .catch(() => {});
      console.log(`[scad] figura do Visio convertida para a prévia: ${stored}`);
    } else {
      console.warn(`[scad] prévia de ${stored} sem conversão: ${resultado.reason}`);
    }
    return resultado;
  })();
  conversionJobs.set(stored, tarefa);
  try {
    return await tarefa;
  } finally {
    conversionJobs.delete(stored);
  }
}

async function serveDerived(req, res, stored) {
  if (!fileOwner(stored)) throw new HttpError(404, 'Arquivo não encontrado.');
  const full = path.join(DERIVED_DIR, stored);
  let stat;
  try {
    stat = await fs.stat(full);
  } catch {
    throw new HttpError(404, 'Esta prévia ainda não foi preparada.');
  }
  res.writeHead(200, {
    'Content-Type': DERIVED_MIME,
    'Content-Length': stat.size,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(stored)}`,
    'Cache-Control': 'no-store',
  });
  createReadStream(full).pipe(res);
}

/* ---------------------------------------------------------------- estático */

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const full = path.resolve(PUBLIC_DIR, `.${rel}`);
  const relative = path.relative(PUBLIC_DIR, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new HttpError(403, 'Acesso negado.');
  try {
    const stat = await fs.stat(full);
    if (stat.isDirectory()) throw new HttpError(404, 'Não encontrado.');
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' ? 'no-store' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    return createReadStream(full).pipe(res);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (!path.extname(rel)) {
      const index = path.join(PUBLIC_DIR, 'index.html');
      const html = await fs.readFile(index);
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': html.length, 'Cache-Control': 'no-store' });
      return res.end(html);
    }
    throw new HttpError(404, 'Arquivo não encontrado.');
  }
}

/* ------------------------------------------------------------------ HTTP */

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  const actor = actorFrom(req);
  const processId = processFromRequest(req);
  requestContext.run({ actor, processId }, async () => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname, url);
      } else if (pathname.startsWith('/files/')) {
        await serveFile(req, res, pathname.slice('/files/'.length));
      } else if (pathname.startsWith('/derived/')) {
        await serveDerived(req, res, decodeURIComponent(pathname.slice('/derived/'.length)));
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        await serveStatic(req, res, pathname);
      } else {
        throw new HttpError(405, 'Método não permitido.');
      }
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error('[scad] erro:', err);
      if (res.headersSent) return res.end();
      sendJson(res, status, { error: err.message || 'Erro interno.' });
    }
  });
});

async function backupBeforeMigration(label) {
  try {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    const target = path.join(BACKUP_DIR, `db-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await fs.copyFile(DB_PATH, target);
    console.log(`[scad] backup pré-migração: ${target}`);
    const entries = (await fs.readdir(BACKUP_DIR)).filter((name) => name.endsWith('.json')).sort();
    while (entries.length > 8) {
      const old = entries.shift();
      await fs.rm(path.join(BACKUP_DIR, old), { force: true });
    }
  } catch (err) {
    console.error('[scad] não foi possível criar backup pré-migração:', err.message);
  }
}

async function boot() {
  await fs.mkdir(FILES_DIR, { recursive: true });
  await fs.mkdir(DERIVED_DIR, { recursive: true });
  let parsed = null;
  let readError = null;
  try {
    parsed = JSON.parse(await fs.readFile(DB_PATH, 'utf8'));
  } catch (err) {
    readError = err;
  }

  if (!parsed) {
    if (readError && readError.code !== 'ENOENT') {
      await backupBeforeMigration('corrupt');
    }
    state = emptyState();
    await persist();
  } else if ((parsed.schemaVersion || 1) < 2) {
    await backupBeforeMigration('v1');
    state = normalizeState(migrateV1(parsed));
    await persist();
    console.log('[scad] migração v1 → v2 concluída.');
  } else {
    state = normalizeState(parsed);
  }

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\nA porta ${PORT} já está em uso. Feche o outro SCAD ou rode: node server.mjs 4180\n`);
    } else {
      console.error('Falha no servidor:', err);
    }
    process.exit(1);
  });

  setInterval(prunePresence, 30000).unref();

  server.listen(PORT, HOST, () => {
    const lan = lanUrls();
    const line = '─'.repeat(58);
    console.log(`\n\x1b[38;5;110m${line}\x1b[0m`);
    console.log('  \x1b[1mSCAD\x1b[0m · Coleções e Processos');
    console.log(`  v${VERSION} · schema ${state.schemaVersion} · dados em ${DATA_DIR}`);
    console.log(`\x1b[38;5;110m${line}\x1b[0m`);
    console.log(`  Local   http://localhost:${PORT}`);
    for (const item of lan) console.log(`  iPad    ${item.url}   (mesma rede Wi-Fi)`);
    console.log(`\x1b[38;5;110m${line}\x1b[0m`);
    console.log('  Ctrl+C para encerrar.\n');

    if (process.argv.includes('--open') && process.platform === 'win32') {
      exec(`start "" "http://localhost:${PORT}"`, () => {});
    }
  });
}

process.on('SIGINT', async () => {
  await saveChain.catch(() => {});
  process.exit(0);
});

boot().catch((err) => {
  console.error('Falha ao iniciar o SCAD:', err);
  process.exit(1);
});
