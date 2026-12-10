// Dictionary and pattern based strength estimate (zxcvbn-ts).
//
// Heavy: it pulls in the word lists (common passwords, English and Brazilian
// Portuguese words and names). Import it only from strength.worker.js or tests.

import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as en from '@zxcvbn-ts/language-en';
import * as ptBr from '@zxcvbn-ts/language-pt-br';
import { passwordBits, poolSize } from './passwordStrength.js';

const dictionary = { ...common.dictionary, ...en.dictionary, ...ptBr.dictionary };

const zxcvbn = new ZxcvbnFactory({
  translations: en.translations,
  graphs: common.adjacencyGraphs,
  dictionary,
  useLevenshteinDistance: true,
});

// Exact dictionary lookups only. The fuzzy matching above accepts two changed
// characters, which on a four-letter run matches almost anything.
const exactWords = new ZxcvbnFactory({ translations: en.translations, dictionary });

const log2Factorial = (n) => {
  let bits = 0;
  for (let i = 2; i <= n; i++) bits += Math.log2(i);
  return bits;
};

/**
 * True when the text holds a word an attacker would recognize: a run of four
 * or more letters that, checked alone, is exactly one dictionary word.
 */
function holdsWord(text) {
  return (text.match(/\p{L}{4,}/gu) ?? []).some((run) => {
    const { sequence } = exactWords.check(run);
    return sequence.length === 1 && sequence[0].pattern === 'dictionary';
  });
}

/**
 * Bits an attacker who tries dictionaries and patterns first would need, plus
 * the library's warning for the weakest pattern found ('' when none).
 *
 * zxcvbn splits the password into pieces (dictionary word, keyboard walk,
 * date, repeat...) and prices each one. The pieces it found no pattern in it
 * prices at 10 guesses per character. That is right for words glued together
 * with separators ("-Edge-"), which it leaves unsplit when brute force comes
 * out cheaper, but it would rate a random 16-character password as "Fair".
 *
 * So a piece with no pattern and no recognizable word in it is priced between
 * those 10 guesses and the full character pool, in proportion to how much of
 * the password is like that: all of it (a random password) gives exactly the
 * passwordBits value, while the filler around a dictionary word ("2024!")
 * stays cheap.
 */
export function dictionaryEstimate(password) {
  const pw = password.trim();
  if (pw === '') return { bits: 0, warning: '' };
  const { sequence, feedback } = zxcvbn.check(pw);

  const length = (text) => [...text].length;
  const guessBitsPerChar = Math.log2(10);
  const random = sequence.map((match) => match.pattern === 'bruteforce' && !holdsWord(match.token));
  const randomChars = sequence.reduce((sum, match, i) => sum + (random[i] ? length(match.token) : 0), 0);
  const share = randomChars / length(pw);
  const randomBitsPerChar = guessBitsPerChar + share * (Math.log2(poolSize(pw)) - guessBitsPerChar);

  let bits = log2Factorial(sequence.length);
  sequence.forEach((match, i) => {
    if (match.pattern !== 'bruteforce') bits += Math.log2(match.guesses);
    else bits += length(match.token) * (random[i] ? randomBitsPerChar : guessBitsPerChar);
  });
  return { bits: Math.min(bits, passwordBits(pw)), warning: feedback.warning || '' };
}
