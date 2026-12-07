/** Once a day, a self-hosted install sends its install ping (src/lib/telemetry/install-ping.ts). */
import { inngest } from './client';
import { buildInstallPing, sendInstallPing } from '@/lib/telemetry/install-ping';

export const installPing = inngest.createFunction(
  { id: 'install-ping', name: 'Install ping', retries: 2 },
  { cron: 'TZ=UTC 17 4 * * *' },
  async ({ step }) => {
    const ping = await step.run('build', buildInstallPing);
    if (!ping) return { sent: false, reason: 'no install id' };
    await step.run('send', () => sendInstallPing(ping));
    return { sent: true };
  },
);
