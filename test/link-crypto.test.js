import { describe, expect, it } from 'vitest';
import { sealLink, openLink, checkLinkKey, decrypt, bytesToBase64, base64ToBytes } from '../src/crypto.js';
import { ERR_LINK_BROKEN, ERR_WRONG } from '../src/cryptoErrors.js';

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (err) {
    return err.code;
  }
  return null;
};

describe('one-time link crypto (spec 005, R2)', () => {
  it('round-trips a secret without a password', async () => {
    const secret = '  multi\nline secret with <html> & émojis 🔐  ';
    const { ct, identity } = await sealLink(secret, null);

    expect(identity).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]{58}$/);
    expect(ct.startsWith('YWdlLWVuY3J5cHRpb24ub3Jn')).toBe(true);
    expect(await openLink(ct, identity)).toEqual({ protected: false, data: secret });
  });

  it('wraps a password-protected secret in a second age layer', async () => {
    const { ct, identity } = await sealLink('top secret', 'correct horse battery');
    const opened = await openLink(ct, identity);

    expect(opened.protected).toBe(true);
    expect(opened.data).not.toContain('top secret');
    expect(await codeOf(decrypt(opened.data, 'wrong password!'))).toBe(ERR_WRONG);
    expect(await decrypt(opened.data, 'correct horse battery')).toEqual({ format: 'age', text: 'top secret' });
  }, 30_000);

  it('treats a whitespace-only password as no password', async () => {
    const { ct, identity } = await sealLink('s', '   ');
    expect((await openLink(ct, identity)).protected).toBe(false);
  });

  it('uses a fresh identity per link', async () => {
    const a = await sealLink('s', null);
    const b = await sealLink('s', null);
    expect(a.identity).not.toBe(b.identity);
  });

  it('rejects another link key', async () => {
    const { ct } = await sealLink('s', null);
    const { identity: other } = await sealLink('s', null);
    expect(await codeOf(openLink(ct, other))).toBe(ERR_LINK_BROKEN);
  });

  it('rejects a tampered ciphertext', async () => {
    const { ct, identity } = await sealLink('s', null);
    const bytes = base64ToBytes(ct);
    bytes[bytes.length - 1] ^= 1;
    expect(await codeOf(openLink(bytesToBase64(bytes), identity))).toBe(ERR_LINK_BROKEN);
    expect(await codeOf(openLink('not base64!', identity))).toBe(ERR_LINK_BROKEN);
  });

  it('checks the link key before anything is consumed', async () => {
    const { identity } = await sealLink('s', null);
    expect(() => checkLinkKey(identity)).not.toThrow();
    for (const bad of [identity.slice(0, -1), identity.slice(0, 40), '', 'AGE-SECRET-KEY-1']) {
      expect(() => checkLinkKey(bad)).toThrow(expect.objectContaining({ code: ERR_LINK_BROKEN }));
    }
  });
});
