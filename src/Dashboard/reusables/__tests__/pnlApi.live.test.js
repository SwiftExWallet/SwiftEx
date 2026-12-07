/** @jest-environment node */
// Live check of the PnL (FIFO cost basis) backend. Runs only when PNL_API_URL and PNL_TEST_ADDRESS are set.
const BASE = (process.env.PNL_API_URL || '').replace(/\/+$/, '');
const ADDRESS = process.env.PNL_TEST_ADDRESS;
const TOKEN = process.env.PNL_API_TOKEN;
const run = BASE && ADDRESS ? describe : describe.skip;

// Same dd/mm/yy format as PnlOverView.js formatDate.
const formatDate = d =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(-2)}`;

const getPnl = async address => {
  const to = new Date();
  const from = new Date();
  from.setDate(to.getDate() - 30);
  const url = `${BASE}/pnl?address=${address}&from=${formatDate(from)}&to=${formatDate(to)}&nocache=true&summary=false`;
  const res = await fetch(url, {
    headers: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {},
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.json().catch(() => ({}));
  return { res, body };
};

run('FIFO cost basis: live /pnl API', () => {
  test('OK: /pnl returns success with a non-empty data object', async () => {
    const { res, body } = await getPnl(ADDRESS);
    // raw body is the PnL object itself; the app's {success,data} wrapper comes from apiHelper
    expect(res.status).toBe(200);
    expect(body && typeof body === 'object' && !Array.isArray(body)).toBe(true);
    expect(Object.keys(body).length).toBeGreaterThan(0);
  }, 35000);

  test('FAIL: invalid address -> no successful data', async () => {
    const { res, body } = await getPnl('NOT_A_STELLAR_ADDRESS');
    expect(res.status < 200 || res.status > 299 || Object.keys(body).length === 0).toBe(true);
  }, 35000);
});
