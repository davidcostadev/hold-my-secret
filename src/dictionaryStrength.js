// Dictionary and pattern based strength estimate (zxcvbn-ts).
//
// Heavy: it pulls in the word lists (common passwords, English and Brazilian
// Portuguese words and names). Import it only from strength.worker.js or tests.

import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as en from '@zxcvbn-ts/language-en';
import * as ptBr from '@zxcvbn-ts/language-pt-br';
import { passwordBits, poolSize } from './passwordStrength.js';

const zxcvbn = new ZxcvbnFactory({
  translations: en.translations,
  graphs: common.adjacencyGraphs,
  dictionary: { ...common.dictionary, ...en.dictionary, ...ptBr.dictionary },
  useLevenshteinDistance: true,
});

const log2Factorial = (n) => {
  let bits = 0;
  for (let i = 2; i <= n; i++) bits += Math.log2(i);
  return bits;
};

/**
 * Bits an attacker who tries dictionaries and patterns first would need, plus
 * the library's warning for the weakest pattern found ('' when none).
 *
 * zxcvbn splits the password into pieces (dictionary word, keyboard walk,
 * date, repeat...) and prices each one. The pieces it found no pattern in it
 * prices at 10 guesses per character, which would rate a random 16-character
 * password as "Fair". Here such a piece is priced between those 10 guesses and
 * the full character pool, in proportion to how much of the password has no
 * pattern: all of it (a random password) gives exactly the passwordBits value,
 * while the filler around a dictionary word ("2024!") stays cheap.
 */
export function dictionaryEstimate(password) {
  const pw = password.trim();
  if (pw === '') return { bits: 0, warning: '' };
  const { sequence, feedback } = zxcvbn.check(pw);

  const length = (text) => [...text].length;
  const unmatched = sequence
    .filter((match) => match.pattern === 'bruteforce')
    .reduce((sum, match) => sum + length(match.token), 0);
  const share = unmatched / length(pw);
  const bitsPerChar = Math.log2(10) + share * (Math.log2(poolSize(pw)) - Math.log2(10));

  let bits = log2Factorial(sequence.length);
  for (const match of sequence) {
    bits +=
      match.pattern === 'bruteforce' ? length(match.token) * bitsPerChar : Math.log2(match.guesses);
  }
  return { bits: Math.min(bits, passwordBits(pw)), warning: feedback.warning || '' };
}
