import { describe, expect, it } from 'vitest';
import { HUMAN_PASS_TTL_MS, humanPassKey, issueHumanPass, verifyHumanPass } from '../human-pass';

const key = humanPassKey('turnstile-secret');
const user = '7b1d3c0e-58a4-4f43-9a52-0c3a0f2b8e11';
const now = 1_800_000_000_000;

describe('human pass', () => {
  it('is accepted for the user it was issued to until it expires', () => {
    const pass = issueHumanPass(key, user, now);
    expect(verifyHumanPass(key, pass, user, now + 1)).toBe(true);
    expect(verifyHumanPass(key, pass, user, now + HUMAN_PASS_TTL_MS - 1)).toBe(true);
    expect(verifyHumanPass(key, pass, user, now + HUMAN_PASS_TTL_MS)).toBe(false);
  });

  it('is refused for any other user, so one solve cannot be shared across accounts', () => {
    const pass = issueHumanPass(key, user, now);
    expect(verifyHumanPass(key, pass, '00000000-0000-4000-8000-000000000000', now)).toBe(false);
  });

  it('is refused when edited, signed with another key, or malformed', () => {
    const pass = issueHumanPass(key, user, now);
    const [, expires, signature] = pass.split('.');
    expect(verifyHumanPass(key, `${user}.${Number(expires) + 60_000}.${signature}`, user, now)).toBe(false);
    expect(verifyHumanPass(humanPassKey('rotated-secret'), pass, user, now)).toBe(false);
    for (const bad of [null, undefined, '', 'x', `${pass}.extra`, `${user}..${signature}`]) {
      expect(verifyHumanPass(key, bad, user, now), String(bad)).toBe(false);
    }
  });
});
