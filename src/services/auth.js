import {
  signInWithCredential,
  signInWithCustomToken,
  signInAnonymously,
  OAuthProvider,
  updateProfile,
  signOut as firebaseSignOut,
  onAuthStateChanged as firebaseOnAuthStateChanged,
} from 'firebase/auth';
import {httpsCallable} from 'firebase/functions';
import appleAuth from '@invertase/react-native-apple-authentication';
import {authorize} from 'react-native-app-auth';
import CryptoJS from 'crypto-js';
import {auth, functions} from './firebase';

// ─── Twitter OAuth 2.0 配置 ──────────────────────────────────────────────────
// Client ID 从 Twitter Developer Portal 获取
// 回调地址需要在 Twitter App 设置里添加：com.ai.roastmegoal://oauth/twitter
const TWITTER_AUTH_CONFIG = {
  clientId: 'ZjRQOTNTMWpUVlI3QTQwM05oSk06MTpjaQ',
  redirectUrl: 'com.ai.roastmegoal://oauth/twitter',
  // tweet.write 是失败惩罚（D-1）代用户发认输推文所必需；
  // media.write 让执行器能把认输推文的配图一并上传（缺它则配图降级为纯文字推文）；
  // offline.access 让授权返回 refreshToken，供云端定时刷新 access token。
  scopes: ['tweet.read', 'tweet.write', 'media.write', 'users.read', 'offline.access'],
  serviceConfiguration: {
    authorizationEndpoint: 'https://twitter.com/i/oauth2/authorize',
    tokenEndpoint: 'https://api.twitter.com/2/oauth2/token',
    revocationEndpoint: 'https://api.twitter.com/2/oauth2/revoke',
  },
  usePKCE: true,
  clientAuthMethod: 'post',
};

// ─── Apple Sign-In ───────────────────────────────────────────────────────────
export async function signInWithApple() {
  const rawNonce = Math.random().toString(36).substring(2, 18);
  const hashedNonce = CryptoJS.SHA256(rawNonce).toString(CryptoJS.enc.Hex);

  const appleAuthRequest = await appleAuth.performRequest({
    requestedOperation: appleAuth.Operation.LOGIN,
    requestedScopes: [appleAuth.Scope.EMAIL, appleAuth.Scope.FULL_NAME],
    nonce: hashedNonce,
  });

  if (!appleAuthRequest.identityToken) {
    throw new Error('Apple Sign-In failed: no identity token returned');
  }

  const provider = new OAuthProvider('apple.com');
  const credential = provider.credential({
    idToken: appleAuthRequest.identityToken,
    rawNonce,
  });

  return signInWithCredential(auth, credential);
}

// ─── Twitter Sign-In ─────────────────────────────────────────────────────────
export async function signInWithTwitter() {
  // 1. 打开 Twitter 授权页（Safari View Controller）
  const authResult = await authorize(TWITTER_AUTH_CONFIG);

  // 2. 用 access token 调用 Cloud Function 换取 Firebase 自定义 Token；
  //    同时把 refreshToken 交给云端加密存储，供失败惩罚定时函数（D-1）后续代发推文。
  const getCustomToken = httpsCallable(functions, 'twitterCustomToken');
  const {data} = await getCustomToken({
    accessToken: authResult.accessToken,
    refreshToken: authResult.refreshToken,
  });

  // 3. 用自定义 Token 登录 Firebase
  const credential = await signInWithCustomToken(auth, data.token);

  // 4. 把 Twitter 返回的头像/昵称同步到 Firebase user profile
  const updates = {};
  if (data.name && !credential.user.displayName) {
    updates.displayName = data.name;
  }
  if (data.photoURL && !credential.user.photoURL) {
    updates.photoURL = data.photoURL;
  }
  if (Object.keys(updates).length > 0) {
    await updateProfile(credential.user, updates);
  }

  return credential;
}

// ─── 游客模式（A-2）───────────────────────────────────────────────────────────
// Firebase 匿名登录：先体验后注册。失败推文机制需要 X 授权，
// 游客创建带赌注的目标时是自然的绑定时机（后续可用 linkWithCredential 升级）。
export async function signInAsGuest() {
  return signInAnonymously(auth);
}

export function isGuest() {
  return auth.currentUser?.isAnonymous === true;
}

// ─── X 账号绑定（发推授权，与登录身份解耦） ────────────────────────────────────
// 任意登录方式（含游客）都可绑定：走同一套 OAuth 授权拿 token，
// 交给云函数 linkXAccount 加密存到当前 uid 名下 —— 不改变 Firebase 登录身份。
// 绑定状态用 firestore.js 的 watchMyProfile 订阅（profiles/{uid} 镜像）。
export async function linkXForTweeting() {
  const authResult = await authorize(TWITTER_AUTH_CONFIG);
  const link = httpsCallable(functions, 'linkXAccount');
  const {data} = await link({
    accessToken: authResult.accessToken,
    refreshToken: authResult.refreshToken,
  });
  return data.screenName;
}

export async function unlinkX() {
  const unlink = httpsCallable(functions, 'unlinkXAccount');
  await unlink();
}

// ─── 登出 ─────────────────────────────────────────────────────────────────────
export async function signOut() {
  return firebaseSignOut(auth);
}

// ─── 工具函数 ─────────────────────────────────────────────────────────────────
export function getCurrentUser() {
  return auth.currentUser;
}

export function onAuthStateChanged(callback) {
  return firebaseOnAuthStateChanged(auth, callback);
}
