// 内购/订阅统一配置 —— 与 functions/index.js 顶部的同名常量保持一致（改一处必改另一处）。
// RC_API_KEY_IOS 是 RevenueCat 的 iOS public SDK key（appl_ 开头），属公开值，可入库。
// 后台配置完成后把占位符替换为真实 key（RevenueCat → Project → API Keys）。
export const RC_API_KEY_IOS = 'appl_REPLACE_WITH_YOUR_PUBLIC_SDK_KEY';

// RevenueCat Entitlement / Offering 标识
export const ENTITLEMENT_PRO = 'pro';
export const OFFERING_DEFAULT = 'default';

// App Store Connect 商品 ID（订阅组：RoastMe Pro）
export const PRODUCT_IDS = {
  monthly: 'rmg_pro_monthly', // $2.99 / 月
  sixMonth: 'rmg_pro_6month', // $14.99 / 6 个月
  annual: 'rmg_pro_annual', // $24.99 / 年
  regretCard: 'rmg_regret_card', // $0.49 / 张（消耗型）
};

// 活跃目标（isActive == true）数量上限
export const FREE_ACTIVE_TASK_LIMIT = 1;
export const PRO_ACTIVE_TASK_LIMIT = 10;
