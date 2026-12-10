import { ERR_WRONG, ERR_WORK_FACTOR, ERR_UNRECOGNIZED } from './cryptoErrors.js';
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

const runInWorker = createWorkerClient(
  () => new Worker(new URL('./crypto.worker.js', import.meta.url), { type: 'module' })
);

const MIN_PASSWORD_LENGTH = 12;

const ERROR_MESSAGES = {
  [ERR_WRONG]: 'Wrong password or corrupted text.',
  [ERR_WORK_FACTOR]: 'Unsupported work factor',
  [ERR_UNRECOGNIZED]: 'Unrecognized text. Paste the Base64 or Hex output from Hold my secret.',
};

const el = {
  password: $('master-password'),
  passwordError: $('password-error'),
  meter: $('meter'),
  encryptForm: document.forms['encrypt'],
  encryptText: $('encrypt-text'),
  encryptVeil: $('encrypt-veil'),
  encryptError: $('encrypt-error'),
  encryptButton: $('encrypt-button'),
  encryptedContainer: $('encrypted-container'),
  encrypted: $('encrypted'),
  encryptedHex: $('encrypted-hex'),
  decryptForm: document.forms['decrypt'],
  decryptText: $('decrypt-text'),
  decryptError: $('decrypt-error'),
  decryptButton: $('decrypt-button'),
  decryptedContainer: $('decrypted-container'),
  decrypted: $('decrypted'),
  revealDecrypted: $('reveal-decrypted'),
  legacyNotice: $('legacy-notice'),
  reencryptButton: $('reencrypt-button'),
  reencryptHint: $('reencrypt-hint'),
  seePassword: $('see-password'),
  clearAll: $('clear-all'),
  clock: $('auto-clear-clock'),
};

// Decrypted plaintext lives only here; it enters the DOM only while revealed
// (spec 004, R2.2).
let decryptedSecret = '';
// Bumped by clearAll() so results of in-flight operations are discarded.
let generation = 0;

const codePoints = (s) => [...s].length;
const currentPassword = () => el.password.value.trim();

/** Disables a button and swaps its label while `task` runs. */
const busy = new Set();
const withBusy = async (button, busyLabel, task) => {
  const label = button.textContent;
  busy.add(button);
  button.disabled = true;
  button.textContent = busyLabel;
  try {
    return await task();
  } finally {
    busy.delete(button);
    button.textContent = label;
    button.disabled = false;
    updateReencryptState();
  }
};

// --- Copy ------------------------------------------------------------------------

const copySources = {
  encrypted: () => el.encrypted.textContent,
  'encrypted-hex': () => el.encryptedHex.textContent,
  decrypted: () => decryptedSecret,
};

makeCopyable(el.encrypted, copySources.encrypted);
makeCopyable(el.encryptedHex, copySources['encrypted-hex']);
makeCopyable(el.decrypted, copySources.decrypted);
wireCopyButtons(copySources);

const autoGrowFields = setupAutoGrow();

// --- Press-and-hold reveal ---------------------------------------------------------

holdToReveal(
  el.seePassword,
  () => el.password.setAttribute('type', 'text'),
  () => el.password.setAttribute('type', 'password')
);

const concealDecrypted = holdToReveal(
  el.revealDecrypted,
  () => (el.decrypted.textContent = decryptedSecret),
  () => (el.decrypted.textContent = MASK)
);

// --- Encrypt veil (spec 004, R1) ---------------------------------------------

const veil = createVeil(el.encryptText, el.encryptVeil);

// --- Strength meter (spec 002) -----------------------------------------------

const updateMeter = () => renderMeter(currentPassword(), el.meter);

const updateReencryptState = () => {
  const tooShort = codePoints(currentPassword()) < MIN_PASSWORD_LENGTH;
  el.reencryptButton.disabled = tooShort || busy.has(el.reencryptButton);
  if (tooShort) show(el.reencryptHint, 'inline');
  else hide(el.reencryptHint, 'inline');
};

el.password.addEventListener('focus', warmMeter, { once: true });
el.password.addEventListener('input', () => {
  el.passwordError.textContent = '';
  updateMeter();
  updateReencryptState();
});
el.encryptText.addEventListener('input', () => (el.encryptError.textContent = ''));
el.decryptText.addEventListener('input', () => (el.decryptError.textContent = ''));

// --- Encrypt (spec 001, R2) ---------------------------------------------------

const validatePassword = ({ forEncryption }) => {
  const pw = currentPassword();
  if (pw === '') return 'Please enter a password';
  if (forEncryption && codePoints(pw) < MIN_PASSWORD_LENGTH) return 'Use at least 12 characters';
  return '';
};

const showEncrypted = ({ base64, hex }) => {
  el.encrypted.textContent = base64;
  el.encryptedHex.textContent = hex;
  show(el.encryptedContainer);
};

const encryptSecret = async (secret, button) => {
  const gen = generation;
  try {
    const result = await withBusy(button, 'Encrypting…', () =>
      runInWorker('encrypt', { secret, password: currentPassword() })
    );
    if (gen !== generation) return false;
    showEncrypted(result);
    return true;
  } catch {
    if (gen === generation) setError(el.encryptError, "Couldn't encrypt");
    return false;
  }
};

el.encryptForm.addEventListener('submit', (event) => {
  event.preventDefault();
  // The secret is never trimmed (spec 001, D9).
  const secret = el.encryptText.value;
  const textError = secret.trim() === '' ? 'Please enter some text to encrypt' : '';
  const passwordError = validatePassword({ forEncryption: true });
  setError(el.encryptError, textError);
  setError(el.passwordError, passwordError);
  if (textError || passwordError) return;

  encryptSecret(secret, el.encryptButton);
});

// --- Decrypt (spec 001, R3–R5, R7) --------------------------------------------

const clearDecrypted = () => {
  decryptedSecret = '';
  concealDecrypted();
  el.decrypted.textContent = '';
  hide(el.decryptedContainer);
  hide(el.legacyNotice);
};

el.decryptForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = el.decryptText.value.trim();
  const textError = input === '' ? 'Please paste the encrypted text' : '';
  const passwordError = validatePassword({ forEncryption: false });
  setError(el.decryptError, textError);
  setError(el.passwordError, passwordError);
  if (textError || passwordError) return;

  clearDecrypted();
  const gen = generation;
  try {
    const { format, text } = await withBusy(el.decryptButton, 'Decrypting…', () =>
      runInWorker('decrypt', { input, password: currentPassword() })
    );
    if (gen !== generation) return;
    decryptedSecret = text;
    el.decrypted.textContent = MASK;
    show(el.decryptedContainer);
    if (format === 'legacy') show(el.legacyNotice);
    updateReencryptState();
  } catch (code) {
    if (gen !== generation) return;
    clearDecrypted();
    setError(el.decryptError, ERROR_MESSAGES[code] || ERROR_MESSAGES[ERR_WRONG]);
  }
});

// --- Re-encrypt (spec 001, R6) -------------------------------------------------

el.reencryptButton.addEventListener('click', async () => {
  if (decryptedSecret === '' || validatePassword({ forEncryption: true })) return;
  setError(el.encryptError, '');
  if (await encryptSecret(decryptedSecret, el.reencryptButton)) {
    el.encryptedContainer.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
});

// --- Clear all + auto-clear (spec 004, R5) --------------------------------------

let autoClear;

const clearAll = () => {
  generation++;
  el.password.value = '';
  el.password.setAttribute('type', 'password');
  el.encryptText.value = '';
  el.decryptText.value = '';
  autoGrowFields.forEach(autoGrow);
  el.encrypted.textContent = '';
  el.encryptedHex.textContent = '';
  hide(el.encryptedContainer);
  clearDecrypted();
  [el.passwordError, el.encryptError, el.decryptError].forEach((node) => setError(node, ''));
  hide(el.meter);
  veil.remove();
  updateReencryptState();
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
    concealDecrypted();
  }
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) clearAll();
});

updateReencryptState();
