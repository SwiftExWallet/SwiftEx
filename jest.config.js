module.exports = {
  preset: 'react-native',
  // renders the full native app; not runnable under plain Jest
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/__tests__/App.test.tsx'],
  moduleNameMapper: {'^@env$': '<rootDir>/jest/env.js'},
  // @stellar/stellar-sdk pulls in ESM-only deps (uint8array-extras, @exodus, @noble); let Babel transform them.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|uint8array-extras|@exodus|@stellar|@noble)/)',
  ],
};
