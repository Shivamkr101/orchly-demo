import { describe, expect, it } from 'vitest';
import { BRIGHTDATA_SCRAPE_TIMEOUT_MS, brightdataErrorMessage, isTimeout } from '../timeouts';

describe('Bright Data request timeouts', () => {
  it('recognises the error AbortSignal.timeout raises', async () => {
    const signal = AbortSignal.timeout(1);
    await new Promise((resolve) => signal.addEventListener('abort', resolve));
    expect(isTimeout(signal.reason)).toBe(true);
  });

  it('does not mistake a manual abort or an ordinary error for a timeout', () => {
    const controller = new AbortController();
    controller.abort();
    expect(isTimeout(controller.signal.reason)).toBe(false);
    expect(isTimeout(new Error('socket hang up'))).toBe(false);
    expect(isTimeout(null)).toBe(false);
  });

  it('names the request and the bound when Bright Data never answered', () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    expect(brightdataErrorMessage('Gemini /scrape request', timeout, BRIGHTDATA_SCRAPE_TIMEOUT_MS)).toBe(
      'Gemini /scrape request timed out: Bright Data did not answer within 180s',
    );
  });

  it('passes any other failure through unchanged', () => {
    expect(brightdataErrorMessage('Gemini /scrape request', new Error('Brightdata API failed: 500 - x'), 1000)).toBe(
      'Brightdata API failed: 500 - x',
    );
  });
});
