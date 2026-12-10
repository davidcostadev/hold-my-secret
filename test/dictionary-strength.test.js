import { describe, expect, it } from 'vitest';
import { dictionaryEstimate } from '../src/dictionaryStrength.js';
import { passwordBits, strengthFromEntropy } from '../src/passwordStrength.js';

const label = (password) => strengthFromEntropy(dictionaryEstimate(password).bits).label;

describe('dictionaryEstimate', () => {
  it('rates a common password with decorations as weak', () => {
    expect(strengthFromEntropy(passwordBits('Password@123')).label).toBe('Strong');
    expect(label('Password@123')).toBe('Weak');
    expect(dictionaryEstimate('Password@123').warning).not.toBe('');
  });

  it('catches leet, keyboard walks, repeats and Portuguese words', () => {
    for (const pw of ['P@ssw0rd2024!', 'qwertyuiop12', 'aaaaaaaaaaaa', 'Senha@123456', 'Flamengo2024']) {
      expect(label(pw), pw).toBe('Weak');
    }
  });

  it('rates a password with no pattern exactly like the character-pool formula', () => {
    const pw = 'k7#Qv2!mZp9$Lx4w';
    expect(dictionaryEstimate(pw).bits).toBeCloseTo(passwordBits(pw));
    expect(label(pw)).toBe('Very strong');
  });

  it('does not price words glued with separators as random characters', () => {
    // Four dictionary words: far below what 31 random characters would give.
    const pw = 'Panther-Geiger-Prepay-Python';
    expect(dictionaryEstimate(pw).bits).toBeLessThan(90);
    expect(passwordBits(pw)).toBeGreaterThan(150);
  });

  it('never rates above the character-pool formula', () => {
    for (const pw of ['zq', 'correct horse battery staple', 'Tr0ub4dor&3 x9!']) {
      expect(dictionaryEstimate(pw).bits, pw).toBeLessThanOrEqual(passwordBits(pw));
    }
  });
});
