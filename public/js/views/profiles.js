/**
 * Tela de **escolha do perfil** (`#/perfil`) — a porta de entrada do SCAD.
 *
 * Por que uma tela e não a gaveta da revisão 1: o perfil agora decide o
 * **ambiente** (fluxo documental × Gestão de Terceiros). Uma gaveta silenciosa
 * escondia essa decisão; aqui o nome e o ambiente de cada perfil aparecem
 * juntos, antes de qualquer tela de trabalho.
 *
 * Renderização pura: recebe `state.profiles` e devolve HTML. Quem grava o perfil
 * e navega é o `app.js` (`data-action="choose-profile"`); as regras de ambiente
 * estão em `../routes.js`.
 *
 * O cartão carrega também `data-profile-id`, que é como o roteiro de QA antigo
 * (`scripts/reviewui.mjs`) procura o perfil depois de clicar no chip — assim a
 * troca de perfil continua sendo encontrada pelo mesmo seletor.
 */
import { esc, emptyState } from '../ui.js';
import { icon } from '../icons.js';
import { AREA_TERCEIROS, areaDoPerfil, areaInfo } from '../routes.js';

const papelLabel = (role) => (role === 'reviewer' ? 'revisor' : 'analista');

function profileCard(profile) {
  const area = areaDoPerfil(profile);
  const info = areaInfo(area);
  return (
    `<button type="button" class="profile-card profile-card--${area}" ` +
    `data-action="choose-profile" data-id="${esc(profile.id)}" data-profile-id="${esc(profile.id)}">` +
    `<span class="profile-card__head">` +
    `<span class="profile-card__name">${esc(profile.name)}</span>` +
    `<span class="stamp stamp--quiet">${esc(papelLabel(profile.role))}</span>` +
    `</span>` +
    `<span class="profile-card__area">` +
    `${icon(area === AREA_TERCEIROS ? 'clock' : 'bookmark', 14)}` +
    `<span>${esc(info.label)}</span>` +
    `</span>` +
    `<span class="profile-card__hint">${esc(info.hint)}</span>` +
    `<span class="profile-card__go" aria-hidden="true">${icon('arrowRight', 15)}</span>` +
    `</button>`
  );
}

export function renderProfileScreen(profiles = []) {
  const lista = Array.isArray(profiles) ? profiles : [];
  const head =
    `<div class="page__head"><div class="page__head-copy">` +
    `<p class="eyebrow">Perfil</p>` +
    `<h2 class="page__title">Quem está usando o SCAD?</h2>` +
    `<p class="page__sub">O perfil escolhe o ambiente de trabalho e assina as ações no histórico.</p>` +
    `</div></div>`;

  if (!lista.length) {
    return (
      `<div class="page page--profile">${head}` +
      emptyState({
        iconName: 'alert',
        title: 'Nenhum perfil cadastrado',
        text: 'Sem perfil o SCAD abre no fluxo documental. Cadastre um perfil em Ajustes para separar os ambientes.',
        action: `<a class="btn btn--secondary" href="#/">Continuar sem perfil</a>`,
      }) +
      `</div>`
    );
  }

  const grupos = ['sgq', 'terceiros'].map((area) => {
    const doGrupo = lista.filter((profile) => areaDoPerfil(profile) === area);
    if (!doGrupo.length) return '';
    const info = areaInfo(area);
    return (
      `<section class="profile-group" aria-labelledby="profile-group-${area}">` +
      `<div class="profile-group__head">` +
      `<h3 class="profile-group__title" id="profile-group-${area}">${esc(info.label)}</h3>` +
      `<p class="profile-group__hint">${esc(info.hint)}</p>` +
      `</div>` +
      `<div class="profile-group__grid">${doGrupo.map(profileCard).join('')}</div>` +
      `</section>`
    );
  });

  return `<div class="page page--profile">${head}${grupos.join('')}</div>`;
}
