import { NativeModules } from 'react-native';
import { PPOST, proxyRequest } from '../Dashboard/exchange/crypto-exchange-front-end-main/src/api';
import { ensureFusionAllowance, FUSION_SPENDERS } from './FusionAllowance';
import {
  assertPermitSigner,
  assertPermitSingle,
  buildPermitSingle,
  expectedMakerPermit,
} from './fusionPermit2';
import {
  assertEip2612Permit,
  assertEip2612Signer,
  buildEip2612Permit,
  expectedEip2612MakerPermit,
} from './fusionEip2612';

const ROUTER = { usePermit2: false };

export async function prepareFusionPermit2({
  chain, signerChain, chainId, token, amountWei, wallet, permit2Enabled = true,
}) {
  const ask = () => proxyRequest('/v1/swap/1inch/fusion/permit2', PPOST, {
    chain,
    tokenIn: token,
    amount: String(amountWei),
    walletAddress: wallet,
  });

  let { res, err } = await ask();
  if (err || !res) return ROUTER;

  if (res.mode === 'eip2612') {
    const { domain, values } = assertEip2612Permit(res.typedData, { chainId, token, wallet, amountWei });
    const typed = buildEip2612Permit({ domain, wallet, values });
    const result = await NativeModules.TransactionSigner.signTypedData(
      String(signerChain).toLowerCase(),
      wallet,
      JSON.stringify(typed)
    );
    if (!result?.signature) throw new Error('Permit signature was not returned.');
    assertEip2612Signer(typed, result.signature, wallet);
    return {
      usePermit2: false,
      eip2612: { signature: result.signature, ...values },
      makerPermit: expectedEip2612MakerPermit({ wallet, token, values, signature: result.signature }),
    };
  }

  if (!permit2Enabled) return ROUTER;

  if (res.mode === 'approve') {
    const approved = await ensureFusionAllowance(
      token, wallet, String(amountWei), signerChain, chainId, FUSION_SPENDERS.PERMIT2
    );
    if (approved.status !== true) {
      throw approved.error || new Error('Permit2 approval failed.');
    }
    ({ res, err } = await ask());
    if (err || !res) throw new Error('Could not prepare the swap. Please try again.');
    if (res.mode === 'approve') throw new Error('Permit2 approval is not confirmed yet. Please try again.');
  }

  if (res.mode !== 'permit2') return ROUTER;
  if (res.signatureRequired === false) return { usePermit2: true, makerPermit: '0x' };

  const values = assertPermitSingle(res.typedData, { chainId, token, amountWei });
  const typed = buildPermitSingle({ chainId, token, values });
  const result = await NativeModules.TransactionSigner.signTypedData(
    String(signerChain).toLowerCase(),
    wallet,
    JSON.stringify(typed)
  );
  if (!result?.signature) throw new Error('Permit2 signature was not returned.');
  assertPermitSigner(typed, result.signature, wallet);

  return {
    usePermit2: true,
    permit2: { signature: result.signature, ...values },
    makerPermit: expectedMakerPermit({ wallet, token, values, signature: result.signature }),
  };
}
