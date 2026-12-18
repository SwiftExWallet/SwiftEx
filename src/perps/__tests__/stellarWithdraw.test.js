// Withdraw to Stellar: EIP-712 intent (exact bytes), Circle forwarder hook, "Coming soon" while the
// contract is null (nothing signed), and the dev flag (off => no Stellar option anywhere).
import { ethers } from "ethers";
import * as StellarSdk from "@stellar/stellar-sdk/axios";
import fs from "fs";
import path from "path";

const mockNativeSign = jest.fn();
jest.mock("../../utilities/NativeSign", () => ({ nativeSign: (...a) => mockNativeSign(...a) }));

const W = require("../stellar/stellarWithdraw");
const { PERPS_STELLAR_WITHDRAW } = require("../config");

const G = StellarSdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const CONTRACT = "0x1111111111111111111111111111111111111111";
const intent = () =>
  W.buildStellarWithdrawIntent({ contract: CONTRACT, stellarRecipient: G, amount: "10", maxRelayFee: "0.1", nonce: "7", deadline: "1800000000" });

describe("withdraw intent typed data", () => {
  test("domain + message (6-dec units)", () => {
    const t = intent();
    expect(t.primaryType).toBe("StellarWithdraw");
    expect(t.domain).toEqual({ name: "SwiftExStellarWithdraw", version: "1", chainId: 42161, verifyingContract: CONTRACT });
    expect(t.message).toEqual({ stellarRecipient: G, amount: "10000000", maxRelayFee: "100000", nonce: "7", deadline: "1800000000" });
    expect(t.types.StellarWithdraw.map((f) => `${f.type} ${f.name}`)).toEqual([
      "string stellarRecipient",
      "uint256 amount",
      "uint256 maxRelayFee",
      "uint256 nonce",
      "uint256 deadline",
    ]);
  });

  test("digest = keccak256(0x1901 || domainSeparator || structHash), computed by hand", () => {
    const t = intent();
    const k = ethers.utils.keccak256;
    const enc = ethers.utils.defaultAbiCoder;
    const id = (s) => k(ethers.utils.toUtf8Bytes(s));
    const domainSep = k(
      enc.encode(
        ["bytes32", "bytes32", "bytes32", "uint256", "address"],
        [id("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"), id("SwiftExStellarWithdraw"), id("1"), 42161, CONTRACT]
      )
    );
    const typeHash = id("StellarWithdraw(string stellarRecipient,uint256 amount,uint256 maxRelayFee,uint256 nonce,uint256 deadline)");
    const structHash = k(enc.encode(["bytes32", "bytes32", "uint256", "uint256", "uint256", "uint256"], [typeHash, id(G), "10000000", "100000", "7", "1800000000"]));
    const digest = k(ethers.utils.concat(["0x1901", domainSep, structHash]));
    expect(W.stellarWithdrawDigest(t)).toBe(digest);
    // Pinned (any change to the spec changes this; update the PR spec for Hunny too).
    expect(digest).toBe("0x42e26ef2b1e8d11e8734cf95a295d7663fb9f8810879bd8c5634a048d11a2a39");
  });

  test("refuses bad input", () => {
    expect(() => W.buildStellarWithdrawIntent({ contract: null, stellarRecipient: G, amount: "1", maxRelayFee: "0.1", nonce: 1, deadline: 1 })).toThrow(/coming soon/);
    expect(() => W.buildStellarWithdrawIntent({ contract: CONTRACT, stellarRecipient: "GBAD", amount: "1", maxRelayFee: "0.1", nonce: 1, deadline: 1 })).toThrow(/Stellar address/);
    expect(() => W.buildStellarWithdrawIntent({ contract: CONTRACT, stellarRecipient: G, amount: "0.1", maxRelayFee: "0.1", nonce: 1, deadline: 1 })).toThrow(/amount/);
    expect(() => W.buildStellarWithdrawIntent({ contract: CONTRACT, stellarRecipient: G, amount: "1.0000001", maxRelayFee: "0.1", nonce: 1, deadline: 1 })).toThrow(/amount/);
  });

  test("Circle CctpForwarder hook: bytes24(0) | uint32 0 | uint32 56 | strkey", () => {
    const h = ethers.utils.arrayify(W.encodeStellarForwarderHook(G));
    expect(h.length).toBe(32 + 56);
    expect(Array.from(h.slice(0, 28)).every((b) => b === 0)).toBe(true);
    expect(Buffer.from(h.slice(28, 32)).readUInt32BE(0)).toBe(56);
    expect(Buffer.from(h.slice(32)).toString("utf8")).toBe(G);
    expect(StellarSdk.StrKey.isValidEd25519PublicKey(Buffer.from(h.slice(32)).toString("utf8"))).toBe(true);
    expect(() => W.encodeStellarForwarderHook("GABC")).toThrow();
  });
});

describe("Coming soon while the contract is null", () => {
  test("config contract is null -> unavailable, nothing signed", async () => {
    expect(PERPS_STELLAR_WITHDRAW.contract).toBeNull();
    expect(W.stellarWithdrawUnavailable()).toBe("Coming soon");
    await expect(W.signStellarWithdrawIntent({ walletAddress: "0x6ad7a4c1f113f65af139831d7d78eaac6b9a4ea0", typed: intent() })).rejects.toThrow(/coming soon/);
    expect(mockNativeSign).not.toHaveBeenCalled();
  });

  test("with a contract: signs through the app signer and checks the signer locally", async () => {
    const wallet = new ethers.Wallet("0x" + "11".repeat(32));
    const cfg = { ...PERPS_STELLAR_WITHDRAW, contract: CONTRACT };
    const t = intent();
    mockNativeSign.mockImplementationOnce(async ({ typedData }) => ({
      signature: await wallet._signTypedData(typedData.domain, W.STELLAR_WITHDRAW_TYPES, typedData.message),
    }));
    await expect(W.signStellarWithdrawIntent({ walletAddress: wallet.address, typed: t, cfg })).resolves.toMatch(/^0x/);
    expect(mockNativeSign.mock.calls[0][0]).toMatchObject({ type: "eip712", walletAddress: wallet.address });
    // Wrong signer -> refused.
    const other = new ethers.Wallet("0x" + "22".repeat(32));
    mockNativeSign.mockImplementationOnce(async ({ typedData }) => ({ signature: await other._signTypedData(typedData.domain, W.STELLAR_WITHDRAW_TYPES, typedData.message) }));
    await expect(W.signStellarWithdrawIntent({ walletAddress: wallet.address, typed: t, cfg })).rejects.toThrow(/signature check/);
    // Intent for another contract -> refused before signing.
    await expect(W.signStellarWithdrawIntent({ walletAddress: wallet.address, typed: intent(), cfg: { ...cfg, contract: "0x2222222222222222222222222222222222222222" } })).rejects.toThrow(/Wrong contract/);
  });

  test("status stages: Aster paid out -> Sent to Stellar -> Received", () => {
    expect(W.stellarWithdrawStage({})).toBe("requested");
    expect(W.stellarWithdrawStage({ txHash: "0x1" })).toBe("paid");
    expect(W.stellarWithdrawStage({ txHash: "0x1", stellarSentAt: 1 })).toBe("sent");
    expect(W.stellarWithdrawStage({ txHash: "0x1", stellarSentAt: 1, receivedAt: 2 })).toBe("received");
    expect(W.stellarWithdrawStage({ failed: { text: "x" } })).toBe("failed");
  });
});

describe("feature flag", () => {
  const withConfig = (flag, { testnet = false, env = "mainnet" } = {}) => {
    let on;
    jest.isolateModules(() => {
      jest.doMock("../config", () => ({ ...jest.requireActual("../config"), PERPS_STELLAR_FUNDS_ENABLED: flag }));
      jest.doMock("../network", () => ({ ...jest.requireActual("../network"), PERPS_NETWORK: { ...jest.requireActual("../network").PERPS_NETWORK, isTestnet: testnet } }));
      jest.doMock("../../earn/config", () => ({ getEarnEnvironment: () => ({ network: env }) }));
      jest.doMock("../../earn/service", () => ({ signXdr: jest.fn(), submitSigned: jest.fn() }));
      on = require("../stellar/stellarDeposit").isStellarFundsOn();
    });
    return on;
  };

  test("flag on in all builds, deposit still simulate-only", () => {
    const src = fs.readFileSync(path.join(__dirname, "../config.js"), "utf8");
    expect(src).toMatch(/export const PERPS_STELLAR_FUNDS_ENABLED = true;/);
    expect(src).toMatch(/export const PERPS_STELLAR_DEPOSIT_SIMULATE_ONLY = true;/);
  });

  test("off => isStellarFundsOn false; also off on testnet builds", () => {
    expect(withConfig(false)).toBe(false);
    expect(withConfig(true)).toBe(true);
    expect(withConfig(true, { testnet: true })).toBe(false);
    expect(withConfig(true, { env: "testnet" })).toBe(false);
  });

  test("every Stellar entry point in the funds sheets is behind isStellarFundsOn()", () => {
    const src = fs.readFileSync(path.join(__dirname, "../components/FundsSheets.js"), "utf8");
    // Chips: only rendered inside `stellarOn ? (` / `stellarWOn ? (`.
    expect(src.match(/label="Stellar \(USDC\)"/g)).toHaveLength(1);
    expect(src.match(/label="Stellar wallet \(USDC\)"/g)).toHaveLength(1);
    expect(src).toMatch(/\{stellarOn \? \(\s*<Chip\s+theme=\{theme\}\s+label="Stellar \(USDC\)"/);
    expect(src).toMatch(/\{stellarWOn \? \(\s*<Chip\s+theme=\{theme\}\s+label="Stellar wallet \(USDC\)"/);
    // Panels: only when the flag is on AND the Stellar chip is selected.
    expect(src.match(/<StellarDepositPanel/g)).toHaveLength(1);
    expect(src.match(/<StellarWithdrawPanel/g)).toHaveLength(1);
    expect(src).toMatch(/if \(stellarOn && stellarSel\) \{[\s\S]{0,200}<StellarDepositPanel/);
    expect(src).toMatch(/if \(stellarWOn && stellarSel\) \{[\s\S]{0,400}<StellarWithdrawPanel/);
    expect(src).toMatch(/const stellarOn = isStellarFundsOn\(\);/);
    expect(src).toMatch(/const stellarWOn = isStellarFundsOn\(\);/);
    // The only place stellarSel becomes true is a Stellar chip's onPress.
    expect(src.match(/setStellarSel\(true\)/g)).toHaveLength(2);
  });
});
