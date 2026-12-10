// UI pieces shared by the main page and the one-time link page.

import { ERR_WORKER } from './cryptoErrors.js';
import { passwordBits, strengthFromEntropy, crackTime } from './passwordStrength.js';

export const MASK = '••••••••••••';
export const AUTO_CLEAR_MS = 30 * 60 * 1000;
const AUTO_CLEAR_WARNING_MS = 60 * 1000;

export const $ = (id) => document.getElementById(id);

export const show = (node, display = 'block') => {
  node.classList.remove('hidden');
  node.classList.add(display);
};
export const hide = (node, display = 'block') => {
  node.classList.remove(display);
  node.classList.add('hidden');
};

export const setError = (node, message) => (node.textContent = message);

// --- Worker client -----------------------------------------------------------

/**
 * Wraps the crypto worker in a promise API, creating it on first use.
 *
 * With two entry pages, Parcel resolves the worker's hashed file name through
 * a manifest that it registers at the very end of each page bundle. A worker
 * created while the bundle is still evaluating gets "./<bundle id>" and 404s,
 * so `createWorker` must not run before the page script has finished.
 *
 * @param {() => Worker} createWorker
 * @returns {(op: string, args: object) => Promise<any>} rejects with an error code.
 */
export const createWorkerClient = (createWorker) => {
  const pending = new Map();
  let nextId = 0;
  let worker = null;
  let failed = false;

  const start = () => {
    worker = createWorker();
    worker.onmessage = ({ data }) => {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data.result);
      else entry.reject(data.code);
    };
    // A worker that fails to load or crashes would leave every caller waiting.
    worker.onerror = worker.onmessageerror = () => {
      failed = true;
      for (const { reject } of pending.values()) reject(ERR_WORKER);
      pending.clear();
    };
  };

  return (op, args) =>
    new Promise((resolve, reject) => {
      if (failed) {
        reject(ERR_WORKER);
        return;
      }
      if (!worker) start();
      const id = nextId++;
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, op, args });
    });
};

// --- Auto-growing textareas -------------------------------------------------

export const autoGrow = (textarea) => {
  textarea.style.height = 'auto';
  if (textarea.value === '') return;
  // scrollHeight excludes borders; max-height (CSS) caps the growth.
  const borders = textarea.offsetHeight - textarea.clientHeight;
  textarea.style.height = `${textarea.scrollHeight + borders}px`;
};

/** Grows every `textarea.auto-grow` with its content. @returns the textareas. */
export const setupAutoGrow = () => {
  const fields = [...document.querySelectorAll('textarea.auto-grow')];
  fields.forEach((textarea) => textarea.addEventListener('input', () => autoGrow(textarea)));
  window.addEventListener('resize', () => fields.forEach(autoGrow));
  return fields;
};

// --- Veil over a secret being typed (spec 004, R1) ---------------------------

/** Blurs `textarea` when it loses focus; clicking `veilButton` brings it back. */
export const createVeil = (textarea, veilButton) => {
  const apply = () => {
    if (textarea.value === '') return;
    if (document.activeElement === textarea) textarea.blur();
    textarea.classList.add('blur-md', 'select-none');
    textarea.tabIndex = -1;
    show(veilButton, 'flex');
  };
  const remove = () => {
    textarea.classList.remove('blur-md', 'select-none');
    textarea.removeAttribute('tabindex');
    hide(veilButton, 'flex');
  };
  textarea.addEventListener('blur', apply);
  textarea.addEventListener('focus', remove);
  veilButton.addEventListener('click', () => {
    remove();
    textarea.focus();
  });
  window.addEventListener('blur', apply);
  return { apply, remove };
};

// --- Strength meter (spec 002) -----------------------------------------------

const METER_COLORS = ['bg-red-500', 'bg-amber-500', 'bg-green-500', 'bg-emerald-600', 'bg-slate-700'];

const paintMeter = (meter, bits, warning) => {
  const s = strengthFromEntropy(bits);
  meter.querySelectorAll('.meter-segment').forEach((seg, i) => {
    seg.classList.remove(...METER_COLORS);
    seg.classList.add(i < s.score ? s.color : 'bg-slate-700');
  });
  const label = meter.querySelector('.meter-label');
  label.className = `meter-label font-bold ${s.textColor}`;
  label.textContent = s.label;
  meter.querySelector('.meter-bits').textContent = `${Math.round(bits)} bits (estimate)`;
  meter.querySelector('.meter-crack').textContent = crackTime(bits);
  meter.querySelector('.meter-warning').textContent = warning;
  show(meter);
};

// The dictionary check (common passwords, words, keyboard walks, dates) runs in
// its own worker, which also keeps the word lists out of the page bundle.
const dictionaryCheck = createWorkerClient(
  () => new Worker(new URL('./strength.worker.js', import.meta.url), { type: 'module' })
);
let dictionaryLoaded = false;
let meterRun = 0;

/** Starts loading the word lists, so the first keystroke is already checked. */
export const warmMeter = () => {
  dictionaryCheck('estimate', { password: '' }).then(
    () => (dictionaryLoaded = true),
    () => {}
  );
};

/** Renders `password`'s strength into a `.meter` block (hidden when empty). */
export const renderMeter = (password, meter) => {
  const run = ++meterRun;
  if (password === '') {
    hide(meter);
    return;
  }
  // Until the word lists load (or if they fail to), show the character-pool
  // estimate. After that, wait for the checked value instead of flashing it.
  if (!dictionaryLoaded) paintMeter(meter, passwordBits(password), '');
  dictionaryCheck('estimate', { password }).then(
    ({ bits, warning }) => {
      dictionaryLoaded = true;
      if (run === meterRun) paintMeter(meter, bits, warning);
    },
    () => {
      dictionaryLoaded = false;
      if (run === meterRun) paintMeter(meter, passwordBits(password), '');
    }
  );
};

// --- Toast (spec 004, R4) ----------------------------------------------------

let toastTimer;
export const showToast = (message, ms = 2000) => {
  const toast = $('toast');
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.remove('opacity-0');
  toastTimer = setTimeout(() => {
    toast.classList.add('opacity-0');
    toastTimer = setTimeout(() => (toast.textContent = ''), 300);
  }, ms);
};

// --- Copy --------------------------------------------------------------------

export const copy = (getText) => {
  navigator.clipboard
    .writeText(getText())
    .then(() => showToast('Copied to clipboard'))
    .catch(() => showToast("Couldn't copy"));
};

/** Click or Enter/Space on `node` copies `getText()`. */
export const makeCopyable = (node, getText) => {
  node.addEventListener('click', () => copy(getText));
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      copy(getText);
    }
  });
};

/** Wires every `.copy-button[data-copy]` to its getter in `sources`. */
export const wireCopyButtons = (sources) => {
  document.querySelectorAll('.copy-button').forEach((button) => {
    const getText = sources[button.dataset.copy];
    if (getText) button.addEventListener('click', () => copy(getText));
  });
};

// --- Press-and-hold reveal (spec 003 R5.4, spec 004 R2.3) -------------------

/** @returns {() => void} a function that conceals if currently revealed. */
export const holdToReveal = (button, reveal, conceal) => {
  let active = false;
  const on = () => {
    active = true;
    reveal();
  };
  const off = () => {
    if (!active) return;
    active = false;
    conceal();
  };
  button.addEventListener('pointerdown', (e) => {
    if (e.button === 0) on();
  });
  ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur'].forEach((type) => button.addEventListener(type, off));
  button.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      on();
    }
  });
  button.addEventListener('contextmenu', (e) => e.preventDefault());
  return off;
};

// --- Auto-clear (spec 004, R5) ---------------------------------------------------

const formatRemaining = (ms) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
};

/**
 * Calls `onExpire` after AUTO_CLEAR_MS without input, showing the countdown
 * in `clock` and a toast one minute before.
 *
 * @returns {{ reset: () => void }}
 */
export const startAutoClear = ({ clock, onExpire }) => {
  let deadline = Date.now() + AUTO_CLEAR_MS;
  let warned = false;

  const render = () => {
    clock.textContent = `Auto-clear in ${formatRemaining(deadline - Date.now())}`;
  };

  const reset = () => {
    deadline = Date.now() + AUTO_CLEAR_MS;
    warned = false;
    render();
  };

  const check = () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      reset();
      onExpire();
      return;
    }
    if (remaining <= AUTO_CLEAR_WARNING_MS && !warned) {
      warned = true;
      showToast('Auto-clear in 1 minute', 5000);
    }
    render();
  };

  ['input', 'keydown', 'pointerdown', 'paste'].forEach((type) => document.addEventListener(type, reset, true));
  // Background tabs get their timers throttled: re-check when coming back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
  window.addEventListener('focus', check);
  setInterval(check, 1000);
  render();

  return { reset };
};
