# RNFirebaseApp

一款目标打卡 App：设定目标、安排打卡周期，未打卡时自动发 Tweet 接受朋友"烤问"。

**技术栈**：React Native 0.86 · Firebase (Auth / Firestore / Storage / Functions) · React Navigation · TypeScript

> 📖 产品模块与核心流程的完整图解（架构图、登录链路、打卡主循环、数据模型、待完善清单）见 [docs/PRODUCT_OVERVIEW.md](docs/PRODUCT_OVERVIEW.md)

---

## 目录结构

```
RNFirebaseApp/
├── App.tsx                  # 应用入口，挂载 AppNavigator
├── index.js                 # RN 注册入口
├── src/
│   ├── assets/              # 静态资源（logo 等图片）
│   ├── components/          # 通用 UI 组件
│   │   ├── AppleSignInButton.js   # Apple 登录按钮
│   │   └── TwitterSignInButton.js # Twitter/X 登录按钮
│   ├── i18n/
│   │   └── strings.js       # 多语言文案（en / zh），当前导出 en
│   ├── navigation/
│   │   └── AppNavigator.js  # 路由配置：监听登录态，未登录走 Login，已登录走底部 Tab
│   ├── screens/             # 页面组件（每个文件对应一个路由页面）
│   │   ├── LoginScreen.js   # 登录页（Apple + Twitter）
│   │   ├── HomeScreen.js    # 首页：任务列表 + 今日打卡
│   │   ├── CreateTaskScreen.js  # 创建任务：名称、频率、截止日期、失败图片
│   │   ├── ProfileScreen.js # 个人中心：用户信息 + 退出登录
│   │   └── TaskHistoryScreen.js # 某个任务的打卡历史
│   └── services/            # 与 Firebase 交互的业务逻辑层
│       ├── firebase.js      # Firebase 初始化（Auth / Firestore / Storage / Functions）
│       ├── auth.js          # 登录逻辑：Apple Sign-In、Twitter OAuth 2.0 + Cloud Function
│       ├── firestore.js     # 数据读写：tasks、checkins 集合的 CRUD
│       └── storage.js       # 文件上传 / 删除 / 列表（存在 users/{uid}/ 路径下）
├── functions/               # Firebase Cloud Functions（Node.js 20，独立部署）
│   ├── index.js             # Cloud Functions 实现
│   │   ├── helloWorld       # HTTP 测试接口
│   │   └── twitterCustomToken  # 用 Twitter access token 换取 Firebase 自定义 Token
│   └── package.json
├── ios/                     # iOS 原生工程（Xcode）
├── android/                 # Android 原生工程（Android Studio）
├── firebase.json            # Firebase 项目配置（模拟器端口等）
├── firestore.rules          # Firestore 安全规则
├── storage.rules            # Storage 安全规则
├── SETUP.md                 # Firebase 控制台 + Xcode 首次配置指南
└── package.json
```

---

## 核心数据模型

| 集合 | 字段 | 说明 |
|------|------|------|
| `tasks` | `userId, name, cycleDays[], deadline, totalDays, checkinCount, isActive, failureTweetImageUrl` | 用户创建的目标任务 |
| `checkins` | `userId, taskId, date (YYYY-MM-DD), note, photoUrl, createdAt` | 每次打卡记录 |

Firebase Storage 路径：`users/{uid}/{filename}`

---

## 如何启动

### 环境要求

- Node.js ≥ 22.11.0
- Xcode（iOS 开发）或 Android Studio（Android 开发）
- Firebase CLI（Cloud Functions 相关）

### 首次安装

```bash
# 1. 安装 JS 依赖
cd ~/myspace/RNFirebaseApp
npm install

# 2. 安装 iOS CocoaPods 依赖
bundle install
bundle exec pod install
```

### 启动开发服务器

```bash
# 终端 1：启动 Metro Bundler
npm start

# 终端 2：运行 iOS 模拟器
npm run ios

# 或：运行 Android 模拟器
npm run android
```

> Apple Sign-In 需要 iOS 16+ 模拟器或真机，模拟器测试时建议使用 Xcode 14+。

### 启动 Firebase 本地模拟器（推荐开发时使用）

```bash
# 启动全套模拟器（Auth / Firestore / Functions / Storage）
firebase emulators:start

# 模拟器 UI：http://localhost:4000
# Auth:      http://localhost:9099
# Firestore: http://localhost:8080
# Functions: http://localhost:5001
# Storage:   http://localhost:9199
```

`src/services/firebase.js` 在 `__DEV__` 模式下自动连接上述本地地址。

### 部署 Cloud Functions

```bash
cd ~/myspace/RNFirebaseApp
firebase deploy --only functions
```

---

## Firebase 配置（首次接入）

详见 [SETUP.md](./SETUP.md)，核心步骤：

1. 在 Firebase Console 创建项目，下载 `GoogleService-Info.plist` 放入 `ios/` 目录
2. Xcode → Signing & Capabilities 添加 **Sign in with Apple**
3. 在 `ios/RNFirebaseApp/Info.plist` 添加 Twitter URL Scheme：`twitterkit-{CONSUMER_KEY}://`
4. 在 `src/services/firebase.js` 中填入项目的 `firebaseConfig`

---

## 常用命令

| 命令 | 说明 |
|------|------|
| `npm start` | 启动 Metro 开发服务器 |
| `npm run ios` | 在 iOS 模拟器运行 |
| `npm run android` | 在 Android 模拟器运行 |
| `npm run lint` | ESLint 代码检查 |
| `npm test` | Jest 单元测试 |
| `firebase emulators:start` | 启动全套 Firebase 本地模拟器 |
| `firebase deploy --only functions` | 部署 Cloud Functions |

---

## 项目规范

### 目录分层原则

- **screens/**：只负责页面布局和交互逻辑，数据操作通过 `services/` 调用
- **services/**：只与 Firebase SDK 交互，不包含任何 UI 代码
- **components/**：纯 UI 组件，无业务逻辑，接受 props 驱动
- **navigation/**：路由配置统一放在此处，不在 Screen 内部 push/replace 栈结构

### 代码风格

- 语言：JavaScript（`.js`），App.tsx 等顶层文件使用 TypeScript
- 格式化：Prettier（`prettier.config.js`）
- Lint：ESLint + `@react-native/eslint-config`
- 样式：全部使用 `StyleSheet.create()`，样式定义放在文件底部
- 颜色规范：主色 `#6366F1`（Indigo），背景 `#F9FAFB`，强调 `#FF6B35`

### 认证流程

```
Apple:   appleAuth.performRequest → Firebase OAuthProvider credential → signInWithCredential
Twitter: react-native-app-auth (PKCE) → Cloud Function twitterCustomToken → signInWithCustomToken
```

### 模拟器 vs 生产

`firebase.js` 通过 `__DEV__` 自动切换本地模拟器和 Firebase 生产服务，无需手动改配置。

### Firestore 数据访问规则

- 用户只能读写自己的数据（`userId == request.auth.uid`）
- 所有写入操作通过 `services/firestore.js` 中的封装函数，不在 Screen 内直接调用 Firestore SDK
