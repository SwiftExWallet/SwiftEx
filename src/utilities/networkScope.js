import { ENVIRONMENT } from "../Dashboard/constants";

export const IS_TESTNET = ENVIRONMENT === "TESTNET";

export const scopedKey = (key) => (IS_TESTNET ? `${key}_TESTNET` : key);
