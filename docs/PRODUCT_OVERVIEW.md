# GoalRoast 产品模块与流程图解

> `com.ai.roastmegoal` · React Native 0.86（新架构） + Firebase
> 依据 2026-07-02 的代码现状整理，覆盖 `src/`（screens · services · navigation · components）与 `functions/` 全部业务代码。

「让朋友嘲讽你的目标」—— 一款带社交惩罚机制的目标打卡 App：设一个目标、定好打卡周期，坚持每天打卡；一旦放弃，预先写好的"认输推文"就会替你公开发到 X（Twitter）上。

- UI：React Native（新架构）
- 导航：React Navigation（Stack + Bottom Tabs）
- 后端：Firebase 全家桶（Auth / Firestore / Storage / Functions）
- 登录：Apple / X OAuth
- 开发环境：本地 Firebase 模拟器

---

## 目录

1. [三个核心概念](#三个核心概念)
2. [整体架构](#整体架构)
3. [阶段一 · 启动与登录](#阶段一--启动与登录)
4. [阶段二 · 首页打卡主循环](#阶段二--首页打卡主循环产品心脏)
5. [阶段三 · 创建目标](#阶段三--创建目标)
6. [页面模块一览](#页面模块一览)
7. [服务层与云函数](#服务层与云函数)
8. [数据模型](#数据模型)
9. [现状与待完善](#现状与待完善)

---

## 三个核心概念

整个产品围绕这三样东西转，理解了它们就理解了所有页面在做什么。

| 概念 | 说明 |
|---|---|
| **目标 Task** | 用户承诺要做的事，比如"晨跑 5km"。包含**截止日期**（deadline）和**打卡周期**（`cycleDays`，一周里哪几天需要打卡），存在 Firestore 的 `tasks` 集合里。 |
| **打卡 Check-in** | 在"打卡日"当天完成一次确认，每个任务每天最多一条，以 `YYYY-MM-DD` 日期字符串去重。可附文字和照片，存在 `checkins` 集合。这是用户每天打开 App 的唯一理由。 |
| **失败惩罚 Roast** | 创建目标时可预写一条 ≤280 字的"失败推文"和配图。产品设定是：中断打卡时公开发出去，用社交压力逼你坚持——这也是名字 **GoalRoast**（被朋友烤）的由来。 |

---

## 整体架构

典型的「RN 客户端 + Firebase Serverless」结构：客户端直连 Firestore / Storage 读写数据，只有 Twitter 登录这类需要保密密钥的操作才经过 Cloud Functions。

```mermaid
flowchart TD
    A["页面层 · 5 个 Screen<br/><small>Login / Home / CreateTask / TaskHistory / Profile</small>"]
    B["导航层 · AppNavigator<br/><small>Stack（登录墙）+ Bottom Tabs（Home / Me）</small>"]
    C["服务层 · src/services<br/><small>auth.js · firestore.js · storage.js · firebase.js</small>"]
    D["Firebase 后端<br/><small>Auth · Firestore · Storage · Cloud Functions</small>"]
    E["外部服务 · X (Twitter) API<br/><small>OAuth 2.0 授权 + /2/users/me</small>"]

    A -->|调用| B
    B -->|依赖| C
    C -->|Firebase JS SDK| D
    D -->|仅 Twitter 登录时| E
```

> 开发模式（`__DEV__`）下 `firebase.js` 会把 Auth、Firestore、Functions 全部连到本机模拟器（端口 9099 / 8080 / 5001），线上数据不受开发影响。

---

## 阶段一 · 启动与登录

App 启动后第一件事是判断"你是谁"。`AppNavigator` 监听 Firebase 登录状态：未登录只能看到登录页（登录墙），登录成功后整个导航树切换为主界面。

```mermaid
flowchart LR
    A["index.js 注册入口<br/><small>AppRegistry → App</small>"] --> B["监听登录状态<br/><small>onAuthStateChanged</small>"]
    B --> C{"已登录？<br/><small>initializing 期间显示 spinner</small>"}
    C -->|否| D["登录页 LoginScreen<br/><small>Apple / X 两种方式</small>"]
    C -->|是| E["主界面 MainTabs<br/><small>Home + Me 双 Tab</small>"]
    D -->|登录成功| E
```

### 两条登录链路的差别

**Apple 登录 · 纯客户端完成**

```mermaid
flowchart TD
    A["生成随机 nonce 并做 SHA256<br/><small>防重放攻击</small>"]
    B["系统弹出 Apple 授权面板<br/><small>@invertase/react-native-apple-authentication</small>"]
    C["Firebase 校验并登录<br/><small>signInWithCredential(apple.com)</small>"]
    A --> B -->|identityToken| C
```

**X (Twitter) 登录 · 需云函数中转**

```mermaid
flowchart TD
    A["Safari 打开 X 授权页<br/><small>OAuth 2.0 + PKCE<br/>回调 com.ai.roastmegoal://oauth/twitter</small>"]
    B["云函数 twitterCustomToken<br/><small>调 X API 验证身份<br/>签发 Firebase 自定义 Token（uid = twitter:用户ID）</small>"]
    C["登录并同步头像昵称<br/><small>signInWithCustomToken + updateProfile</small>"]
    A -->|accessToken| B -->|customToken| C
```

> **为什么 X 登录要绕一圈云函数？** 因为 Firebase Auth 不原生支持 X 的 OAuth 2.0，且签发自定义 Token 需要服务端密钥（serviceaccount），不能放在客户端。

---

## 阶段二 · 首页打卡主循环（产品心脏）

`HomeScreen` 是使用频率最高的页面，每次进入都会执行同一套循环：拉数据 → 按"今天是否打卡日"分组 → 用全屏 Hero 轮播突出今日任务 → 引导完成打卡。

```mermaid
flowchart TD
    A["① 页面聚焦，拉取数据<br/><small>getUserTasks() + 并行 getTodayCheckin()<br/>→ checkinMap（今天谁已打卡）</small>"]
    B["② 按 cycleDays 分组<br/><small>今天(星期几) ∈ task.cycleDays ?<br/>→ todayTasks ｜ restTasks</small>"]
    C["③ 渲染：渐变头部 + 全屏 Hero 轮播<br/><small>头部环形进度；今日任务占满整屏横向轮播（滑动缩放动效）；<br/>Resting 列表折叠在下方</small>"]
    D["④ 打卡弹窗 CheckInModal<br/><small>长按火焰按钮 1.5 秒完成打卡（防误触）<br/>进度环 + 光晕 + 成功动画</small>"]
    E["⑤ 写入打卡记录<br/><small>createCheckin(taskId) → checkins 集合新增 {date: 今天, ...}</small>"]
    F["⑥ 界面即时更新<br/><small>checkinMap 本地置为已打卡 → 卡片变绿色 Done，进度环 +1</small>"]

    A --> B --> C
    C -->|有未打卡任务时每天自动弹一次| D
    D -->|确认| E --> F
```

> 细节：自动弹窗每天只弹一次（用模块级变量记住"今天已被用户关闭"）；同一任务当天重复打卡被 `date` 字段天然挡住。

---

## 阶段三 · 创建目标

`CreateTaskScreen` 是一张长表单，核心是把"承诺"结构化：做什么、坚持到哪天、每周哪几天、要不要拍照证明、失败了发什么推。

```mermaid
flowchart LR
    A["填写表单<br/><small>名称(≤60字) · 频率 · 日历选截止日<br/>拍照开关 · 失败推文(≤280字+配图)</small>"]
    B["写入 tasks 集合<br/><small>createTask() 返回 taskId</small>"]
    C["上传失败配图<br/><small>Storage: tasks/{uid}/{taskId}/failure-image.jpg</small>"]
    D["回写图片 URL 并返回首页<br/><small>updateTaskImageUrl()</small>"]

    A -->|Save Goal| B
    B -->|若选了配图| C --> D
```

> 页面里的日历不只是选日期：它会同时高亮"打卡日"和"截止日"，让用户保存前就直观看到自己承诺的强度。

---

## 页面模块一览

五个页面各司其职，全部通过服务层读写数据，互相之间只靠导航参数传递。

### 登录页 Login — `src/screens/LoginScreen.js`

**获客第一屏**：品牌展示 + 两个登录按钮，是未登录用户唯一能看到的页面。

- 渐变背景 + 磨砂玻璃卡片，文案走 `i18n/strings`
- Apple 按钮仅 iOS 显示；用户主动取消登录不弹错误

### 首页 Home — `src/screens/HomeScreen.js`

**产品心脏**：今日任务全屏 Hero 轮播 + 打卡动作 + 休息任务列表（详见上方主循环图）。

- 内部组件：`HeaderRing`（头部进度环）/ `HeroTaskCard` / `TodayHeroCarousel` / `TaskCard` / `CheckInModal` / `EmptyState`
- 下拉刷新；无任务时展示引导创建的空状态

### 创建目标 CreateTask — `src/screens/CreateTaskScreen.js`

**承诺录入表单**：名称 / 频率 / 截止日 / 拍照要求 / 失败推文（详见上方流程图）。

- 自绘日历组件 `CalendarPicker`，同屏预览打卡日与截止日
- 推文超 280 字禁用保存按钮，字数实时倒数

### 打卡历史 TaskHistory — `src/screens/TaskHistoryScreen.js`

**单个目标的复盘页**：从首页/我的页面点某个任务进入。

- 三张统计卡：累计打卡数 / 剩余天数 / 每周打卡天数
- `getTaskCheckins()` 按日期倒序渲染时间线

### 我的 Profile — `src/screens/ProfileScreen.js`

**个人中心**：头像昵称、目标总览、退出登录。

- 头像加载失败自动回退到首字母占位
- 任务行可跳转历史页；Sign Out 调用 `signOut()` 触发导航树切回登录墙

---

## 服务层与云函数

| 模块 | 职责 | 关键导出 |
|---|---|---|
| `services/firebase.js` | 初始化 Firebase App，导出四个单例；开发模式自动连本地模拟器 | `auth` `db` `storage` `functions` |
| `services/auth.js` | 两条登录链路 + 登出 + 状态监听（见阶段一） | `signInWithApple` `signInWithTwitter` `signOut` `onAuthStateChanged` |
| `services/firestore.js` | tasks / checkins 两个集合的全部读写，所有查询都带 userId 过滤 | `createTask` `getUserTasks` `createCheckin` `getTodayCheckin` `getTaskCheckins` |
| `services/storage.js` | 用户文件上传/删除/列表（`users/{uid}/` 目录） | `uploadFile` `deleteFile` `listUserFiles` |
| `functions/index.js` | 云函数：X 登录换 Token（核心）、读用户资料、helloWorld 示例 | `twitterCustomToken` `getUserProfile` |

---

## 数据模型

Firestore 只有两个业务集合，结构刻意保持扁平：任务和打卡记录之间靠 `taskId` 关联，不做嵌套。

### `tasks` 集合

| 字段 | 类型 | 说明 |
|---|---|---|
| `userId` | string | 所属用户 |
| `name` | string | 目标名称（≤60 字） |
| `deadline` | string (ISO) | 截止日期 |
| `cycleDays` | number[] | 打卡周期，星期数组（0=周日）。首页靠它判断"今天要不要打卡" |
| `requirePhotoUpload` | boolean | 打卡是否需要拍照 |
| `failureTweetText` | string | 失败推文文案（≤280 字） |
| `failureTweetImageUrl` | string \| null | 失败推文配图 URL |
| `isActive` | boolean | `false` 即归档，查询只取活跃任务 |
| `createdAt` | timestamp | 服务端时间戳 |

### `checkins` 集合

| 字段 | 类型 | 说明 |
|---|---|---|
| `userId` | string | 所属用户 |
| `taskId` | string | 关联的任务 |
| `date` | string (YYYY-MM-DD) | 打卡日期。字符串存储，天然实现"一天一次"的查重 |
| `note` | string | 打卡备注 |
| `photoUrl` | string \| null | 打卡照片 |
| `createdAt` | timestamp | 服务端时间戳 |

### Storage 目录结构

```
users/{uid}/*                                  用户文件
tasks/{uid}/{taskId}/failure-image.jpg          失败推文配图
```

---

## 现状与待完善

读代码时发现的关键点，决定了产品目前"能跑通什么、还差什么"。

### ⚠️ 失败惩罚还没有"执行器"（`functions/index.js`）

失败推文的文案和配图已经能录入并存储，但云端没有任何定时任务去检测"错过打卡"并真正发推。产品的核心威慑目前只停留在数据层——**这是下一步最关键的功能缺口**。

### ⚠️ 登录态重启后丢失（`services/firebase.js`）

使用的是 Firebase Web SDK 的 `getAuth()`，在 React Native 里未配置 AsyncStorage 持久化，App 冷启动后会回到登录页，需要重新登录。

### ⚠️ 进度条数据源缺失（`HomeScreen` / `ProfileScreen`）

卡片进度按 `checkinCount / totalDays` 计算，但创建任务时并不写入这两个字段，也没有打卡后累加的逻辑，所以进度恒为 0%。要么创建时算好 `totalDays` 并在打卡时递增 `checkinCount`，要么改为实时统计 `checkins`。

### ⚠️ "需拍照打卡"未强制执行（`CheckInModal`）

任务里有 `requirePhotoUpload` 开关，但打卡弹窗没有拍照/选图环节，`createCheckin` 的 `photoUrl` 恒为空。

### ✅ 已经完整可用的链路

双通道登录 → 创建目标（含配图上传）→ 首页分组展示与 Hero 轮播 → 长按打卡 → 历史时间线复盘 → 退出登录，主流程闭环完整。
