import { MOCK_FROM_WP, MOCK_PORT, php, SITE } from './helpers';
import { startMockOrchly } from './mock-orchly';

export default async function setup() {
  const mock = await startMockOrchly(MOCK_PORT);
  const res = await fetch(`${SITE}/wp-json/`).catch(() => null);
  if (!res?.ok) {
    await mock.close();
    throw new Error(`WordPress is not running at ${SITE}. Start it with: bash wordpress-plugin-dev/docker.sh up`);
  }
  // Never let a test handshake reach production Orchly.
  const apiUrl = php('echo ORCHLY_API_URL;');
  if (apiUrl !== MOCK_FROM_WP) {
    await mock.close();
    throw new Error(`WordPress is configured for ${apiUrl}, not the mock at ${MOCK_FROM_WP}. Recreate the stack: docker.sh down && docker.sh up`);
  }
  return async () => {
    await mock.close();
  };
}
