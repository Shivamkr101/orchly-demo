import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkAppUrl, checkSupabaseUrl, fillEnvFile, generateSecrets, latestRelease, releaseVersion } from '../lib/env-file.mjs';

const template = fs.readFileSync(path.resolve(__dirname, '../../../docker/.env.example'), 'utf8');
const valueOf = (file: string, key: string) => new RegExp(`^${key}=(\\S*)`, 'm').exec(file)?.[1];

describe('fillEnvFile', () => {
  it('fills every generated secret into the real template and keeps its comments', () => {
    const secrets = generateSecrets();
    const filled = fillEnvFile(template, { ...secrets, NEXT_PUBLIC_APP_URL: 'https://orchly.example.com', BRIGHTDATA_API_KEY: '' });
    for (const [key, value] of Object.entries(secrets)) expect(valueOf(filled, key)).toBe(value);
    expect(filled).toMatch(/^# REQUIRED\. This install's public URL.*\n.*\nNEXT_PUBLIC_APP_URL=https:\/\/orchly\.example\.com$/m);
    expect(filled).toMatch(/^BRIGHTDATA_API_KEY=$/m);
    expect(filled.split('\n')).toHaveLength(template.split('\n').length);
    expect(valueOf(filled, 'CLICKHOUSE_USER')).toBe('orchly');
  });

  it('has no comment on an assignment line, which compose would read as the value', () => {
    expect(template.split('\n').filter((line) => /^[A-Z][A-Z0-9_]*=.*#/.test(line))).toEqual([]);
    expect(() => fillEnvFile('LOG_LEVEL=   # debug or info', {})).toThrow('LOG_LEVEL');
  });

  it('refuses a key the template lacks, and a value compose would split', () => {
    expect(() => fillEnvFile(template, { NOT_A_SETTING: 'x' })).toThrow('NOT_A_SETTING');
    expect(() => fillEnvFile(template, { BRIGHTDATA_API_KEY: 'a b' })).toThrow('spaces');
  });
});

describe('generateSecrets', () => {
  it('makes hex values, fresh each time', () => {
    const a = generateSecrets();
    expect(a.INNGEST_SIGNING_KEY).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.values(a).every((v) => v.length >= 32)).toBe(true);
    expect(generateSecrets().SECRETS_ENCRYPTION_KEY).not.toBe(a.SECRETS_ENCRYPTION_KEY);
  });
});

describe('URL checks', () => {
  it('refuses a Supabase URL the container cannot reach', () => {
    expect(checkSupabaseUrl('http://localhost:8000')).toMatch(/localhost/);
    expect(checkSupabaseUrl('https://abc.supabase.co')).toBeNull();
    expect(checkSupabaseUrl('http://192.168.1.20:8000')).toBeNull();
  });

  it('takes an app address without a path', () => {
    expect(checkAppUrl('https://orchly.example.com')).toBeNull();
    expect(checkAppUrl('https://example.com/orchly')).toMatch(/no path/);
  });
});

describe('latestRelease', () => {
  const refs = (...tags: string[]) => tags.map((t, i) => `${String(i).padStart(40, '0')}\trefs/tags/${t}`).join('\n');

  it('picks the highest stable version, comparing numbers rather than text', () => {
    expect(latestRelease(refs('v1.2.0', 'v1.10.0', 'v1.9.3', 'v0.9.0'))).toBe('v1.10.0');
    expect(latestRelease(refs('v2.0.0', 'v10.0.0'))).toBe('v10.0.0');
  });

  it('skips pre-releases and other tags, and answers null when no release exists', () => {
    expect(latestRelease(refs('v1.0.0', 'v1.1.0-rc.1', 'nightly'))).toBe('v1.0.0');
    expect(latestRelease(refs('nightly'))).toBeNull();
    expect(latestRelease('')).toBeNull();
  });
});

describe('releaseVersion', () => {
  it('turns a release tag into its image version and anything else into null', () => {
    expect(releaseVersion('v1.2.3')).toBe('1.2.3');
    expect(releaseVersion('main')).toBeNull();
    expect(releaseVersion(undefined)).toBeNull();
  });
});
