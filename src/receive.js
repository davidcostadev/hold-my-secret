// One-time link page: /s/<id>#<age identity> (spec 005, R5).

import { ERR_WRONG, ERR_WORK_FACTOR, ERR_UNRECOGNIZED, ERR_LINK_BROKEN } from './cryptoErrors.js';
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
} from './ui.js';
import { consumeLink, LINK_ERR_GONE, LINK_ERR_RATE_LIMIT } from './sendApi.js';

const runInWorker = createWorkerClient(
  () => new Worker(new URL('./crypto.worker.js', import.meta.url), { type: 'module' })
);

const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const STATES = ['intro', 'incomplete', 'gone', 'broken', 'password', 'secret', 'cleared'];

const PASSWORD_ERRORS = {
  [ERR_WRONG]: 'Wrong password.',
  [ERR_WORK_FACTOR]: 'Unsupported work factor',
  [ERR_UNRECOGNIZED]: 'This secret is corrupted. Ask the sender for a new link.',
};

const el = {
  revealButton: $('reveal-button'),
  revealError: $('reveal-error'),
  passwordForm: $('state-password'),
  password: $('password'),
  seePassword: $('see-password'),
  passwordError: $('password-error'),
  decryptButton: $('decrypt-button'),
  secret: $('secret'),
  revealSecret: $('reveal-secret'),
  clearedMessage: $('cleared-message'),
  clock: $('auto-clear-clock'),
};

const showState = (name) => STATES.forEach((state) => (state === name ? show : hide)($(`state-${state}`)));

// Read the key, then drop it from the address bar, history and any screen
// share (spec 005, D10). It lives only in this variable from now on.
const id = location.pathname.split('/')[2] ?? '';
let identity = location.hash.slice(1);
if (location.hash !== '') history.replaceState(null, '', location.pathname);

// Set once the server has handed over (and deleted) the ciphertext.
let consumed = false;
// Inner age ciphertext of a password-protected link.
let protectedData = '';
// Plaintext; enters the DOM only while revealed (spec 004, R2.2).
let secret = '';

const withBusy = async (button, busyLabel, task) => {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = busyLabel;
  try {
    return await task();
  } finally {
    button.textContent = label;
    button.disabled = false;
  }
};

// --- Secret display (spec 004) -----------------------------------------------

const concealSecret = holdToReveal(
  el.revealSecret,
  () => (el.secret.textContent = secret),
  () => (el.secret.textContent = MASK)
);

holdToReveal(
  el.seePassword,
  () => el.password.setAttribute('type', 'text'),
  () => el.password.setAttribute('type', 'password')
);

makeCopyable(el.secret, () => secret);
wireCopyButtons({ secret: () => secret });

const showSecret = (text) => {
  secret = text;
  protectedData = '';
  el.password.value = '';
  el.secret.textContent = MASK;
  showState('secret');
};

// --- Reveal -----------------------------------------------------------------

el.revealButton.addEventListener('click', async () => {
  setError(el.revealError, '');
  let opened;
  try {
    opened = await withBusy(el.revealButton, 'Opening…', async () => {
      const ct = await consumeLink(id);
      consumed = true;
      return runInWorker('openLink', { ct, identity });
    });
  } catch (code) {
    if (code === LINK_ERR_GONE) {
      consumed = true;
      showState('gone');
    } else if (code === ERR_LINK_BROKEN) {
      showState('broken');
    } else if (code === LINK_ERR_RATE_LIMIT) {
      setError(el.revealError, 'Too many attempts, try again later.');
    } else {
      setError(el.revealError, "Couldn't reach the server. Try again.");
    }
    if (consumed) identity = '';
    return;
  }

  identity = '';
  if (opened.protected) {
    protectedData = opened.data;
    showState('password');
    el.password.focus();
  } else {
    showSecret(opened.data);
  }
});

// --- Password-protected links (spec 005, D4) ------------------------------------

el.password.addEventListener('input', () => setError(el.passwordError, ''));

el.passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (protectedData === '') return; // already decrypted or cleared
  const password = el.password.value.trim();
  if (password === '') {
    setError(el.passwordError, 'Please enter the password');
    return;
  }
  try {
    const { text } = await withBusy(el.decryptButton, 'Decrypting…', () =>
      runInWorker('decrypt', { input: protectedData, password })
    );
    if (protectedData === '') return; // cleared while decrypting
    showSecret(text);
  } catch (code) {
    setError(el.passwordError, PASSWORD_ERRORS[code] ?? PASSWORD_ERRORS[ERR_WRONG]);
  }
});

// --- Clear (spec 004, R5) ------------------------------------------------------------

const clearAll = () => {
  identity = '';
  protectedData = '';
  secret = '';
  concealSecret();
  el.secret.textContent = '';
  el.password.value = '';
  el.password.setAttribute('type', 'password');
  setError(el.passwordError, '');
  setError(el.revealError, '');
  el.clearedMessage.textContent = consumed
    ? 'The secret is no longer on this page or on the server.'
    : 'Nothing was opened. Open the original link again to reveal the secret.';
  showState('cleared');
};

startAutoClear({ clock: el.clock, onExpire: clearAll });

document.addEventListener('visibilitychange', () => {
  if (document.hidden) concealSecret();
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) clearAll();
});

// --- Start ------------------------------------------------------------------

const start = async () => {
  if (!ID_PATTERN.test(id) || identity === '') {
    showState('incomplete');
    return;
  }
  try {
    // Reject a truncated key before anything is consumed on the server.
    await runInWorker('checkLinkKey', { identity });
  } catch {
    showState('incomplete');
    return;
  }
  showState('intro');
};

// Deferred until the bundle has finished evaluating (see createWorkerClient).
queueMicrotask(start);
