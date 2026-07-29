import {initializeApp, getApps} from 'firebase/app';
import {
  initializeAuth,
  getReactNativePersistence,
  connectAuthEmulator,
} from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {getStorage, connectStorageEmulator} from 'firebase/storage';
import {getFunctions, connectFunctionsEmulator} from 'firebase/functions';
import {getFirestore, connectFirestoreEmulator} from 'firebase/firestore';

// Firebase 配置 — 从 Firebase Console > 项目设置 > 常规 > 你的应用 中获取
const firebaseConfig = {
  apiKey: 'AIzaSyBOR-x7mWsAn3-lMGtE_i4pWUmZrjdpk60',
  authDomain: 'roastmegoals.firebaseapp.com',
  projectId: 'roastmegoals',
  storageBucket: 'roastmegoals.firebasestorage.app',
  messagingSenderId: '836743750978',
  appId: '1:836743750978:web:aead87f02eed479ae414db',
  measurementId: 'G-EEJJ29T01X',
};

// 防止重复初始化
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

// AsyncStorage 持久化：登录态跨冷启动保留（Web SDK 默认在 RN 中仅内存持久化）
export const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(AsyncStorage),
});
export const storage = getStorage(app);
export const functions = getFunctions(app);
export const db = getFirestore(app);

// 开发模式连接本地模拟器（模拟器地址：Mac 本机 IP，让模拟器里的 App 能访问）
if (__DEV__) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', {disableWarnings: true});
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
}
