/** @jest-environment node */
// Live check of the PnL (FIFO cost basis) backend through its public, no-auth endpoint.
// Env vars override the defaults (e.g. to point at staging).
const BASE = (process.env.PNL_API_URL || 'https://folioapi.swiftexwallet.com').replace(/\/+$/, '');
const ADDRESS = process.env.PNL_TEST_ADDRESS || 'GD7WAFACG4USJILJPAWGETIUALIGZG4RB3MSKJU4S7VRNESVLFSQRSJL';

// API takes dd/mm/yy. Fixed start so the test address's past trades are always in range.
const formatDate = d =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(-2)}`;

const getPnl = async address => {
  const url = `${BASE}/pnl-public?address=${address}&from=01/01/24&to=${formatDate(new Date())}&summary=true`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const body = await res.json().catch(() => ({}));
  return { res, body };
};

describe('FIFO cost basis: live /pnl-public API', () => {
  test('OK: /pnl-public returns the PnL summary for a known address', async () => {
    const { res, body } = await getPnl(ADDRESS);
    expect(res.status).toBe(200);
    expect(body && typeof body === 'object' && !Array.isArray(body)).toBe(true);
    expect(body.address).toBe(ADDRESS);
    expect(body.rawCount).toBeGreaterThan(0);
  }, 35000);

  test('FAIL: invalid address -> error, no PnL data', async () => {
    const { res, body } = await getPnl('NOT_A_STELLAR_ADDRESS');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(body.address).toBeUndefined();
  }, 35000);
});
