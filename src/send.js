// One-time link creation page: /send (spec 005, R4).

import {
  $,
  show,
  hide,
  setError,
  MASK,
  createWorkerClient,
  makeCopyable,
  wireCopyButtons,
  holdToReveal,
  startAutoClear,
  setupAutoGrow,
  autoGrow,
  createVeil,
  renderMeter,
  warmMeter,
} from './ui.js';
import { storeLink, LINK_ERR_RATE_LIMIT, LINK_ERR_TOO_LARGE, LINK_ERR_FAILED } from './sendApi.js';

const runInWorker = createWorkerClient(
  () => new Worker(new URL('./crypto.worker.js', import.meta.url), { type: 'module' })
);

const MIN_PASSWORD_LENGTH = 12;
const MAX_SECRET_BYTES = 32 * 1024;
const DEFAULT_TTL = '86400';
const TTL_LABELS = { 3600: '1 hour', 86400: '1 day', 604800: '7 days' };

const ERROR_MESSAGES = {
  [LINK_ERR_RATE_LIMIT]: 'Too many links, try again later.',
  [LINK_ERR_TOO_LARGE]: 'Too long for a link (max 32 KB).',
  [LINK_ERR_FAILED]: "Couldn't create the link. Try again.",
};

const el = {
  form: document.forms['link'],
  secretText: $('secret-text'),
  secretVeil: $('secret-veil'),
  secretError: $('secret-error'),
  ttl: $('link-ttl'),
  password: $('link-password'),
  seePassword: $('see-password'),
  passwordError: $('password-error'),
  meter: $('meter'),
  button: $('link-button'),
  linkContainer: $('link-container'),
  link: $('link'),
  revealLink: $('reveal-link'),
  notice: $('link-notice'),
  clearAll: $('clear-all'),
  clock: $('auto-clear-clock'),
};

// The link is a secret: it enters the DOM only while revealed (spec 004, R2.2).
let linkValue = '';
// Bumped by clearAll() so results of in-flight operations are discarded.
let generation = 0;

const codePoints = (s) => [...s].length;
const currentPassword = () => el.password.value.trim();

const autoGrowFields = setupAutoGrow();
const veil = createVeil(el.secretText, el.secretVeil);

holdToReveal(
  el.seePassword,
  () => el.password.setAttribute('type', 'text'),
  () => el.password.setAttribute('type', 'password')
);

const concealLink = holdToReveal(
  el.revealLink,
  () => (el.link.textContent = linkValue),
  () => (el.link.textContent = MASK)
);

makeCopyable(el.link, () => linkValue);
wireCopyButtons({ link: () => linkValue });

el.secretText.addEventListener('input', () => setError(el.secretError, ''));
el.password.addEventListener('focus', warmMeter, { once: true });
el.password.addEventListener('input', () => {
  setError(el.passwordError, '');
  renderMeter(currentPassword(), el.meter);
});

// --- Create -------------------------------------------------------------------

const clearLink = () => {
  linkValue = '';
  concealLink();
  el.link.textContent = '';
  el.notice.textContent = '';
  hide(el.linkContainer);
};

const validate = (secret, password) => {
  let secretError = '';
  if (secret.trim() === '') secretError = 'Please enter the secret';
  else if (new TextEncoder().encode(secret).length > MAX_SECRET_BYTES) {
    secretError = ERROR_MESSAGES[LINK_ERR_TOO_LARGE];
  }
  const passwordError =
    password !== '' && codePoints(password) < MIN_PASSWORD_LENGTH ? 'Use at least 12 characters' : '';
  setError(el.secretError, secretError);
  setError(el.passwordError, passwordError);
  return !secretError && !passwordError;
};

el.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  // The secret is never trimmed (spec 001, D9).
  const secret = el.secretText.value;
  const password = currentPassword();
  if (!validate(secret, password)) return;

  clearLink();
  const ttl = Number(el.ttl.value);
  const gen = generation;
  const label = el.button.textContent;
  el.button.disabled = true;
  el.button.textContent = 'Creating…';
  try {
    const { ct, identity } = await runInWorker('sealLink', { secret, password: password || null });
    const id = await storeLink(ct, ttl);
    if (gen !== generation) return;

    linkValue = `${location.origin}/s/${id}#${identity}`;
    el.link.textContent = MASK;
    el.notice.textContent =
      `Anyone with this link can open it once. Expires in ${TTL_LABELS[ttl]}.` +
      (password ? ' Send the password through a different channel.' : '');
    show(el.linkContainer);
    // The secret now lives in the link; drop it from the form.
    el.secretText.value = '';
    autoGrow(el.secretText);
    veil.remove();
    el.linkContainer.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } catch (code) {
    if (gen === generation) setError(el.secretError, ERROR_MESSAGES[code] ?? ERROR_MESSAGES[LINK_ERR_FAILED]);
  } finally {
    el.button.textContent = label;
    el.button.disabled = false;
  }
});

// --- Clear all + auto-clear (spec 004, R5) --------------------------------------

let autoClear;

const clearAll = () => {
  generation++;
  el.secretText.value = '';
  autoGrowFields.forEach(autoGrow);
  el.password.value = '';
  el.password.setAttribute('type', 'password');
  el.ttl.value = DEFAULT_TTL;
  clearLink();
  setError(el.secretError, '');
  setError(el.passwordError, '');
  hide(el.meter);
  veil.remove();
  autoClear.reset();
};

autoClear = startAutoClear({
  clock: el.clock,
  onExpire: () => {
    clearAll();
    location.reload();
  },
});

el.clearAll.addEventListener('click', clearAll);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    veil.apply();
    concealLink();
  }
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) clearAll();
});
