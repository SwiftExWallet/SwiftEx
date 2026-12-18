import { ethers } from 'ethers';

export const FUSION_PERMIT2_ENABLED = true;

export const PERMIT2_ADDRESS = '0x000000000022d473030f116ddee9f6b43ac78ba3';
export const ONEINCH_LOP = '0x111111125421ca6dc452d289314280a0f8842a65';

export const PERMIT2_MAX_VALIDITY_SEC = 60 * 60;
const MIN_REMAINING_SEC = 60;

const MAX_UINT48 = (1n << 48n) - 1n;

export const PERMIT_SINGLE_TYPES = {
  PermitSingle: [
    { name: 'details', type: 'PermitDetails' },
    { name: 'spender', type: 'address' },
    { name: 'sigDeadline', type: 'uint256' },
  ],
  PermitDetails: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint160' },
    { name: 'expiration', type: 'uint48' },
    { name: 'nonce', type: 'uint48' },
  ],
};
const EIP712_DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

const lc = (a) => String(a ?? '').toLowerCase();
const fail = (msg) => { throw new Error(`Swap blocked: ${msg}`); };
const uint = (v, what) => {
  const s = String(v ?? '');
  if (!/^\d{1,78}$/.test(s)) fail(`malformed Permit2 ${what}`);
  return BigInt(s);
};
const sameFields = (a, b) => Array.isArray(a) && a.length === b.length
  && a.every((f, i) => f?.name === b[i].name && f?.type === b[i].type);

export const assertPermitSingle = (typedData, { chainId, token, amountWei, nowSec = Math.floor(Date.now() / 1000) }) => {
  if (!typedData?.domain || !typedData?.message || !typedData?.types) fail('malformed Permit2 request');
  const { domain, types, message: m, primaryType } = typedData;
  if (primaryType !== 'PermitSingle') fail(`unexpected Permit2 type ${primaryType}`);
  if (domain.name !== 'Permit2') fail('Permit2 request is for another contract');
  if (lc(domain.verifyingContract) !== PERMIT2_ADDRESS) fail('Permit2 request is for another contract');
  if (Number(domain.chainId) !== Number(chainId)) fail('Permit2 request is for another chain');
  if (domain.version !== undefined || domain.salt !== undefined) fail('malformed Permit2 request');
  if (!sameFields(types.PermitSingle, PERMIT_SINGLE_TYPES.PermitSingle)
    || !sameFields(types.PermitDetails, PERMIT_SINGLE_TYPES.PermitDetails)) {
    fail('malformed Permit2 request');
  }
  if (lc(m.spender) !== ONEINCH_LOP) fail('Permit2 request gives your tokens to an unknown contract');
  const d = m.details || {};
  if (lc(d.token) !== lc(token)) fail('Permit2 request is for a different token');
  const amount = uint(d.amount, 'amount');
  if (amount !== BigInt(String(amountWei))) fail('Permit2 request is for a different amount than you entered');
  const expiration = uint(d.expiration, 'expiration');
  const sigDeadline = uint(m.sigDeadline, 'deadline');
  const nonce = uint(d.nonce, 'nonce');
  if (nonce > MAX_UINT48) fail('malformed Permit2 nonce');
  const now = BigInt(nowSec);
  for (const t of [expiration, sigDeadline]) {
    if (t <= now + BigInt(MIN_REMAINING_SEC)) fail('Permit2 request has expired');
    if (t > now + BigInt(PERMIT2_MAX_VALIDITY_SEC)) fail('Permit2 request lasts too long');
  }
  return {
    amount: amount.toString(),
    expiration: expiration.toString(),
    nonce: nonce.toString(),
    sigDeadline: sigDeadline.toString(),
  };
};

export const buildPermitSingle = ({ chainId, token, values }) => ({
  primaryType: 'PermitSingle',
  types: { EIP712Domain: EIP712_DOMAIN, ...PERMIT_SINGLE_TYPES },
  domain: {
    name: 'Permit2',
    chainId: Number(chainId),
    verifyingContract: ethers.utils.getAddress(PERMIT2_ADDRESS),
  },
  message: {
    details: {
      token: ethers.utils.getAddress(token),
      amount: values.amount,
      expiration: values.expiration,
      nonce: values.nonce,
    },
    spender: ethers.utils.getAddress(ONEINCH_LOP),
    sigDeadline: values.sigDeadline,
  },
});

export const assertPermitSigner = (typed, signature, wallet) => {
  let signer;
  try {
    signer = ethers.utils.verifyTypedData(typed.domain, PERMIT_SINGLE_TYPES, typed.message, signature);
  } catch (e) {
    throw new Error('Permit2 signature could not be checked.');
  }
  if (lc(signer) !== lc(wallet)) throw new Error('Permit2 signature is not from your wallet.');
};

export const expectedMakerPermit = ({ wallet, token, values, signature }) => {
  const { r, _vs: vs } = ethers.utils.splitSignature(signature);
  const permit = ethers.utils.defaultAbiCoder.encode(
    [
      'address',
      'tuple(tuple(address token,uint160 amount,uint48 expiration,uint48 nonce) details,address spender,uint256 sigDeadline)',
      'bytes',
    ],
    [
      ethers.utils.getAddress(wallet),
      [
        [ethers.utils.getAddress(token), values.amount, values.expiration, values.nonce],
        ethers.utils.getAddress(ONEINCH_LOP),
        values.sigDeadline,
      ],
      ethers.utils.hexConcat([r, vs]),
    ],
  );
  return lc(ethers.utils.hexConcat([token, permit]));
};
