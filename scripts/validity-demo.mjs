/**
 * Semeia o módulo de Gestão de Terceiros (revisão 2) com dados FICTÍCIOS.
 *
 *   node scripts/validity-demo.mjs                 (usa http://127.0.0.1:4188)
 *   SCAD_URL=http://127.0.0.1:4188 node scripts/validity-demo.mjs
 *
 * A porta padrão é a do dev de propósito: produção (4177) não entra aqui.
 *
 * O script limpa APENAS o módulo (processos de validade + vocabulário de
 * requisitos) e o semeia de novo. O fluxo documental — coleções, processos,
 * documentos e verificações — não é tocado em momento nenhum.
 */

const BASE = process.env.SCAD_URL || 'http://127.0.0.1:4188';
const ATOR = 'usr_terceiros';

async function api(method, caminho, corpo) {
  const res = await fetch(`${BASE}${caminho}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-SCAD-Actor': ATOR },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await res.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = { raw: texto };
  }
  return { status: res.status, ok: res.ok, dados };
}

const falhas = [];
const ok = (msg) => console.log(`  ✓ ${msg}`);
const problema = (msg) => {
  falhas.push(msg);
  console.error(`  ✗ ${msg}`);
};
function conferir(condicao, msg) {
  if (condicao) ok(msg);
  else problema(msg);
}

function iso(offsetDias) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * PDF mínimo porém VÁLIDO — com tabela `xref` e `startxref`.
 *
 * A versão anterior escrevia só os objetos e o trailer: sem `xref`/`startxref`
 * nenhum visualizador desenha o arquivo, e a gaveta de prévia do SCAD abria
 * em branco. O defeito era do DADO de teste, não do código da prévia.
 */
function pdfFalso(titulo) {
  const escapar = (s) => String(s).replace(/[\\()]/g, (c) => `\\${c}`);
  const linha1 = escapar(titulo).slice(0, 60);
  const linha2 = 'documento ficticio de demonstracao';
  const stream = `BT /F1 14 Tf 40 780 Td 18 TL (${linha1}) Tj T* (${linha2}) Tj ET`;
  const objetos = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    `<</Length ${Buffer.byteLength(stream, 'latin1')}>>\nstream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let pdf = '%PDF-1.4\n';
  const deslocamentos = [];
  objetos.forEach((corpo, indice) => {
    deslocamentos.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${indice + 1} 0 obj\n${corpo}\nendobj\n`;
  });
  const inicioXref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (const deslocamento of deslocamentos) {
    pdf += `${String(deslocamento).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<</Size ${objetos.length + 1}/Root 1 0 R>>\nstartxref\n${inicioXref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1').toString('base64');
}

/* ---------------------------------------------------------------- 0. porta */

const saude = await api('GET', '/api/health');
if (!saude.ok) {
  console.error(`Servidor não respondeu em ${BASE}. Suba o dev antes: node server.mjs 4188`);
  process.exit(1);
}
console.log(`SCAD dev em ${BASE} — versão ${saude.dados.version}\n`);

/* ------------------------------------------------------------ 1. limpeza */

console.log('1. Limpando o módulo (só o módulo)');
const antes = (await api('GET', '/api/validity/state')).dados;
for (const processo of antes.processes || []) {
  const res = await api('DELETE', `/api/validity/processes/${processo.id}`);
  if (!res.ok) problema(`apagar processo "${processo.name}": ${res.status}`);
}
for (const requisito of antes.requirements || []) {
  const res = await api('DELETE', `/api/validity/requirements/${requisito.id}`);
  if (!res.ok) problema(`apagar requisito "${requisito.label}": ${res.status}`);
}
const vazio = (await api('GET', '/api/validity/state')).dados;
conferir((vazio.processes || []).length === 0, 'módulo sem processos');
const doc = await api('GET', '/api/state');
conferir(
  (doc.dados.processes || []).length > 0,
  `fluxo documental preservado (${doc.dados.processes.length} processos de coleções intactos)`
);

/* ---------------------------------------------------------- 2. processos */

console.log('\n2. Processos de validade');
const processos = [
  { name: 'Controle de Validade — Contratos 2026', description: 'Documentação dos prestadores com contrato vigente.' },
  {
    name: 'Controle de Validade — Obra TIM 114',
    description: 'Frente de obra: terceiros mobilizados no canteiro.',
    // Régua própria: nesta frente o setor aperta os prazos (15/30/45 em vez de 30/60/90).
    limites: { emergencia: 15, urgencia: 30, atencao: 45 },
  },
];
const idProcesso = {};
for (const processo of processos) {
  const res = await api('POST', '/api/validity/processes', processo);
  if (!res.ok) {
    problema(`processo "${processo.name}": ${res.status} ${JSON.stringify(res.dados)}`);
    continue;
  }
  idProcesso[processo.name] = res.dados.process.id;
}
conferir(Object.keys(idProcesso).length === 2, `${Object.keys(idProcesso).length} processos criados`);
const P_A = idProcesso[processos[0].name];
const P_B = idProcesso[processos[1].name];

/* --------------------------------------------------------- 3. requisitos */

console.log('\n3. Vocabulário de requisitos documentais (do módulo, compartilhado)');
const requisitos = [
  { label: 'CND Municipal', hint: 'Certidão negativa de débitos municipais', validityMonths: 1, retentionMonths: 60 },
  { label: 'CND Estadual', hint: 'Certidão negativa estadual', validityMonths: 1, retentionMonths: 60 },
  { label: 'CND Federal', hint: 'Certidão negativa da Receita Federal', validityMonths: 1, retentionMonths: 60 },
  { label: 'CNDT', hint: 'Certidão negativa de débitos trabalhistas', validityMonths: 1, retentionMonths: 60 },
  { label: 'Alvará de Funcionamento', hint: 'Alvará do município', validityMonths: 12, retentionMonths: 60 },
  { label: 'AVCB', hint: 'Auto de Vistoria do Corpo de Bombeiros', validityMonths: 60, retentionMonths: 60 },
  { label: 'PCMSO', hint: 'Programa de Controle Médico de Saúde Ocupacional', validityMonths: 12, retentionMonths: 60 },
  { label: 'PGR', hint: 'Programa de Gerenciamento de Riscos', validityMonths: 24, retentionMonths: 60 },
  { label: 'Contrato Social', hint: 'Ato constitutivo e última alteração', retentionMonths: 60 },
  { label: 'ART', hint: 'Anotação de Responsabilidade Técnica', retentionMonths: 60 },
  { label: 'Ficha de EPI', hint: 'Ficha de entrega de equipamento de proteção', retentionMonths: 60 },
  { label: 'DDS — Diálogo Diário de Segurança', hint: 'Registro diário de segurança', validityDays: 1, retentionMonths: 60 },
];
const ids = {};
for (const requisito of requisitos) {
  const res = await api('POST', '/api/validity/requirements', requisito);
  if (!res.ok) {
    problema(`requisito "${requisito.label}": ${res.status} ${JSON.stringify(res.dados)}`);
    continue;
  }
  ids[requisito.label] = res.dados.requirement.id;
}
conferir(Object.keys(ids).length === requisitos.length, `${Object.keys(ids).length} requisitos no vocabulário`);

const completo = requisitos.map((r) => ids[r.label]).filter(Boolean);
const enxuto = [ids['CND Municipal'], ids['CND Federal'], ids['Contrato Social'], ids['ART']].filter(Boolean);

/* ----------------------------------------------------------- 4. empresas */

console.log('\n4. Empresas — cada uma dentro do seu processo');
const empresas = [
  { processId: P_A, name: 'Construtora Aurora Ltda', cnpj: '12.345.678/0001-90', contactName: 'Marina Prado', contactEmail: 'documentos@aurora.example.com', requirementIds: completo },
  { processId: P_A, name: 'Manutenção Vega ME', cnpj: '98.765.432/0001-10', contactName: 'Rogério Lima', contactEmail: 'financeiro@vega.example.com', requirementIds: completo.slice(0, 7) },
  { processId: P_A, name: 'Transportes Íris', cnpj: '45.678.912/0001-33', contactName: 'Cláudia Reis', contactEmail: 'claudia@iris.example.com', requirementIds: enxuto },
  { processId: P_B, name: 'Clean Prime Serviços', cnpj: '33.222.111/0001-44', contactName: 'Aline Souza', contactEmail: 'aline@cleanprime.example.com', requirementIds: [ids['Ficha de EPI'], ids['PCMSO'], ids['CNDT']].filter(Boolean) },
  { processId: P_B, name: 'Andaimes Central Ltda', cnpj: '55.444.333/0001-22', contactName: 'Paulo Menezes', contactEmail: 'contato@andaimes.example.com', requirementIds: [ids['CND Municipal'], ids['ART'], ids['AVCB']].filter(Boolean) },
];
const idEmpresa = {};
for (const empresa of empresas) {
  const res = await api('POST', '/api/validity/companies', empresa);
  if (!res.ok) {
    problema(`empresa "${empresa.name}": ${res.status} ${JSON.stringify(res.dados)}`);
    continue;
  }
  idEmpresa[empresa.name] = res.dados.company.id;
}
conferir(Object.keys(idEmpresa).length === empresas.length, `${Object.keys(idEmpresa).length} empresas cadastradas`);
conferir(
  empresas.every((e) => Boolean(e.processId)) && P_A !== P_B,
  'as empresas foram distribuídas entre os dois processos'
);

/* --------------------------------------------------------- 5. documentos */

console.log('\n5. Documentos com datas variadas');
const documentos = [
  { empresa: 'Construtora Aurora Ltda', requisito: 'CND Municipal', nome: 'CND Municipal — competência 10/2026', responsavel: 'Marina Prado', dias: -6, anexo: true },
  { empresa: 'Construtora Aurora Ltda', requisito: 'Alvará de Funcionamento', nome: 'Alvará de Funcionamento 2026', responsavel: 'Marina Prado', dias: 12, anexo: true },
  { empresa: 'Construtora Aurora Ltda', requisito: 'AVCB', nome: 'AVCB — renovação 2026', responsavel: 'Engenharia', dias: 45, anexo: true },
  { empresa: 'Construtora Aurora Ltda', requisito: 'PGR', nome: 'PGR 2026/2028', responsavel: 'Engenharia de Segurança', dias: 300, anexo: true },
  { empresa: 'Construtora Aurora Ltda', requisito: 'Contrato Social', nome: 'Contrato social consolidado', responsavel: 'Marina Prado', dias: null, anexo: true },
  { empresa: 'Construtora Aurora Ltda', requisito: 'ART', nome: 'ART da obra TIM-114', responsavel: 'Engenharia', dias: null, anexo: false },
  { empresa: 'Manutenção Vega ME', requisito: 'CND Federal', nome: 'CND Federal 10/2026', responsavel: 'Rogério Lima', dias: 58, anexo: true },
  { empresa: 'Manutenção Vega ME', requisito: 'PCMSO', nome: 'PCMSO 2026', responsavel: 'Rogério Lima', dias: 84, anexo: false },
  { empresa: 'Transportes Íris', requisito: 'CND Municipal', nome: 'CND Municipal 11/2026', responsavel: 'Cláudia Reis', dias: 26, anexo: true },
  { empresa: 'Clean Prime Serviços', requisito: 'CNDT', nome: 'CNDT 11/2026', responsavel: 'Aline Souza', dias: 19, anexo: true },
  { empresa: 'Clean Prime Serviços', requisito: 'Ficha de EPI', nome: 'Fichas de EPI — equipe 3', responsavel: 'Aline Souza', dias: null, anexo: false },
  { empresa: 'Andaimes Central Ltda', requisito: 'AVCB', nome: 'AVCB do galpão', responsavel: 'Paulo Menezes', dias: 400, anexo: true },
  { empresa: 'Andaimes Central Ltda', requisito: 'CND Municipal', nome: 'CND Municipal 09/2026', responsavel: 'Paulo Menezes', dias: -21, anexo: true },
  // Mesmo prazo (20 dias) em processos com réguas diferentes: no A é emergência (limite 30),
  // no B é urgência (limite 15). É a prova de que a régua é do processo.
  { empresa: 'Manutenção Vega ME', requisito: 'CND Estadual', nome: 'CND Estadual 11/2026', responsavel: 'Rogério Lima', dias: 20, anexo: true },
  { empresa: 'Andaimes Central Ltda', requisito: 'ART', nome: 'ART do andaime', responsavel: 'Paulo Menezes', dias: 20, anexo: true },
  // Periodicidade em dias (não cabe em meses).
  { empresa: 'Clean Prime Serviços', requisito: 'DDS — Diálogo Diário de Segurança', nome: 'DDS 25/11/2026', responsavel: 'Aline Souza', dias: 2, anexo: true, atualizacaoDias: 1 },
];
const idDocumento = {};
for (const item of documentos) {
  const companyId = idEmpresa[item.empresa];
  if (!companyId) continue;
  const res = await api('POST', '/api/validity/docs', {
    companyId,
    requirementId: ids[item.requisito] || null,
    name: item.nome,
    responsible: item.responsavel,
    validade: item.dias === null ? null : iso(item.dias),
    hasValidity: item.dias !== null,
    atualizacaoDias: item.atualizacaoDias ?? null,
  });
  if (!res.ok) {
    problema(`documento "${item.nome}": ${res.status} ${JSON.stringify(res.dados)}`);
    continue;
  }
  const id = res.dados.document.id;
  idDocumento[item.nome] = id;
  if (item.anexo) {
    const up = await api('POST', `/api/validity/docs/${id}/file`, {
      name: `${item.nome.replace(/[^\w\s-]/g, '').slice(0, 40)}.pdf`,
      data: pdfFalso(item.nome.slice(0, 40)),
    });
    if (!up.ok) problema(`anexo de "${item.nome}": ${up.status} ${JSON.stringify(up.dados)}`);
  }
}
conferir(Object.keys(idDocumento).length === documentos.length, `${Object.keys(idDocumento).length} documentos cadastrados`);

/* ------------------------------------------------ 6. cobrança e renovação */

console.log('\n6. Ciclo de cobrança e renovação (a regra mais importante)');
const alvo = idDocumento['CND Federal 10/2026'];
if (alvo) {
  const cobranca = await api('POST', `/api/validity/docs/${alvo}/charge`, {});
  conferir(
    // Rodada 6: o eixo do documento é `faixa`; cobrança é selo booleano.
    cobranca.ok && cobranca.dados.document.emCobranca === true,
    `cobrança registrada: documento em "Em cobrança" (para ${cobranca.dados?.email?.to || 'sem contato'})`
  );
  const semAnexo = await api('POST', `/api/validity/docs/${alvo}/renew`, { validade: iso(400) });
  conferir(semAnexo.status === 409, `renovar sem anexo é recusado (409) — veio ${semAnexo.status}`);
  const burla = await api('PATCH', `/api/validity/docs/${alvo}`, { validade: iso(500) });
  conferir(burla.status === 409, `trocar a validade por fora, em cobrança, é recusado (409) — veio ${burla.status}`);
  const comAnexo = await api('POST', `/api/validity/docs/${alvo}/renew`, {
    validade: iso(400),
    name: 'CND Federal atualizada.pdf',
    data: pdfFalso('CND Federal atualizada'),
  });
  conferir(
    comAnexo.ok && comAnexo.dados.document.statusRenovacao === 'vigente',
    `renovação com anexo concluída; trilha: ${(comAnexo.dados?.document?.events || []).map((e) => e.type).join(' → ')}`
  );
}

/* ------------------------------------------------------ 7. cópia de catálogo */

console.log('\n7. Copiar catálogo de requisitos entre empresas (inclusive entre processos)');
const destino = idEmpresa['Clean Prime Serviços'];
const origem = idEmpresa['Construtora Aurora Ltda'];
if (destino && origem) {
  const res = await api('POST', `/api/validity/companies/${destino}/copy-requirements`, { fromCompanyId: origem });
  conferir(
    res.ok && res.dados.company.requirementIds.length === completo.length,
    `Clean Prime (processo B) herdou ${res.dados?.company?.requirementIds?.length ?? 0} requisitos da Aurora (processo A)`
  );
}

/* ------------------------------------------------------- 8. isolamento */

console.log('\n8. Isolamento entre processos (o ponto da revisão 2)');
const estadoA = (await api('GET', `/api/validity/state?processId=${P_A}`)).dados;
const estadoB = (await api('GET', `/api/validity/state?processId=${P_B}`)).dados;
const nomesA = estadoA.companies.map((c) => c.name);
const nomesB = estadoB.companies.map((c) => c.name);
conferir(
  nomesA.length > 0 && nomesB.length > 0 && !nomesA.some((n) => nomesB.includes(n)),
  `processo A vê ${nomesA.length} empresas e o B vê ${nomesB.length}, sem misturar`
);
conferir(
  estadoA.docs.every((d) => estadoA.companies.some((c) => c.id === d.companyId)),
  'os documentos do processo A são só das empresas do processo A'
);
const lista = (await api('GET', '/api/validity/state')).dados;
conferir(
  (lista.companies || []).length === 0 && (lista.processes || []).length === 2,
  'sem processId o payload traz só os processos (leve), sem empresas nem documentos'
);

/* ---------------------------------------------- 8b. régua por processo */

console.log('\n8b. Régua de alerta própria de cada processo (mesmo prazo, faixa diferente)');
const procA = (lista.processes || []).find((p) => p.id === P_A);
const procB = (lista.processes || []).find((p) => p.id === P_B);
console.log(
  `    régua do A: ${JSON.stringify(procA?.limites)} · régua do B: ${JSON.stringify(procB?.limites)}`
);
const vinteA = estadoA.docs.find((d) => d.name === 'CND Estadual 11/2026');
const vinteB = estadoB.docs.find((d) => d.name === 'ART do andaime');
conferir(
  vinteA?.diasRestantes === 20 && vinteA?.faixa === 'emergencia',
  `20 dias no processo A (limite 30) -> ${vinteA?.faixa}`
);
conferir(
  vinteB?.diasRestantes === 20 && vinteB?.faixa === 'urgencia',
  `20 dias no processo B (limite 15) -> ${vinteB?.faixa}`
);
const dds = estadoB.docs.find((d) => d.name.startsWith('DDS'));
conferir(dds?.atualizacaoDias === 1, `periodicidade em dias gravada (DDS: ${dds?.atualizacaoDias} dia)`);

/* ------------------------------------------------------------ 9. resumo */

console.log('\n9. Estado do processo A');
console.log(`    empresas ${estadoA.counts.companies} · documentos ${estadoA.counts.docs} · requisitos ${estadoA.counts.requisitos}`);
console.log(
  `    faixas -> vencido ${estadoA.counts.vencido} · emergência ${estadoA.counts.emergencia} · urgência ${estadoA.counts.urgencia} · atenção ${estadoA.counts.atencao} · regular ${estadoA.counts.regular} · sem vencimento ${estadoA.counts.sem_vencimento} · em cobrança ${estadoA.counts.emCobranca}`
);
console.log(`    pendências (falta entregar + falta anexar): ${estadoA.counts.pendentes}`);
console.log('\n    Críticos do processo A:');
for (const critico of estadoA.criticos.slice(0, 8)) {
  console.log(
    `      [${critico.faixa.padEnd(12)}] ${critico.companyName} — ${critico.name} (${critico.diasRestantes === null ? 'sem data' : `${critico.diasRestantes} dias`})`
  );
}
console.log(`\n    Descarte previsto (exemplo): ${estadoA.docs.find((d) => d.validade && d.retencaoMeses)?.descarteEm || '—'}`);

console.log(falhas.length ? `\nFALHOU em ${falhas.length} verificação(ões).` : '\nOK — módulo semeado e conferido.');
if (falhas.length) process.exit(1);
