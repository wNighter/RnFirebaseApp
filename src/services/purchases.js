import Purchases from 'react-native-purchases';
import {
  RC_API_KEY_IOS,
  ENTITLEMENT_PRO,
  PRODUCT_IDS,
} from '../config/purchases';

// RevenueCat 初始化。appUserID 必须用 Firebase uid —— webhook 的 app_user_id
// 就是它，云函数据此把订阅态写回 profiles/{uid}。绝不能落到 RC 匿名 id。
// 登录/换号时重复调用是安全的：已 configure 则走 logIn 切换用户。
let configured = false;
export async function initPurchases(uid) {
  try {
    if (!configured) {
      Purchases.configure({apiKey: RC_API_KEY_IOS, appUserID: uid});
      configured = true;
    } else {
      await Purchases.logIn(uid);
    }
  } catch (e) {
    // 初始化失败不阻塞 App 启动（比如无网），购买入口会再次报错提示
    console.warn('initPurchases failed:', e.message);
  }
}

// 取默认 offering（月/半年/年三档 package），Paywall 渲染用
export async function getProOffering() {
  const offerings = await Purchases.getOfferings();
  return offerings.current;
}

// 购买订阅 package。用户主动取消返回 null，其余错误往上抛。
// 返回 customerInfo 仅用于 UI 即时反馈；权威订阅态由 webhook 写入 profiles。
export async function purchasePackage(pkg) {
  try {
    const {customerInfo} = await Purchases.purchasePackage(pkg);
    return customerInfo;
  } catch (e) {
    if (e.userCancelled) return null;
    throw e;
  }
}

// 购买一张后悔卡（消耗型）。到账走 webhook：profiles/{uid}.regretCards +1。
export async function purchaseRegretCard() {
  const products = await Purchases.getProducts([PRODUCT_IDS.regretCard]);
  if (products.length === 0) {
    throw new Error('Regret Card product not available');
  }
  try {
    await Purchases.purchaseStoreProduct(products[0]);
    return true;
  } catch (e) {
    if (e.userCancelled) return false;
    throw e;
  }
}

export async function restorePurchases() {
  return Purchases.restorePurchases();
}

export function isProFromCustomerInfo(customerInfo) {
  return Boolean(customerInfo?.entitlements?.active?.[ENTITLEMENT_PRO]);
}
