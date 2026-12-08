import AsyncStorageLib from "@react-native-async-storage/async-storage";
import { DevSettings } from "react-native";
import { restart as stallionRestart } from "react-native-stallion";

export const MAINNET = "MAINNET";
export const TESTNET = "TESTNET";
export const DEFAULT_ENVIRONMENT = MAINNET;
const STORAGE_KEY = "APP_ENVIRONMENT";
const normalize = (value) => (value === TESTNET ? TESTNET : MAINNET);
export const getAppEnvironment = () => normalize(global.__SWIFTEX_APP_ENV__ || DEFAULT_ENVIRONMENT);
let loading = null;
export const loadAppEnvironment = () => {
  if (!loading) {
    loading = AsyncStorageLib.getItem(STORAGE_KEY)
      .then((stored) => {
        global.__SWIFTEX_APP_ENV__ = normalize(stored);
      })
      .catch(() => {
        global.__SWIFTEX_APP_ENV__ = DEFAULT_ENVIRONMENT;
      })
      .then(() => global.__SWIFTEX_APP_ENV__);
  }
  return loading;
};

const reloadApp = () => {
  if (__DEV__) {
    DevSettings.reload("App environment changed");
  } else {
    stallionRestart();
  }
};

export const setAppEnvironmentAndRestart = async (env) => {
  const next = normalize(env);
  await AsyncStorageLib.setItem(STORAGE_KEY, next);
  reloadApp();
};
