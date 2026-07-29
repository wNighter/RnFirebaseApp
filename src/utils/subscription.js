import {
  FREE_ACTIVE_TASK_LIMIT,
  PRO_ACTIVE_TASK_LIMIT,
} from '../config/purchases';

// 订阅是否有效的全 App 统一口径：profiles/{uid}.subscription.expiresAt 未过期。
// 与云函数 isProSubscription 保持同一判定（不单看 active 布尔，防 webhook 事件延迟）。
export function isProActive(profile) {
  const expiresAt = profile?.subscription?.expiresAt;
  return typeof expiresAt?.toMillis === 'function' && expiresAt.toMillis() > Date.now();
}

export function activeTaskLimit(profile) {
  return isProActive(profile) ? PRO_ACTIVE_TASK_LIMIT : FREE_ACTIVE_TASK_LIMIT;
}

export function regretCardsOf(profile) {
  const n = profile?.regretCards;
  return typeof n === 'number' && n > 0 ? n : 0;
}
