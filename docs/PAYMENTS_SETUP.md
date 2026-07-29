# 付费功能配置指南（RevenueCat + App 内购买，仅 iOS）

代码已就绪（订阅配额 / 后悔卡 / Paywall / webhook），上线前需要按本文完成后台配置。
所有价格、商品 ID、额度常量集中在 `src/config/purchases.js` 与 `functions/index.js` 顶部（两处需保持一致）。

## 商品清单

| 商品 ID | 类型 | 价格 | 说明 |
|---|---|---|---|
| `rmg_pro_monthly` | 自动续订订阅 | $2.99 / 月 | Pro：活跃目标上限 1 → 10 |
| `rmg_pro_6month` | 自动续订订阅 | $14.99 / 6 个月 | 同上 |
| `rmg_pro_annual` | 自动续订订阅 | $24.99 / 年 | 同上（Apple 无 $24.9 价格点，取 $24.99） |
| `rmg_regret_card` | 消耗型 | $0.49 / 张 | 后悔卡：补救昨天的漏打卡（推文未发出时） |

## 1. App Store Connect

前置：Paid Apps Agreement 已签、银行/税务信息已填（否则 App 内拉不到商品）。

1. App（bundle id `com.ai.roastmegoal`）→ 功能 → App 内购买项目：
   - 新建**订阅组** `RoastMe Pro`，组内建三档订阅（上表前三行），三档互为升降级；
   - 新建**消耗型**商品 `rmg_regret_card`；
   - 每个商品填一条本地化名称/描述，状态到 "Ready to Submit" 即可开始沙盒测试。
2. 用户和访问 → 集成 → **App 内购买密钥**：生成并下载 `.p8`（记下 Key ID / Issuer ID，下一步给 RevenueCat）。

## 2. RevenueCat 后台

1. 创建 Project → 添加 iOS App（bundle id `com.ai.roastmegoal`）→ 上传上一步的 `.p8`。
2. Products：录入上表 4 个商品 ID。
3. Entitlements：新建 `pro`，attach 三个订阅商品（**后悔卡不挂 entitlement**，它走 webhook 记账）。
4. Offerings：`default` offering 建三个 package（Monthly / Six Month / Annual），分别挂对应订阅商品。
5. API Keys：复制 iOS **public SDK key**（`appl_` 开头）→ 替换 `src/config/purchases.js` 里的 `RC_API_KEY_IOS` 占位符。
6. Integrations → Webhooks：
   - URL：`https://us-central1-roastmegoals.cloudfunctions.net/revenuecatWebhook`（函数部署后生效）；
   - Authorization header：填 `Bearer <随机长串>`（`openssl rand -hex 32` 生成）；
   - 同一串原样设置到 Firebase：`firebase functions:secrets:set RC_WEBHOOK_TOKEN`。

## 3. Xcode

1. RNFirebaseApp target → Signing & Capabilities → `+ Capability` → **In-App Purchase**。
2. （模拟器测试用）File → New → File → **StoreKit Configuration File**（可勾选 "Sync this file with an app in App Store Connect" 直接同步商品）→ Product → Scheme → Edit Scheme → Run → Options → StoreKit Configuration 选中该文件。此后模拟器即可走完整购买 UI（无真实扣款）。

## 4. 部署

```bash
firebase deploy --only functions,firestore:rules
```

新增云函数：`createTaskSecure`（建目标+配额）、`redeemRegretCard`（用后悔卡）、`revenuecatWebhook`（订阅态落库）、`devGrantEntitlement`（仅模拟器有效，生产自废）。

## 5. 本地开发怎么测（不碰真实支付）

模拟器环境下 Firestore/Functions 连本地模拟器，但 StoreKit/RevenueCat 是真 SDK，两边不互通。
开发阶段一律用假发货函数直接发权益（App 内可临时加调试按钮，或用脚本调用）：

```js
import {httpsCallable} from 'firebase/functions';
import {functions} from './src/services/firebase';
await httpsCallable(functions, 'devGrantEntitlement')({grant: 'pro'});        // 发 30 天 Pro
await httpsCallable(functions, 'devGrantEntitlement')({grant: 'regretCard'}); // 发 1 张后悔卡
await httpsCallable(functions, 'devGrantEntitlement')({grant: 'clear'});      // 清空
```

本地 secrets：`functions/.secret.local` 已含 `RC_WEBHOOK_TOKEN`（模拟器用，与生产的不必一致）。

端到端回归脚本（19 项断言：配额/后悔卡/规则/webhook 幂等）在开发会话的 scratchpad 中，
核心用例见下——手工复测时照此顺序：

1. 免费用户建第 1 个目标成功，第 2 个报 `resource-exhausted`；
2. `devGrantEntitlement('pro')` 后可建到 10 个；
3. 有漏卡日（昨天）时首页出现补救横幅；无卡引导购买、有卡补卡成功且 `regretCards` -1；
4. 同日重复补卡报 `already-exists`；`failures/{taskId}_{date}` 已存在报 `failed-precondition`；
5. 客户端直写 `tasks` / `type:'makeup'` 的 checkin 被规则拒绝；归档任务无法改回 `isActive:true`。

## 6. 真机沙盒端到端（上线前必做一次）

1. 函数与规则已部署、RevenueCat webhook 已配置；
2. 真机 + 沙盒 Apple ID（App Store Connect → 用户和访问 → 沙盒测试员）；
3. **临时注释掉 `src/services/firebase.js` 里 `__DEV__` 的模拟器连接段**（否则购买写到生产、App 读的是本地模拟器）；
4. 购买任一档订阅 → RevenueCat Dashboard 出现交易 → 数秒后 Firestore `profiles/{uid}.subscription` 更新 → App 内目标上限变 10；
5. 沙盒订阅加速续期（月档约 5 分钟一续）可顺带验证 RENEWAL / EXPIRATION 事件回落。

## 已知取舍（MVP）

- 后悔卡只能补**昨天**，且窗口截止于次日 UTC 00:10（北京时间 8:10）定时函数发推前；推文已发出的日期不可补救。
- 匿名游客卸载重装会获得新的免费额度（1 个目标）；已购订阅可通过 Restore Purchases 找回，但**后悔卡余额跟随旧 uid 丢失**（Paywall 已提示游客先登录）。
- 后悔卡退款不做余额回收（claw-back）。
- 普通打卡/冻结卡仍是客户端直写（改装客户端可回填历史日期），后续可迁移到云函数彻底闭合。
