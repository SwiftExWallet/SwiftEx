// Stellar account activation: safety checks on the sponsor-built tx + the sign/submit flow (no network).
jest.mock("react-native", () => ({
  NativeModules: { StellarSigner: { signTransactionForNetwork: jest.fn() } },
  View: "View", Text: "Text", StyleSheet: { create: (s) => s, flatten: (s) => s }, TouchableOpacity: "TouchableOpacity",
  Animated: {}, Dimensions: { get: () => ({ width: 100, height: 100 }) }, Platform: { OS: "ios", select: (o) => o.ios },
  BackHandler: {}, ActivityIndicator: "ActivityIndicator", Image: "Image",
}));
jest.mock("react-redux", () => ({ useDispatch: jest.fn(), useSelector: jest.fn() }));
jest.mock("react-native-snackbar", () => ({}));
jest.mock("react-native-responsive-screen", () => ({ widthPercentageToDP: (n) => n, heightPercentageToDP: (n) => n }));
jest.mock("../../../../../../icon", () => "Icon");
jest.mock("../../../../../Modals/TokensQrCode", () => "TokenQrCode");
jest.mock("../../../../../../../assets/Stellar_(XLM).png", () => 1);
jest.mock("../../../../../../utilities/TokenUtils", () => ({ CHAINS: {} }));
jest.mock("../../ExchangeConstants", () => ({ REACT_APP_HOST: "http://host" }));
jest.mock("../../../../../constants", () => ({ STELLAR_URL: { URL: "http://horizon" } }));
jest.mock("../../../../../../components/Redux/actions/type", () => ({
  RAPID_STELLAR: "RAPID_STELLAR", SET_ASSET_DATA: "SET_ASSET_DATA", WALLET_ACTIVATION_SHOW: "WALLET_ACTIVATION_SHOW",
}));
jest.mock("../../apiHelper", () => ({ __esModule: true, default: { patch: jest.fn() } }));
jest.mock("../../components/CustomInfoProvider", () => ({ __esModule: true, default: { show: jest.fn() } }));
const mockServer = { submitTransaction: jest.fn(), loadAccount: jest.fn() };
jest.mock("@stellar/stellar-sdk/axios", () => {
  const actual = jest.requireActual("@stellar/stellar-sdk/axios");
  return { ...actual, Horizon: { ...actual.Horizon, Server: jest.fn(() => mockServer) } };
});

const StellarSdk = require("@stellar/stellar-sdk/axios");
const { NativeModules } = require("react-native");
const apiHelper = require("../../apiHelper").default;
const { assertSafeActivationTx, activateStellarAccountFlow } = require("../WalletActivationComponent");

const { Keypair, Asset, Operation, TransactionBuilder, Account, Networks } = StellarSdk;
const sponsor = Keypair.random();
const user = Keypair.random();
const other = Keypair.random();
const USDC = new Asset("USDC", Keypair.random().publicKey());
const sign = NativeModules.StellarSigner.signTransactionForNetwork;

// ops default to the valid sponsored-activation shape
function build({ source = sponsor, ops, bump } = {}) {
  const b = new TransactionBuilder(new Account(source.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.PUBLIC });
  (ops || validOps()).forEach((o) => b.addOperation(o));
  const tx = b.setTimeout(60).build();
  return bump ? TransactionBuilder.buildFeeBumpTransaction(sponsor, "200", tx, Networks.PUBLIC) : tx;
}
const validOps = () => [
  Operation.beginSponsoringFutureReserves({ sponsoredId: user.publicKey() }),
  Operation.createAccount({ destination: user.publicKey(), startingBalance: "0" }),
  Operation.changeTrust({ asset: USDC, source: user.publicKey() }),
  Operation.endSponsoringFutureReserves({ source: user.publicKey() }),
];
const check = (tx) => () => assertSafeActivationTx(tx, user.publicKey());

describe("Account activation: assertSafeActivationTx", () => {
  test("FAIL: no user key -> \"No Stellar account\"", () => {
    expect(() => assertSafeActivationTx(build(), undefined)).toThrow("No Stellar account");
  });
  test("FAIL: fee-bump tx -> unexpected transaction type", () => {
    expect(check(build({ bump: true }))).toThrow("Activation blocked: unexpected transaction type");
  });
  test("FAIL: user is tx source -> \"paid from your account\"", () => {
    expect(check(build({ source: user }))).toThrow("Activation blocked: transaction would be paid from your account");
  });
  test("FAIL: zero operations -> unexpected number", () => {
    const tx = { source: sponsor.publicKey(), operations: [] };
    expect(check(tx)).toThrow("Activation blocked: unexpected number of operations");
  });
  test("FAIL: 11 operations -> unexpected number", () => {
    const ops = Array.from({ length: 11 }, () => Operation.createAccount({ destination: other.publicKey(), startingBalance: "0" }));
    expect(check(build({ ops }))).toThrow("Activation blocked: unexpected number of operations");
  });
  test("FAIL: payment from user -> unexpected \"payment\" from your account", () => {
    const ops = [Operation.payment({ destination: other.publicKey(), asset: Asset.native(), amount: "1", source: user.publicKey() })];
    expect(check(build({ ops }))).toThrow('Activation blocked: unexpected "payment" from your account');
  });
  test("FAIL: native trustline from user -> invalid trustline", () => {
    // SDK rejects a native changeTrust at build time, so hand the checker the op shape directly.
    const tx = { source: sponsor.publicKey(), operations: [{ type: "changeTrust", source: user.publicKey(), line: Asset.native() }] };
    expect(check(tx)).toThrow("Activation blocked: invalid trustline");
  });
  test("FAIL: sponsoring another account -> \"sponsorship is for another account\"", () => {
    const ops = [Operation.beginSponsoringFutureReserves({ sponsoredId: other.publicKey() })];
    expect(check(build({ ops }))).toThrow("Activation blocked: sponsorship is for another account");
  });
  test("OK: sponsored activation tx passes", () => {
    expect(check(build())).not.toThrow();
  });
});

describe("Account activation: activateStellarAccountFlow", () => {
  const state = { STELLAR_PUBLICK_KEY: user.publicKey(), ETH_KEY: "0xeth" };
  const apiOk = (tx) => ({ success: true, data: { wallet: { xdr: tx.toXDR() } } });
  const run = (dispatch = jest.fn()) => activateStellarAccountFlow({ state, dispatch, showToast: false });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "info").mockImplementation(() => {});
    jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  test("FAIL: API success=false -> \"Funding account failed\"", async () => {
    apiHelper.patch.mockResolvedValue({ success: false });
    await expect(run()).rejects.toThrow("Funding account failed");
    expect(sign).not.toHaveBeenCalled();
  });
  test("FAIL: no XDR in response -> \"Transaction XDR not found\"", async () => {
    apiHelper.patch.mockResolvedValue({ success: true, data: { wallet: {} } });
    await expect(run()).rejects.toThrow("Transaction XDR not found in API response");
  });
  test("FAIL: unsafe XDR -> blocked and signer never called", async () => {
    apiHelper.patch.mockResolvedValue(apiOk(build({ source: user })));
    await expect(run()).rejects.toThrow("Activation blocked: transaction would be paid from your account");
    expect(sign).toHaveBeenCalledTimes(0);
  });
  test("FAIL: signer returns nothing -> \"did not return signedXDR\"", async () => {
    apiHelper.patch.mockResolvedValue(apiOk(build()));
    sign.mockResolvedValue({});
    await expect(run()).rejects.toThrow("Native signer did not return signedXDR");
    expect(mockServer.submitTransaction).not.toHaveBeenCalled();
  });
  test("FAIL: signer returns a different tx -> \"Signer changed the activation transaction\"", async () => {
    apiHelper.patch.mockResolvedValue(apiOk(build()));
    const swapped = build({ ops: [...validOps(), Operation.createAccount({ destination: other.publicKey(), startingBalance: "0" })] });
    sign.mockResolvedValue({ signedXDR: swapped.toXDR() });
    await expect(run()).rejects.toThrow("Signer changed the activation transaction");
    expect(mockServer.submitTransaction).not.toHaveBeenCalled();
  });
  test("FAIL: user signature missing -> \"Missing or invalid activation signature\"", async () => {
    const tx = build();
    apiHelper.patch.mockResolvedValue(apiOk(tx));
    tx.sign(sponsor); // sponsor only
    sign.mockResolvedValue({ signedXDR: tx.toXDR() });
    await expect(run()).rejects.toThrow(`Missing or invalid activation signature: ${user.publicKey()}`);
    expect(mockServer.submitTransaction).not.toHaveBeenCalled();
  });
  test("OK: signed by sponsor and user -> submitted", async () => {
    const tx = build();
    apiHelper.patch.mockResolvedValue(apiOk(tx));
    const signed = TransactionBuilder.fromXdr(tx.toXDR(), Networks.PUBLIC);
    signed.sign(sponsor, user);
    sign.mockResolvedValue({ signedXDR: signed.toXDR() });
    mockServer.submitTransaction.mockResolvedValue({ successful: true });
    mockServer.loadAccount.mockResolvedValue({ balances: [] });
    const dispatch = jest.fn();
    await run(dispatch);
    expect(mockServer.submitTransaction).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      type: "RAPID_STELLAR",
      payload: { ETH_KEY: "0xeth", STELLAR_PUBLICK_KEY: user.publicKey(), STELLAR_ADDRESS_STATUS: true },
    });
  });
});
