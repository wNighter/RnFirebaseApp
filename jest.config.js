const rnPreset = require('@react-native/jest-preset');

module.exports = {
  preset: '@react-native/jest-preset',
  // 这些依赖发布的是未转译的 ESM，需要交给 babel 处理
  transformIgnorePatterns: [
    'node_modules/(?!(react-native|@react-native|@react-native-async-storage|@react-native-community|@react-navigation|react-native-.*|@notifee|firebase|@firebase|@invertase)/)',
  ],
  // 在 RN preset 的 transform 基础上追加 .mjs（@firebase/util 内部引用了 .mjs）
  transform: {
    ...rnPreset.transform,
    '^.+\\.mjs$': 'babel-jest',
  },
  setupFiles: [...(rnPreset.setupFiles ?? []), '<rootDir>/jest.setup.js'],
};
