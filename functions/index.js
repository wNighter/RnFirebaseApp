const {onRequest, onCall, HttpsError} = require('firebase-functions/v2/https');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const {defineSecret} = require('firebase-functions/params');
const {getAuth} = require('firebase-admin/auth');
const {getFirestore, FieldValue, Timestamp} = require('firebase-admin/firestore');
const {initializeApp, cert} = require('firebase-admin/app');
const crypto = require('crypto');

// 本地模拟器需要显式提供服务账号，生产环境自动使用 ADC
let appConfig;
try {
  appConfig = {credential: cert(require('./serviceaccount.json'))};
} catch {
  appConfig = undefined;
}
initializeApp(appConfig);

// X（Twitter）OAuth2 公有客户端 ID —— 与 App 端 auth.js 中一致（公开值，非机密）。
const X_CLIENT_ID = 'ZjRQOTNTMWpUVlI3QTQwM05oSk06MTpjaQ';

// refresh token 加密密钥（32 字节由 sha256 派生）。部署前设置：
//   firebase functions:secrets:set X_ENC_KEY
// 本地模拟器：在 functions/.env.local 写 X_ENC_KEY=<任意长随机串>
const X_ENC_KEY = defineSecret('X_ENC_KEY');

// ─── 付费配置 —— 与 src/config/purchases.js 保持一致（改一处必改另一处） ─────────
const FREE_ACTIVE_TASK_LIMIT = 1;
const PRO_ACTIVE_TASK_LIMIT = 10;
const REGRET_CARD_PRODUCT_ID = 'rmg_regret_card';
const DEFAULT_FREEZES = 2; // 与 src/services/firestore.js DEFAULT_FREEZES 一致

// RevenueCat Webhook 的 Authorization 头比对值（整串原样比对）。部署前设置：
//   firebase functions:secrets:set RC_WEBHOOK_TOKEN
// 本地模拟器：在 functions/.env.local 写 RC_WEBHOOK_TOKEN=Bearer <随机长串>
const RC_WEBHOOK_TOKEN = defineSecret('RC_WEBHOOK_TOKEN');

// 订阅是否有效的唯一权威口径：expiresAt 未过期（不单看 active 布尔，防事件延迟）
function isProSubscription(profileData, nowMs) {
  const expiresAt = profileData?.subscription?.expiresAt;
  return typeof expiresAt?.toMillis === 'function' && expiresAt.toMillis() > nowMs;
}

// ─── refresh token 加解密（AES-256-GCM） ───────────────────────────────────────
function encKey(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function encryptToken(plain, secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(secret), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64'); // iv(12) | tag(16) | ciphertext
}

function decryptToken(b64, secret) {
  const buf = Buffer.from(b64, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

// ─── X API 辅助 ────────────────────────────────────────────────────────────────
// 用 refresh token 换新的 access token（公有 PKCE 客户端：client_id 放 body，无需 secret）
async function refreshXAccessToken(refreshToken) {
  const res = await fetch('https://api.twitter.com/2/oauth2/token', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: X_CLIENT_ID,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`refresh token failed: ${JSON.stringify(data)}`);
  }
  // X 每次刷新会返回一个新的 refresh token，旧的作废，必须回存
  return {accessToken: data.access_token, newRefreshToken: data.refresh_token};
}

async function postTweet(accessToken, text, mediaId = null) {
  const res = await fetch('https://api.twitter.com/2/tweets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text,
      ...(mediaId ? {media: {media_ids: [mediaId]}} : {}),
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.data?.id) {
    throw new Error(`post tweet failed: ${JSON.stringify(data)}`);
  }
  return data.data.id;
}

// 把认输推文配图传到 X（v2 media upload，需 media.write scope）。
// 旧授权没有该 scope 会失败 —— 调用方捕获后降级为纯文字推文。
async function uploadTweetMedia(accessToken, imageUrl) {
  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok) {
    throw new Error(`fetch failure image failed: HTTP ${imgRes.status}`);
  }
  const contentType = imgRes.headers.get('content-type') ?? 'image/jpeg';
  const bytes = Buffer.from(await imgRes.arrayBuffer());

  const form = new FormData();
  form.append('media', new Blob([bytes], {type: contentType}), 'failure-image.jpg');
  form.append('media_category', 'tweet_image');

  const res = await fetch('https://api.x.com/2/media/upload', {
    method: 'POST',
    headers: {Authorization: `Bearer ${accessToken}`},
    body: form,
  });
  const data = await res.json();
  const mediaId = data?.data?.id;
  if (!res.ok || !mediaId) {
    throw new Error(`media upload failed: ${JSON.stringify(data)}`);
  }
  return mediaId;
}

// ─── X 绑定落库（twitterCustomToken 登录与 linkXAccount 绑定共用） ────────────────
// 语义：把某个 X 账号的发推授权绑到指定 uid 名下。
// X 对同一 client+user 重新授权会作废旧 refresh token，因此同一 twitterId 在其他
// uid 上的既有绑定必然已失效 —— 这里显式清除（"新授权夺走绑定"），避免留下假绑定。
async function storeXBinding(uid, twitterUser, refreshToken, secret) {
  const db = getFirestore();

  const stale = await db
    .collection('users')
    .where('twitterId', '==', twitterUser.id)
    .get();
  for (const docSnap of stale.docs) {
    if (docSnap.id === uid) {
      continue;
    }
    await docSnap.ref.update({
      xRefreshToken: FieldValue.delete(),
      twitterId: FieldValue.delete(),
      screenName: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await db.collection('profiles').doc(docSnap.id).set(
      {xLinked: false, xScreenName: null},
      {merge: true},
    );
  }

  await db.collection('users').doc(uid).set(
    {
      xRefreshToken: encryptToken(refreshToken, secret),
      twitterId: twitterUser.id,
      screenName: twitterUser.username,
      updatedAt: FieldValue.serverTimestamp(),
    },
    {merge: true},
  );
  await db.collection('profiles').doc(uid).set(
    {
      xLinked: true,
      xScreenName: twitterUser.username,
      xLinkedAt: FieldValue.serverTimestamp(),
    },
    {merge: true},
  );
}

// ─── 示例 HTTP function ─────────────────────────────────────────────────────────
exports.helloWorld = onRequest((req, res) => {
  res.json({message: 'Hello from Firebase Cloud Functions!'});
});

// ─── 用 Twitter access token 换取 Firebase 自定义 Token ─────────────────────────
// 客户端调用：functions().httpsCallable('twitterCustomToken')({accessToken, refreshToken})
exports.twitterCustomToken = onCall({secrets: [X_ENC_KEY]}, async (request) => {
  const {accessToken, refreshToken} = request.data;

  if (!accessToken) {
    throw new HttpsError('invalid-argument', 'accessToken is required');
  }

  // 调用 Twitter API v2 获取用户信息
  const twitterRes = await fetch(
    'https://api.twitter.com/2/users/me?user.fields=id,name,username,profile_image_url',
    {headers: {Authorization: `Bearer ${accessToken}`}},
  );

  const twitterBody = await twitterRes.json();
  console.log('Twitter API response:', JSON.stringify(twitterBody));

  if (!twitterRes.ok || !twitterBody.data) {
    throw new HttpsError(
      'unauthenticated',
      `Invalid Twitter access token: ${JSON.stringify(twitterBody.errors ?? twitterBody)}`,
    );
  }

  const twitterUser = twitterBody.data;
  const uid = `twitter:${twitterUser.id}`;

  // 持久化 refresh token（加密），供失败惩罚定时函数后续代发推文（D-1）；
  // X 登录本身就是一次隐式绑定，与 linkXAccount 共用落库逻辑（含镜像与冲突清除）
  if (refreshToken) {
    try {
      await storeXBinding(uid, twitterUser, refreshToken, X_ENC_KEY.value());
    } catch (e) {
      // token 存储失败不应阻断登录，仅记录（失败惩罚届时会因缺 token 跳过该用户）
      console.error('store refresh token error:', e.message);
    }
  }

  // 创建 Firebase 自定义 Token
  let firebaseToken;
  try {
    firebaseToken = await getAuth().createCustomToken(uid, {
      displayName: twitterUser.name,
      screenName: twitterUser.username,
      photoURL: twitterUser.profile_image_url,
      provider: 'twitter',
    });
  } catch (e) {
    console.error('createCustomToken error:', e.message);
    throw new HttpsError('internal', `createCustomToken failed: ${e.message}`);
  }

  return {
    token: firebaseToken,
    name: twitterUser.name,
    photoURL: twitterUser.profile_image_url?.replace('_normal', ''),
  };
});

// ─── 获取当前用户信息（需认证） ─────────────────────────────────────────────────
exports.getUserProfile = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in');
  }

  const userRecord = await getAuth().getUser(request.auth.uid);
  return {
    uid: userRecord.uid,
    email: userRecord.email,
    displayName: userRecord.displayName,
    photoURL: userRecord.photoURL,
  };
});

// ─── X 账号绑定（发推授权，与登录身份解耦） ───────────────────────────────────────
// 任意登录方式（含匿名）的用户授权 X 发推能力：校验 token → 加密存入 users/{uid}，
// 镜像状态到 profiles/{uid}。失败惩罚执行器按 task.userId 取 token，绑定后自然生效。
exports.linkXAccount = onCall({secrets: [X_ENC_KEY]}, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in');
  }
  const {accessToken, refreshToken} = request.data;
  if (!accessToken) {
    throw new HttpsError('invalid-argument', 'accessToken is required');
  }
  // 没有 refresh token 执行器无法长期代发 —— 拒绝，让客户端带 offline.access 重新授权
  if (!refreshToken) {
    throw new HttpsError('invalid-argument', 'refreshToken is required');
  }

  const twitterRes = await fetch(
    'https://api.twitter.com/2/users/me?user.fields=id,name,username',
    {headers: {Authorization: `Bearer ${accessToken}`}},
  );
  const twitterBody = await twitterRes.json();
  if (!twitterRes.ok || !twitterBody.data) {
    throw new HttpsError(
      'unauthenticated',
      `Invalid X access token: ${JSON.stringify(twitterBody.errors ?? twitterBody)}`,
    );
  }

  await storeXBinding(
    request.auth.uid,
    twitterBody.data,
    refreshToken,
    X_ENC_KEY.value(),
  );
  return {screenName: twitterBody.data.username};
});

exports.unlinkXAccount = onCall({secrets: [X_ENC_KEY]}, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in');
  }
  const db = getFirestore();
  const userRef = db.collection('users').doc(request.auth.uid);
  const snap = await userRef.get();
  const encToken = snap.get('xRefreshToken');

  // 撤销 X 侧授权（尽力而为：token 可能早已失效，失败不阻断解绑）
  if (encToken) {
    try {
      await fetch('https://api.twitter.com/2/oauth2/revoke', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({
          token: decryptToken(encToken, X_ENC_KEY.value()),
          client_id: X_CLIENT_ID,
          token_type_hint: 'refresh_token',
        }),
      });
    } catch (e) {
      console.warn('X token revoke failed (ignored):', e.message);
    }
  }

  await userRef.set(
    {
      xRefreshToken: FieldValue.delete(),
      twitterId: FieldValue.delete(),
      screenName: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    {merge: true},
  );
  await db.collection('profiles').doc(request.auth.uid).set(
    {xLinked: false, xScreenName: null},
    {merge: true},
  );
  return {ok: true};
});

// ─── D-1 失败惩罚执行器 ─────────────────────────────────────────────────────────
// 每日扫描：过去 BACKFILL_DAYS 天内是打卡日（cycleDays）却没有 checkin 的活动任务
// → 代用户发出认输推文（带配图）。回看窗口让某天函数执行失败后仍能补扫。
// 幂等：结果写入 failures/{taskId}_{date}，已处理的跳过；该集合同时作为 D-5「失败留痕」的数据源。
//
// 日期口径：checkins.date 由客户端按设备本地日期生成，任务上带 utcOffsetMinutes
// （getTimezoneOffset 口径，UTC+8 为 -480）。这里逐任务换算到用户本地日历再判定
// 「昨天」与星期；旧任务缺该字段时按 UTC（=0）兜底，与历史行为一致。
const BACKFILL_DAYS = 7;

// 某时刻在指定时区偏移下的日历日 YYYY-MM-DD
function localDateStr(date, offsetMin) {
  return new Date(date.getTime() - offsetMin * 60000).toISOString().split('T')[0];
}

function dowOf(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay(); // 0=周日 … 6=周六
}

exports.sendFailureTweets = onSchedule(
  {schedule: 'every day 00:10', timeZone: 'Etc/UTC', secrets: [X_ENC_KEY]},
  async () => {
    const db = getFirestore();
    const secret = X_ENC_KEY.value();
    const now = new Date();

    // 同一次运行内，每个用户只刷新一次 access token（X 的 refresh token 一次一换，
    // 重复刷新会互相作废）
    const tokenCache = new Map();
    async function accessTokenFor(userId) {
      if (tokenCache.has(userId)) {
        return tokenCache.get(userId);
      }
      const userSnap = await db.collection('users').doc(userId).get();
      const encToken = userSnap.get('xRefreshToken');
      if (!encToken) {
        throw new Error('no stored X refresh token for user');
      }
      const {accessToken, newRefreshToken} = await refreshXAccessToken(
        decryptToken(encToken, secret),
      );
      if (newRefreshToken) {
        await userSnap.ref.update({
          xRefreshToken: encryptToken(newRefreshToken, secret),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      tokenCache.set(userId, accessToken);
      return accessToken;
    }

    const tasksSnap = await db
      .collection('tasks')
      .where('isActive', '==', true)
      .get();

    let scanned = 0;
    let tweeted = 0;
    let skipped = 0;

    for (const taskDoc of tasksSnap.docs) {
      const task = taskDoc.data();
      scanned++;

      if (!task.failureTweetText) {
        continue;
      }
      const cycle = Array.isArray(task.cycleDays) ? task.cycleDays : [];
      if (cycle.length === 0) {
        continue;
      }

      const offsetMin =
        typeof task.utcOffsetMinutes === 'number' ? task.utcOffsetMinutes : 0;
      const createdStr = task.createdAt?.toDate?.()
        ? localDateStr(task.createdAt.toDate(), offsetMin)
        : null;
      const deadlineStr = task.deadline
        ? localDateStr(new Date(task.deadline), offsetMin)
        : null;
      const todayStr = localDateStr(now, offsetMin);

      // 候选日：用户本地日历里的昨天起往前 BACKFILL_DAYS 天，
      // 限打卡日、创建日之后、截止日（含当天）之前
      const candidates = [];
      for (let i = 1; i <= BACKFILL_DAYS; i++) {
        const dStr = localDateStr(now, offsetMin + i * 24 * 60);
        if (dStr >= todayStr) {
          continue;
        }
        if (!cycle.includes(dowOf(dStr))) {
          continue;
        }
        if (createdStr && dStr < createdStr) {
          continue;
        }
        if (deadlineStr && dStr > deadlineStr) {
          continue;
        }
        candidates.push(dStr);
      }
      if (candidates.length === 0) {
        continue;
      }

      // 一次查询排除已打卡（含 freeze）与已处理的日期
      const [ciSnap, failSnap] = await Promise.all([
        db
          .collection('checkins')
          .where('taskId', '==', taskDoc.id)
          .where('date', 'in', candidates)
          .get(),
        db
          .collection('failures')
          .where('taskId', '==', taskDoc.id)
          .where('date', 'in', candidates)
          .get(),
      ]);
      const checked = new Set(ciSnap.docs.map(d => d.get('date')));
      const processed = new Set(failSnap.docs.map(d => d.get('date')));
      const missed = candidates
        .filter(dStr => !checked.has(dStr) && !processed.has(dStr))
        .sort();
      if (missed.length === 0) {
        continue;
      }

      // 同一任务一次运行只发一条推（多天补扫时发最近一天，其余留痕但不重复发 ——
      // X 会拒绝重复内容，且轰炸式连发也不符合产品意图）
      const tweetDate = missed[missed.length - 1];
      let tweetSucceeded = false;
      let tweetId = null;
      let errorMsg = null;
      try {
        const accessToken = await accessTokenFor(task.userId);

        let mediaId = null;
        if (task.failureTweetImageUrl) {
          try {
            mediaId = await uploadTweetMedia(accessToken, task.failureTweetImageUrl);
          } catch (e) {
            // 配图失败（常见：旧授权缺 media.write）降级为纯文字，不阻断惩罚本身
            console.warn(`media upload skipped [${taskDoc.id}]:`, e.message);
          }
        }

        tweetId = await postTweet(accessToken, task.failureTweetText, mediaId);
        tweetSucceeded = true;
        tweeted++;
      } catch (e) {
        errorMsg = e.message;
        skipped++;
        console.error(`failure tweet skipped [${taskDoc.id} ${tweetDate}]:`, e.message);
      }

      const batch = db.batch();
      for (const dStr of missed) {
        const isTweetDay = dStr === tweetDate;
        batch.set(db.collection('failures').doc(`${taskDoc.id}_${dStr}`), {
          taskId: taskDoc.id,
          userId: task.userId,
          date: dStr,
          tweeted: isTweetDay && tweetSucceeded,
          tweetId: isTweetDay ? tweetId : null,
          error: isTweetDay ? errorMsg : `covered by tweet of ${tweetDate}`,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    }

    console.log(
      `sendFailureTweets: scanned=${scanned} tweeted=${tweeted} skipped=${skipped}`,
    );
  },
);

// ─── 建目标（服务端配额强制） ────────────────────────────────────────────────────
// 免费（含游客）限 FREE_ACTIVE_TASK_LIMIT 个活跃目标，Pro 限 PRO_ACTIVE_TASK_LIMIT 个。
// firestore.rules 已把 tasks 的 create 收紧为 false，这里是唯一的创建入口。
// 事务内聚合计数 + 判额度 + 落库，防并发建目标越界。
exports.createTaskSecure = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in');
  }
  const uid = request.auth.uid;
  const d = request.data ?? {};

  if (typeof d.name !== 'string' || !d.name.trim()) {
    throw new HttpsError('invalid-argument', 'name is required');
  }
  if (!Array.isArray(d.cycleDays) || d.cycleDays.length === 0 ||
      d.cycleDays.some(n => !Number.isInteger(n) || n < 0 || n > 6)) {
    throw new HttpsError('invalid-argument', 'cycleDays must be a non-empty array of 0-6');
  }
  if (typeof d.failureTweetText === 'string' && d.failureTweetText.length > 280) {
    throw new HttpsError('invalid-argument', 'failureTweetText exceeds 280 chars');
  }

  const db = getFirestore();
  const taskRef = db.collection('tasks').doc();

  const {isPro, limit} = await db.runTransaction(async (tx) => {
    const [profileSnap, countSnap] = await Promise.all([
      tx.get(db.collection('profiles').doc(uid)),
      tx.get(
        db.collection('tasks')
          .where('userId', '==', uid)
          .where('isActive', '==', true)
          .count(),
      ),
    ]);
    const pro = isProSubscription(profileSnap.data(), Date.now());
    const max = pro ? PRO_ACTIVE_TASK_LIMIT : FREE_ACTIVE_TASK_LIMIT;
    if (countSnap.data().count >= max) {
      throw new HttpsError(
        'resource-exhausted',
        pro
          ? `Active goal limit reached (${max})`
          : `Free plan allows ${max} active goal — subscribe to unlock more`,
        {limit: max, isPro: pro},
      );
    }

    // 字段白名单：客户端夹带的其他字段（如 freezesLeft）一律丢弃，敏感字段服务端强制
    tx.create(taskRef, {
      name: d.name.trim(),
      deadline: typeof d.deadline === 'string' ? d.deadline : null,
      cycleDays: d.cycleDays,
      requirePhotoUpload: d.requirePhotoUpload === true,
      failureTweetText: typeof d.failureTweetText === 'string' ? d.failureTweetText : '',
      failureTweetImageUrl: null,
      reminderTime: typeof d.reminderTime === 'string' ? d.reminderTime : null,
      userId: uid,
      createdAt: FieldValue.serverTimestamp(),
      isActive: true,
      freezesLeft: DEFAULT_FREEZES,
      utcOffsetMinutes:
        typeof d.utcOffsetMinutes === 'number' ? d.utcOffsetMinutes : 0,
    });
    return {isPro: pro, limit: max};
  });

  console.log(`createTaskSecure: uid=${uid} task=${taskRef.id} isPro=${isPro} limit=${limit}`);
  return {taskId: taskRef.id};
});

// ─── 后悔卡：补打漏卡日（仅限惩罚推文尚未发出的日期） ────────────────────────────
// 消耗 profiles/{uid}.regretCards 一张，为历史日期写入 type:'makeup' 的 checkin。
// 之后 sendFailureTweets 扫到该日已有 checkin（不看 type）自然跳过，推文不发、streak 保住。
// 与定时函数的竞态由事务兜底：failures/{taskId}_{date} 已存在则拒绝（推已发出，不可挽回）。
exports.redeemRegretCard = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in');
  }
  const uid = request.auth.uid;
  const {taskId, date} = request.data ?? {};
  if (typeof taskId !== 'string' || !taskId) {
    throw new HttpsError('invalid-argument', 'taskId is required');
  }
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new HttpsError('invalid-argument', 'date must be YYYY-MM-DD');
  }

  const db = getFirestore();
  const taskRef = db.collection('tasks').doc(taskId);
  const profileRef = db.collection('profiles').doc(uid);
  const failureRef = db.collection('failures').doc(`${taskId}_${date}`);
  const checkinRef = db.collection('checkins').doc();

  const regretCardsLeft = await db.runTransaction(async (tx) => {
    const [taskSnap, profileSnap, failureSnap, ciSnap] = await Promise.all([
      tx.get(taskRef),
      tx.get(profileRef),
      tx.get(failureRef),
      tx.get(
        db.collection('checkins')
          .where('taskId', '==', taskId)
          .where('date', '==', date)
          .limit(1),
      ),
    ]);

    const task = taskSnap.data();
    if (!taskSnap.exists || task.userId !== uid) {
      throw new HttpsError('not-found', 'Task not found');
    }
    if (task.isActive !== true) {
      throw new HttpsError('failed-precondition', 'Task is archived');
    }

    // 日期校验：按任务时区，只能补「过去」的打卡日，且在任务生命周期内
    // （口径与 sendFailureTweets 的候选日过滤一致）
    const offsetMin = typeof task.utcOffsetMinutes === 'number' ? task.utcOffsetMinutes : 0;
    const todayStr = localDateStr(new Date(), offsetMin);
    const cycle = Array.isArray(task.cycleDays) ? task.cycleDays : [];
    const createdStr = task.createdAt?.toDate?.()
      ? localDateStr(task.createdAt.toDate(), offsetMin)
      : null;
    const deadlineStr = task.deadline
      ? localDateStr(new Date(task.deadline), offsetMin)
      : null;
    if (date >= todayStr) {
      throw new HttpsError('failed-precondition', 'Only past days can be fixed — today is still open');
    }
    if (!cycle.includes(dowOf(date))) {
      throw new HttpsError('failed-precondition', 'Not a scheduled check-in day');
    }
    if ((createdStr && date < createdStr) || (deadlineStr && date > deadlineStr)) {
      throw new HttpsError('failed-precondition', 'Date is outside the goal period');
    }

    if (failureSnap.exists) {
      throw new HttpsError('failed-precondition', 'The surrender tweet already went out — too late');
    }
    if (!ciSnap.empty) {
      throw new HttpsError('already-exists', 'That day is already checked in');
    }
    const cards = profileSnap.get('regretCards') ?? 0;
    if (cards <= 0) {
      throw new HttpsError('resource-exhausted', 'No regret cards left');
    }

    tx.update(profileRef, {regretCards: FieldValue.increment(-1)});
    tx.create(checkinRef, {
      userId: uid,
      taskId,
      date,
      type: 'makeup',
      note: '',
      photoUrl: null,
      createdAt: FieldValue.serverTimestamp(),
    });
    return cards - 1;
  });

  console.log(`redeemRegretCard: uid=${uid} task=${taskId} date=${date} left=${regretCardsLeft}`);
  return {ok: true, regretCardsLeft};
});

// ─── RevenueCat Webhook（订阅态/后悔卡余额的唯一权威写入口） ─────────────────────
// RevenueCat 后台 → Integrations → Webhooks 配置本函数 URL，
// Authorization 头填 `Bearer <随机长串>`，同一串设为 RC_WEBHOOK_TOKEN secret。
// 幂等：每个 event.id 在 rcEvents/{id} 落档，重试/重放不会双记账。
exports.revenuecatWebhook = onRequest(
  {secrets: [RC_WEBHOOK_TOKEN]},
  async (req, res) => {
    if (req.headers.authorization !== RC_WEBHOOK_TOKEN.value()) {
      res.status(401).send('unauthorized');
      return;
    }
    const event = req.body?.event;
    if (!event?.id || !event.app_user_id) {
      res.status(200).json({ok: true, skipped: 'malformed event'});
      return;
    }
    const uid = event.app_user_id;
    if (uid.startsWith('$RCAnonymousID:')) {
      // SDK 未及绑定 Firebase uid 的极端情况：无法归属，记录后放行
      console.warn(`rc webhook: anonymous app_user_id, event=${event.id} type=${event.type}`);
      res.status(200).json({ok: true, skipped: 'anonymous user'});
      return;
    }

    const db = getFirestore();

    // 幂等闸门：同一 event.id 只处理一次
    try {
      await db.collection('rcEvents').doc(event.id).create({
        type: event.type,
        uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (e) {
      res.status(200).json({ok: true, skipped: 'duplicate event'});
      return;
    }

    const profileRef = db.collection('profiles').doc(uid);

    switch (event.type) {
      case 'INITIAL_PURCHASE':
      case 'RENEWAL':
      case 'UNCANCELLATION':
      case 'PRODUCT_CHANGE': {
        // 乱序防护：只接受比现存记录更新的事件（如 RENEWAL 晚于 EXPIRATION 到达）
        const snap = await profileRef.get();
        const lastEventAt = snap.get('subscription')?.lastEventAt ?? 0;
        if (event.event_timestamp_ms > lastEventAt) {
          await profileRef.set(
            {
              subscription: {
                active: true,
                productId: event.product_id ?? null,
                expiresAt: event.expiration_at_ms
                  ? Timestamp.fromMillis(event.expiration_at_ms)
                  : null,
                willRenew: true,
                environment: event.environment ?? null,
                lastEventAt: event.event_timestamp_ms,
                updatedAt: FieldValue.serverTimestamp(),
              },
            },
            {merge: true},
          );
        }
        break;
      }
      case 'CANCELLATION':
        // 关自动续订：entitlement 到 expiresAt 自然结束，不立即降级
        await profileRef.set(
          {subscription: {willRenew: false, lastEventAt: event.event_timestamp_ms}},
          {merge: true},
        );
        break;
      case 'EXPIRATION':
        await profileRef.set(
          {subscription: {active: false, lastEventAt: event.event_timestamp_ms}},
          {merge: true},
        );
        break;
      case 'NON_RENEWING_PURCHASE':
        if (event.product_id === REGRET_CARD_PRODUCT_ID) {
          await profileRef.set(
            {regretCards: FieldValue.increment(1)},
            {merge: true},
          );
        }
        break;
      default:
        // BILLING_ISSUE / TRANSFER / TEST 等：记录即可
        console.log(`rc webhook: unhandled type=${event.type} uid=${uid}`);
    }

    res.status(200).json({ok: true});
  },
);

// ─── 开发用假发货（仅模拟器可用，部署到生产自废） ────────────────────────────────
// 模拟器里 StoreKit/RevenueCat 不产生真实 webhook，全链路联调用它直发权益：
//   devGrantEntitlement({grant: 'pro' | 'regretCard' | 'clear'})
exports.devGrantEntitlement = onCall(async (request) => {
  if (process.env.FUNCTIONS_EMULATOR !== 'true') {
    throw new HttpsError('failed-precondition', 'dev only');
  }
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in');
  }
  const db = getFirestore();
  const profileRef = db.collection('profiles').doc(request.auth.uid);
  const grant = request.data?.grant;

  if (grant === 'pro') {
    await profileRef.set(
      {
        subscription: {
          active: true,
          productId: 'dev_grant',
          expiresAt: Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000),
          willRenew: true,
          environment: 'DEV',
          lastEventAt: Date.now(),
          updatedAt: FieldValue.serverTimestamp(),
        },
      },
      {merge: true},
    );
  } else if (grant === 'regretCard') {
    await profileRef.set({regretCards: FieldValue.increment(1)}, {merge: true});
  } else if (grant === 'clear') {
    await profileRef.set(
      {subscription: FieldValue.delete(), regretCards: FieldValue.delete()},
      {merge: true},
    );
  } else {
    throw new HttpsError('invalid-argument', "grant must be 'pro' | 'regretCard' | 'clear'");
  }
  return {ok: true};
});
