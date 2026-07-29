# X 账号绑定（发推授权）技术方案

> 解决的问题：失败推文执行器 `sendFailureTweets` 依赖 `users/{task.userId}.xRefreshToken`，
> 目前只有「X 登录」用户拥有该字段。游客（匿名）和 Apple 登录用户立的赌注是空头威胁。
> 本方案让任意登录方式的用户都能授权 X 发推能力。

---

## 1. 核心设计决策：授权与身份解耦

**不做** Firebase 身份合并（`linkWithCredential`），**只做发推授权的绑定**。

理由：

1. X 登录走的是自定义 Token（`twitterCustomToken` 签发 `uid = twitter:{id}`），
   自定义 Token 身份**无法**通过 `linkWithCredential` 挂到既有账号上——Firebase 不支持。
   要做身份合并只能推倒现有登录架构。
2. 执行器取 token 的键是 `task.userId`（即当前 uid），与登录方式无关。
   只要把加密的 refresh token 写进**当前用户自己的** `users/{uid}` 文档，执行器零改动。
3. 产品上「用哪个身份登录」和「用哪个 X 账号接受惩罚」本来就是两件事。

因此绑定的本质是：**复用现有 OAuth 授权流程，把凭据存到当前 uid 名下，而不是换一个 uid 登录。**

```mermaid
flowchart LR
    A["App 内点「Connect X」<br/><small>任意登录方式的用户</small>"]
    B["Safari 打开 X 授权页<br/><small>复用 auth.js 的 TWITTER_AUTH_CONFIG<br/>（PKCE + offline.access + tweet.write）</small>"]
    C["云函数 linkXAccount（新增）<br/><small>校验 token → 加密存入 users/{当前uid}<br/>镜像状态到 profiles/{当前uid}</small>"]
    D["执行器 sendFailureTweets<br/><small>零改动，按 task.userId 取 token</small>"]
    A --> B -->|accessToken + refreshToken| C -.-> D
```

---

## 2. 数据模型

### `users/{uid}`（已有，规则不变：客户端不可读写）

新增/复用字段（与 X 登录写入的结构完全一致）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `xRefreshToken` | string | AES-256-GCM 加密的 refresh token（复用现有 `encryptToken`） |
| `twitterId` | string | 绑定的 X 用户 ID，用于「一个 X 账号只绑一个 App 账号」的冲突检测 |
| `screenName` | string | X @handle |
| `updatedAt` | timestamp | |

### `profiles/{uid}`（新增：客户端可读的绑定状态镜像）

`users` 集合藏着加密 token，不能对客户端开读权限；但 UI 需要知道「绑没绑、绑的谁」。
新增一个只由云函数写入的镜像文档：

| 字段 | 类型 | 说明 |
|---|---|---|
| `xLinked` | boolean | 是否已绑定 |
| `xScreenName` | string \| null | 展示用 @handle |
| `xLinkedAt` | timestamp \| null | |

`firestore.rules` 追加：

```
match /profiles/{uid} {
  allow read: if request.auth != null && request.auth.uid == uid;
  allow write: if false; // 仅云函数（admin SDK）写
}
```

---

## 3. 云函数（`functions/index.js` 新增两个 onCall）

### 3.1 `linkXAccount` — 绑定

```
入参:  {accessToken, refreshToken}          // 客户端 authorize() 的结果
前置:  request.auth 必须存在（匿名用户也有 uid，同样适用）
       refreshToken 必填 —— 没有它执行器无法长期代发，缺了就报错让客户端重新授权
流程:
  1. GET /2/users/me 校验 accessToken → 得到 twitterId / username（复用现有逻辑）
  2. 冲突检测: query users where twitterId == 该 id
     - 命中其他 uid（包括 X 登录产生的 twitter:{id} 账号）→ 清除旧文档的
       xRefreshToken 并把对应 profiles 置为未绑定（"新授权夺走绑定"）
       ▸ 原因见 §6：X 对同一 client+user 重新授权会使旧 refresh token 失效，
         旧绑定保留也只会在执行器处报错，不如显式解绑
  3. 写 users/{uid}: {xRefreshToken: encryptToken(...), twitterId, screenName, updatedAt}
  4. 写 profiles/{uid}: {xLinked: true, xScreenName, xLinkedAt}
返回:  {screenName}
密钥:  {secrets: [X_ENC_KEY]}
```

### 3.2 `unlinkXAccount` — 解绑

```
前置:  request.auth 必须存在
流程:
  1. 读 users/{uid}.xRefreshToken，解密后 POST revocationEndpoint 撤销授权（尽力而为，失败不阻断）
  2. 删除 users/{uid} 的 xRefreshToken / twitterId / screenName
  3. 写 profiles/{uid}: {xLinked: false, xScreenName: null}
```

### 3.3 既有 `twitterCustomToken` 的小改动

X 登录本身就是一次隐式绑定，补一行：存 token 的同时**同样写 `profiles/{uid}` 镜像**，
让 X 登录用户的 UI 状态与绑定用户一致。其余逻辑不动。

---

## 4. 客户端

### 4.1 `services/auth.js` 新增

```js
// 绑定：复用 TWITTER_AUTH_CONFIG（scopes 已含 tweet.write + offline.access，无需改）
export async function linkXForTweeting() {
  const r = await authorize(TWITTER_AUTH_CONFIG);
  const link = httpsCallable(functions, 'linkXAccount');
  const {data} = await link({accessToken: r.accessToken, refreshToken: r.refreshToken});
  return data.screenName;
}

export async function unlinkX() { ... }
```

### 4.2 `services/firestore.js` 新增

```js
// 订阅 profiles/{uid}，返回 {xLinked, xScreenName}；UI 实时感知绑定状态变化
export function watchMyProfile(callback) { ... }
```

### 4.3 UI 接入点（两处）

**① CreateTaskScreen 合约弹窗（主转化点）**
用户写了 `failureTweetText` 且未绑定 X 时，「I commit 🔥」上方插入一块提示：

> ⚠️ 你的认输推文现在发不出去 —— [Connect X to make it real]

- 点击走 `linkXForTweeting()`，成功后原地刷新为 `✓ Posts as @handle`；
- **允许跳过**（直接 commit），但赌注标记为未生效——低摩擦优先，
  靠 ② 的常驻提示持续转化。若后续数据表明跳过率过高，再收紧为强制绑定。

**② ProfileScreen 新增「X Account」行**
- 未绑定：`Connect X ›`；已绑定：`@handle · Disconnect`
- 同时是 Home 卡片威慑文案（"💣 Skip a day…"）的跳转目标：
  未绑定用户点威慑条 → 引导到绑定，而不是让威慑沦为空话

---

## 5. 执行器与 rules 改动汇总

| 位置 | 改动 |
|---|---|
| `sendFailureTweets` | **零改动**（按 `users/{task.userId}` 取 token，绑定后自然生效） |
| `firestore.rules` | 新增 `profiles/{uid}` 读己规则（见 §2） |
| `twitterCustomToken` | 登录时补写 profiles 镜像 |

---

## 6. 边界与风险

| 场景 | 处理 |
|---|---|
| 同一 X 账号被第二个 App 账号绑定 | X 对同一 client+user 重新授权会作废旧 refresh token，旧绑定必然失效。方案选择「新授权夺走绑定」：显式清除旧账号绑定并更新其 profiles，UI 能如实显示未绑定，而不是留一个必然失败的假绑定 |
| refresh token 轮换 | X 每次刷新返回新 token 且旧的作废。执行器已处理回存（`index.js:250-255`）；绑定流程写入的是全新授权的 token，无冲突 |
| 授权时用户在 X 授权页取消 | `authorize()` 抛错，客户端 catch 后静默返回（与现有登录取消的处理一致） |
| token 在执行器侧已失效（用户改密码/手动撤销） | 已有兜底：`failures` 文档记录 error，推文跳过。可在 profiles 加 `xTokenInvalid` 标记引导重新绑定（本期可不做，记为后续项） |
| 游客绑定后清 App 数据 | 匿名 uid 丢失，users/{uid} 成孤儿文档，无害。游客升级（Apple link）是独立课题，不在本期范围 |
| 客户端经由云函数传输明文 token | 与现有登录链路同等安全水位：TLS 传输 + 落库前 AES-256-GCM 加密 |

---

## 7. 实施与验证顺序

1. **云函数**：`linkXAccount` / `unlinkXAccount` + `twitterCustomToken` 补镜像（半天）
2. **rules + 客户端 service**：profiles 规则、`linkXForTweeting` / `watchMyProfile`（半天）
3. **UI**：ProfileScreen 行 → CreateTaskScreen 合约提示（1 天）
4. **验证**（全程本地模拟器，X API 走真实网络——现有 X 登录已验证此路径可行）：
   - 游客登录 → 绑定 → Emulator UI 检查 `users/{匿名uid}` 有加密 token、`profiles` 镜像正确
   - 建带赌注任务、不打卡 → `firebase functions:shell` 手动触发 `sendFailureTweets`
     （本地无 pubsub 模拟器，shell 是标准触发方式）→ 确认真实发出推文、`failures` 留痕
   - 用 X 登录同一个 X 账号 → 确认游客账号的绑定被正确清除
   - 解绑 → 确认 revoke 调用与字段清理
