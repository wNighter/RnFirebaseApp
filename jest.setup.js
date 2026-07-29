// 原生模块在 Jest 环境下的 mock
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest'),
);
jest.mock('@notifee/react-native', () =>
  require('@notifee/react-native/jest-mock'),
);
jest.mock('react-native-app-auth', () => ({
  authorize: jest.fn(() => Promise.resolve({})),
}));
jest.mock('@invertase/react-native-apple-authentication', () => ({
  appleAuth: {},
  default: {isSupported: false, Operation: {}, Scope: {}},
}));
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(() => Promise.resolve({didCancel: true})),
}));
jest.mock('react-native-purchases', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(),
    logIn: jest.fn(() => Promise.resolve({})),
    getOfferings: jest.fn(() => Promise.resolve({current: null})),
    purchasePackage: jest.fn(() => Promise.resolve({customerInfo: {}})),
    getProducts: jest.fn(() => Promise.resolve([])),
    purchaseStoreProduct: jest.fn(() => Promise.resolve({})),
    restorePurchases: jest.fn(() => Promise.resolve({})),
  },
}));
