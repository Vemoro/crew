import './file-picker';
import './invitation-search';

const deskPreview = document.querySelector<HTMLButtonElement>('#neuer-einsatz button[formaction="/dispo/desk-projekt"]');
deskPreview?.form?.addEventListener('keydown', event => {
  const input = event.target;
  if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || !(input instanceof HTMLInputElement)
    || input.name === 'deskLink') return;
  event.preventDefault();
  input.form?.requestSubmit();
});

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-open-dialog]")) {
  const dialog = document.getElementById(button.dataset.openDialog ?? '');
  if (!(dialog instanceof HTMLDialogElement)) continue;
  button.addEventListener("click", () => dialog.showModal());
  dialog.addEventListener("close", () => button.focus());
}

for (const form of document.querySelectorAll<HTMLFormElement>('[data-confirm-dialog]')) {
  const dialog = document.getElementById(form.dataset.confirmDialog ?? '');
  if (!(dialog instanceof HTMLDialogElement)) continue;
  const fallback = form.querySelector<HTMLElement>('[data-confirm-fallback]');
  const checkbox = fallback?.querySelector('input');
  if (fallback && checkbox) {
    checkbox.disabled = true;
    fallback.hidden = true;
  }
  let trigger: HTMLElement | null = null;
  form.addEventListener('submit', event => {
    if (dialog.open && dialog.contains(event.submitter)) return;
    event.preventDefault();
    trigger = event.submitter ?? form.querySelector('button[type="submit"]');
    if (!dialog.open) dialog.showModal();
  });
  dialog.addEventListener('close', () => trigger?.focus());
}

const initialFocus = document.querySelector<HTMLElement>('[data-error-focus]')
  ?? document.querySelector<HTMLElement>('[data-entry-focus]');
initialFocus?.focus();
if (location.hash && initialFocus?.hasAttribute('data-error-focus')) {
  // Fragment navigation can override the initial focus after deferred scripts run.
  window.addEventListener('load', () => requestAnimationFrame(() => {
    if (document.activeElement === document.body) initialFocus.focus();
  }), { once: true });
}
const lineField = document.querySelector<HTMLTextAreaElement>('textarea[data-error-line]');
if (lineField) {
  const lines = lineField.value.split('\n');
  const index = Number(lineField.dataset.errorLine) - 1;
  if (lines[index] !== undefined) {
    const start = lines.slice(0, index).reduce((offset, line) => offset + line.length + 1, 0);
    lineField.focus();
    lineField.setSelectionRange(start, start + lines[index].length);
  }
}


const mobileMenu = document.querySelector<HTMLDetailsElement>('.mobile-nav');
const confirmationCancel = document.querySelector<HTMLButtonElement>('[data-confirmation-cancel]');
const trigger = mobileMenu?.querySelector('summary');
const navigationLinks = [...document.querySelectorAll<HTMLAnchorElement>('.sidebar nav a')];
const desktopPanel = document.querySelector<HTMLElement>('.desktop-nav');
let lastFocused = document.activeElement;

document.addEventListener('focusin', event => {
  if (event.target instanceof Element) lastFocused = event.target;
});
matchMedia('(max-width: 44rem)').addEventListener('change', event => {
  const focused = document.activeElement === document.body ? lastFocused : document.activeElement;
  if (event.matches) {
    if (desktopPanel?.contains(focused)) trigger?.focus();
    return;
  }
  if (!mobileMenu) return;
  mobileMenu.open = false;
  if (!mobileMenu.contains(focused)) return;
  if (focused?.matches('.sign-out button')) {
    desktopPanel?.querySelector<HTMLButtonElement>('.sign-out button')?.focus();
    return;
  }
  const href = focused instanceof HTMLAnchorElement ? focused.href : undefined;
  const desktopLinks = navigationLinks.filter(link => desktopPanel?.contains(link));
  const target = desktopLinks.find(link => link.href === href)
    ?? desktopLinks.find(link => link.hasAttribute('aria-current')) ?? desktopLinks[0];
  target?.focus();
});

function markCurrentSection() {
  const target = document.getElementById(location.hash.slice(1));
  const section = target?.closest('section[id]');
  const fragment = section ? `#${section.id}` : location.hash;
  const hasCurrentSection = navigationLinks.some(link => link.pathname === location.pathname && link.hash && link.hash === fragment);
  for (const link of navigationLinks) {
    const samePage = link.origin === location.origin && link.pathname === location.pathname;
    const current = link.hash ? link.hash === fragment : !link.hasAttribute('data-overview') || !hasCurrentSection;
    if (samePage && current) link.setAttribute('aria-current', link.hash ? 'location' : 'page');
    else link.removeAttribute('aria-current');
  }
}

function revealLinkedShift() {
  const target = document.getElementById(location.hash.slice(1));
  const archive = target?.closest<HTMLDetailsElement>('details[data-shift-history]');
  if (!target || !archive || archive.open) return;
  archive.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView();
}

function updateLocation() {
  revealLinkedShift();
  markCurrentSection();
}

window.addEventListener('hashchange', updateLocation);
window.addEventListener('popstate', updateLocation);
updateLocation();

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (mobileMenu?.open) {
    event.preventDefault();
    mobileMenu.open = false;
    trigger?.focus();
  } else if (confirmationCancel) {
    event.preventDefault();
    confirmationCancel.click();
  }
});
function sectionQuery(search: string) {
  const params = new URLSearchParams(search);
  for (const key of ['suche', 'status', 'nachweisstatus', 'qualifikation', 'einsatzsuche', 'ort', 'schichttag']) {
    const values = params.getAll(key);
    if (values.length !== 1) continue;
    let value = values[0];
    if (['suche', 'einsatzsuche', 'qualifikation'].includes(key)) value = value.trim();
    if (key === 'ort') value = value.replace(/\r\n?/g, '\n');
    if (value) params.set(key, value);
    else params.delete(key);
  }
  params.sort();
  return params.toString();
}

function followSectionLink(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest('a') : undefined;
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const destination = new URL(link.href);
  if (destination.origin !== location.origin || destination.pathname !== location.pathname
    || !destination.hash || sectionQuery(destination.search) !== sectionQuery(location.search)) return;
  const target = document.getElementById(destination.hash.slice(1));
  if (!target) return;
  event.preventDefault();
  if (destination.href !== location.href) history.pushState(null, '', destination);
  markCurrentSection();
  if (mobileMenu) mobileMenu.open = false;
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView();
}

mobileMenu?.addEventListener('click', followSectionLink);
if (location.pathname === '/') desktopPanel?.addEventListener('click', followSectionLink);
