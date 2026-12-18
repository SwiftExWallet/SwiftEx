import { NativeModules } from 'react-native';
import { ethers } from 'ethers';
import { CHAINS, isNativeTokenAddress } from './TokenUtils';
import { createRpcPool } from './rpcPool';

const APPROVE_FAILED = 'Token approval transaction failed.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isInsufficientFunds = (e) =>
  e?.code === 'INSUFFICIENT_FUNDS' || /insufficient funds/i.test(String(e?.message || ''));
const isAlreadyKnown = (e) =>
  /already known|known transaction|already imported|alreadyknown/i.test(String(e?.body || e?.message || ''));

export const FUSION_SPENDERS = Object.freeze({
  LOP: '0x111111125421ca6dc452d289314280a0f8842a65',
  PERMIT2: '0x000000000022d473030f116ddee9f6b43ac78ba3',
});

export async function ensureFusionAllowance(tokenAddress, walletAddress, amountBN, provider, chainId, spender = FUSION_SPENDERS.LOP) {
  try {
    if (!Object.values(FUSION_SPENDERS).includes(String(spender).toLowerCase())) {
      throw new Error('Unknown approval spender.');
    }
    const limitOrderProtocol = String(spender).toLowerCase();
    const erc20AllowanceAbi = [
      'function allowance(address owner, address spender) view returns (uint256)',
      'function approve(address spender, uint256 amount) returns (bool)',
    ];

    if (tokenAddress.toLowerCase() === isNativeTokenAddress.toLowerCase()) {
      return { status: true, error: 'No approval required.' };
    }

    // All RPC calls rotate over the chain's primary RPC + backupRPCUrls.
    const pool = createRpcPool(CHAINS[provider], chainId);
    const iface = new ethers.utils.Interface(erc20AllowanceAbi);
    const readAllowance = () => pool.call((p) =>
      new ethers.Contract(tokenAddress, erc20AllowanceAbi, p).allowance(walletAddress, limitOrderProtocol));

    const allowance = await readAllowance();
    if (ethers.BigNumber.from(allowance).gte(amountBN)) {
      return { status: true, alreadyApproved: true };
    }

    // Poll for 2 confirmations, rotating endpoints each poll. If no receipt can be read,
    // fall back to the on-chain allowance: the approval counts only if it actually changed.
    const waitForApprove = async (hash, approveAmount) => {
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        try {
          const receipt = await pool.call((p) => p.getTransactionReceipt(hash));
          if (receipt?.blockNumber) {
            if (receipt.status === 0) throw new Error(APPROVE_FAILED);
            const head = await pool.call((p) => p.getBlockNumber());
            if (head - receipt.blockNumber + 1 >= 2) return;
          }
        } catch (error) {
          if (error?.message === APPROVE_FAILED) throw error;
          console.info('[ensureFusionAllowance] Receipt poll failed:', error?.message);
        }
        await sleep(3000);
      }
      console.info('[ensureFusionAllowance] No receipt in time, checking allowance');
      const target = ethers.BigNumber.from(approveAmount);
      for (let i = 0; i < 10; i++) {
        try {
          const current = ethers.BigNumber.from(await readAllowance());
          if (target.isZero() ? current.isZero() : current.gte(target)) return;
        } catch (error) {
          console.info('[ensureFusionAllowance] Allowance check failed:', error?.message);
        }
        await sleep(3000);
      }
      throw new Error('Token approval was sent but could not be confirmed. Please try again.');
    };

    const sendApprove = async (approveAmount) => {
      const data = iface.encodeFunctionData('approve', [limitOrderProtocol, approveAmount]);

      let gasLimit = ethers.BigNumber.from('100000');
      try {
        const estimatedGas = await pool.call(
          (p) => p.estimateGas({ from: walletAddress, to: tokenAddress, data, value: 0 }),
          { isFinal: isInsufficientFunds }
        );
        gasLimit = estimatedGas.mul(120).div(100);
      } catch (error) {
        console.info('[ensureFusionAllowance] Gas estimation failed:', error);
        if (isInsufficientFunds(error)) throw error;
      }

      const nonce = await pool.call((p) => p.getTransactionCount(walletAddress, 'pending'));
      const feeData = await pool.call((p) => p.getFeeData());
      let gasPrice;
      if (feeData.gasPrice) {
        gasPrice = feeData.gasPrice;
      } else if (feeData.maxFeePerGas) {
        gasPrice = feeData.maxFeePerGas;
      } else if (feeData.lastBaseFeePerGas) {
        gasPrice = feeData.lastBaseFeePerGas.add(
          feeData.maxPriorityFeePerGas || ethers.utils.parseUnits('2', 'gwei')
        );
      } else {
        gasPrice = await pool.call((p) => p.getGasPrice());
      }
      gasPrice = gasPrice.mul(120).div(100);

      const transaction = {
        nonce: ethers.utils.hexlify(nonce),
        gasPrice: ethers.utils.hexlify(gasPrice),
        gasLimit: ethers.utils.hexlify(gasLimit),
        to: tokenAddress,
        value: '0x0',
        data,
      };

      const signedTx = await NativeModules.TransactionSigner.signTransaction(
        'eth',
        walletAddress,
        JSON.stringify(transaction),
        chainId
      );
      let rawTransaction = signedTx.signedTx;
      if (rawTransaction.startsWith('0x0x')) {
        rawTransaction = rawTransaction.replace(/^0x/, '');
      }

      // Same signed tx on every endpoint, so retrying elsewhere can't double-send.
      const localHash = ethers.utils.keccak256(rawTransaction);
      const hash = await pool.call(async (p) => {
        try {
          return await p.send('eth_sendRawTransaction', [rawTransaction]);
        } catch (error) {
          if (isAlreadyKnown(error)) return localHash;
          throw error;
        }
      }, { isFinal: isInsufficientFunds });
      await waitForApprove(hash, approveAmount);
      return hash;
    };

    // Tokens like USDT reject changing a non-zero allowance to another non-zero value.
    if (!ethers.BigNumber.from(allowance).isZero()) {
      await sendApprove(0);
    }
    const txHash = await sendApprove(ethers.BigNumber.from(amountBN));
    return { status: true, txHash };
  } catch (error) {
    console.error('[ensureFusionAllowance] Error:', error);
    return { status: false, txHash: null, error };
  }
}
