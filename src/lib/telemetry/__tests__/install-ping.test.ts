import { describe, expect, it } from 'vitest';
import { deployPath, installPingSchema, telemetryEnabled } from '../install-ping';

const ping = {
  install_id: '6f1c2e9a-8b7d-4c3e-9f2a-1b0c9d8e7f6a',
  version: '1.0.0',
  edition: 'community',
  deploy_path: 'docker',
  domain: 'orchly.example.com',
  workspaces: 3,
  users: 5,
  tracked_prompts: 120,
};

describe('install ping', () => {
  it('is on by default, off with ORCHLY_TELEMETRY_DISABLED, and never on Orchly Cloud', () => {
    expect(telemetryEnabled({})).toBe(true);
    expect(telemetryEnabled({ NEXT_PUBLIC_ORCHLY_EDITION: 'cloud' })).toBe(false);
    for (const off of ['1', 'true', 'YES']) expect(telemetryEnabled({ ORCHLY_TELEMETRY_DISABLED: off })).toBe(false);
    expect(telemetryEnabled({ ORCHLY_TELEMETRY_DISABLED: '0' })).toBe(true);
  });

  it('reports Vercel and Docker from the environment', () => {
    expect(deployPath({ VERCEL: '1' })).toBe('vercel');
    expect(deployPath({ ORCHLY_DEPLOY_PATH: 'docker' })).toBe('docker');
    expect(deployPath({})).toBe('other');
  });

  it('accepts only the documented fields, so nothing else can be smuggled in', () => {
    expect(installPingSchema.safeParse(ping).success).toBe(true);
    const parsed = installPingSchema.parse({ ...ping, email: 'someone@example.com', prompts: ['secret'] });
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(ping).sort());
    expect(installPingSchema.safeParse({ ...ping, install_id: 'not-a-uuid' }).success).toBe(false);
    expect(installPingSchema.safeParse({ ...ping, workspaces: -1 }).success).toBe(false);
  });
});
