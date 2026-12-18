import { ethers } from 'ethers';

export const FUSION_EIP2612_ENABLED = true;

export const ONEINCH_LOP = '0x111111125421ca6dc452d289314280a0f8842a65';

export const EIP2612_MAX_VALIDITY_SEC = 60 * 60;
const MIN_REMAINING_SEC = 60;

export const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};
const EIP712_DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

const lc = (a) => String(a ?? '').toLowerCase();
const fail = (msg) => { throw new Error(`Swap blocked: ${msg}`); };
const uint = (v, what) => {
  const s = String(v ?? '');
  if (!/^\d{1,78}$/.test(s)) fail(`malformed permit ${what}`);
  return BigInt(s);
};
const sameFields = (a, b) => Array.isArray(a) && a.length === b.length
  && a.every((f, i) => f?.name === b[i].name && f?.type === b[i].type);

export const assertEip2612Permit = (typedData, {
  chainId, token, wallet, amountWei, nowSec = Math.floor(Date.now() / 1000),
}) => {
  if (!typedData?.domain || !typedData?.message || !typedData?.types) fail('malformed permit request');
  const { domain, types, message: m, primaryType } = typedData;
  if (primaryType !== 'Permit') fail(`unexpected permit type ${primaryType}`);
  if (lc(domain.verifyingContract) !== lc(token)) fail('permit is for a different token');
  if (Number(domain.chainId) !== Number(chainId)) fail('permit is for another chain');
  if (typeof domain.name !== 'string' || typeof domain.version !== 'string') fail('malformed permit request');
  if (domain.salt !== undefined) fail('malformed permit request');
  if (!sameFields(types.Permit, PERMIT_TYPES.Permit)) fail('malformed permit request');
  if (lc(m.owner) !== lc(wallet)) fail('permit is not for your wallet');
  if (lc(m.spender) !== ONEINCH_LOP) fail('permit gives your tokens to an unknown contract');
  const value = uint(m.value, 'amount');
  if (value !== BigInt(String(amountWei))) fail('permit is for a different amount than you entered');
  const nonce = uint(m.nonce, 'nonce');
  const deadline = uint(m.deadline, 'deadline');
  const now = BigInt(nowSec);
  if (deadline <= now + BigInt(MIN_REMAINING_SEC)) fail('permit request has expired');
  if (deadline > now + BigInt(EIP2612_MAX_VALIDITY_SEC)) fail('permit request lasts too long');
  return {
    domain: {
      name: domain.name,
      version: domain.version,
      chainId: Number(chainId),
      verifyingContract: ethers.utils.getAddress(token),
    },
    values: { value: value.toString(), nonce: nonce.toString(), deadline: deadline.toString() },
  };
};

export const buildEip2612Permit = ({ domain, wallet, values }) => ({
  primaryType: 'Permit',
  types: { EIP712Domain: EIP712_DOMAIN, ...PERMIT_TYPES },
  domain,
  message: {
    owner: ethers.utils.getAddress(wallet),
    spender: ethers.utils.getAddress(ONEINCH_LOP),
    value: values.value,
    nonce: values.nonce,
    deadline: values.deadline,
  },
});

export const assertEip2612Signer = (typed, signature, wallet) => {
  let signer;
  try {
    signer = ethers.utils.verifyTypedData(typed.domain, PERMIT_TYPES, typed.message, signature);
  } catch (e) {
    throw new Error('Permit signature could not be checked.');
  }
  if (lc(signer) !== lc(wallet)) throw new Error('Permit signature is not from your wallet.');
};

export const expectedEip2612MakerPermit = ({ wallet, token, values, signature }) => {
  const { v, r, s } = ethers.utils.splitSignature(signature);
  const permit = ethers.utils.defaultAbiCoder.encode(
    ['address', 'address', 'uint256', 'uint256', 'uint8', 'bytes32', 'bytes32'],
    [
      ethers.utils.getAddress(wallet),
      ethers.utils.getAddress(ONEINCH_LOP),
      values.value,
      values.deadline,
      v,
      r,
      s,
    ],
  );
  return lc(ethers.utils.hexConcat([token, permit]));
};
