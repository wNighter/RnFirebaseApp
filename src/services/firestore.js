import {
  collection,
  doc,
  addDoc,
  updateDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  orderBy,
  serverTimestamp,
} from 'firebase/firestore';
import {httpsCallable} from 'firebase/functions';
import {db, auth, functions} from './firebase';
import {dateKey} from '../utils/taskStats';

// 每个目标默认可用的冻结卡数（D-4：生病/出差可用，用掉当天不算断签）
export const DEFAULT_FREEZES = 2;

// ── Tasks ─────────────────────────────────────────────────────────

// 创建走 createTaskSecure 云函数：服务端强制活跃目标配额（免费 1 个 / Pro 10 个），
// 超额抛 functions/resource-exhausted（error.details 带 {limit, isPro}），调用方据此引导订阅。
// userId/createdAt/isActive/freezesLeft 由服务端写入，客户端只传表单字段。
export async function createTask(taskData) {
  const call = httpsCallable(functions, 'createTaskSecure');
  const {data} = await call({
    ...taskData,
    // 设备时区（分钟，getTimezoneOffset 口径：UTC+8 为 -480）。
    // 惩罚执行器据此把「昨天」换算到用户本地日历，与 checkins.date 的本地日期口径对齐。
    utcOffsetMinutes: new Date().getTimezoneOffset(),
  });
  return data.taskId;
}

export async function updateTaskImageUrl(taskId, imageUrl) {
  await updateDoc(doc(db, 'tasks', taskId), {failureTweetImageUrl: imageUrl});
}

// 归档：从首页移除、惩罚执行器停止追责（查询只扫 isActive == true）
export async function archiveTask(taskId) {
  await updateDoc(doc(db, 'tasks', taskId), {isActive: false});
}

export async function getUserTasks() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Must be signed in to fetch tasks');
  const q = query(
    collection(db, 'tasks'),
    where('userId', '==', uid),
    where('isActive', '==', true),
    orderBy('createdAt', 'desc'),
  );
  const snapshot = await getDocs(q);
  return snapshot.docs.map(d => ({id: d.id, ...d.data()}));
}

// ── Check-ins ─────────────────────────────────────────────────────

function todayStr() {
  return dateKey(new Date()); // 本地日期 YYYY-MM-DD，与 taskStats 的统计口径一致
}

export async function getTodayCheckin(taskId) {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const q = query(
    collection(db, 'checkins'),
    where('userId', '==', uid),
    where('taskId', '==', taskId),
    where('date', '==', todayStr()),
  );
  const snap = await getDocs(q);
  return snap.empty ? null : {id: snap.docs[0].id, ...snap.docs[0].data()};
}

export async function createCheckin(taskId, note = '', photoUrl = null) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Must be signed in to check in');
  return addDoc(collection(db, 'checkins'), {
    userId: uid,
    taskId,
    date: todayStr(),
    note,
    photoUrl,
    createdAt: serverTimestamp(),
  });
}

export async function getTaskCheckins(taskId) {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const q = query(
    collection(db, 'checkins'),
    where('userId', '==', uid),
    where('taskId', '==', taskId),
    orderBy('date', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({id: d.id, ...d.data()}));
}

export async function getAllUserCheckins() {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const q = query(
    collection(db, 'checkins'),
    where('userId', '==', uid),
    orderBy('date', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({id: d.id, ...d.data()}));
}

// ── Freeze（冻结卡，D-4） ─────────────────────────────────────────
// consumeFreeze：用一张冻结卡：写入一条 type:'freeze' 的 checkin（当天不算断签，惩罚执行器同样视为已处理），
// 并扣减任务的 freezesLeft。旧任务没有该字段时按 DEFAULT_FREEZES 计。
export function freezesLeftOf(task) {
  return typeof task.freezesLeft === 'number' ? task.freezesLeft : DEFAULT_FREEZES;
}

export async function consumeFreeze(task) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Must be signed in');
  if (freezesLeftOf(task) <= 0) throw new Error('No freezes left for this goal');
  await addDoc(collection(db, 'checkins'), {
    userId: uid,
    taskId: task.id,
    date: todayStr(),
    type: 'freeze',
    note: '',
    photoUrl: null,
    createdAt: serverTimestamp(),
  });
  await updateDoc(doc(db, 'tasks', task.id), {
    freezesLeft: freezesLeftOf(task) - 1,
  });
  return freezesLeftOf(task) - 1;
}

// ── Profile（X 绑定状态镜像，云函数写入、本人只读） ────────────────
// 订阅 profiles/{uid}，callback 收到 {xLinked, xScreenName} 或 null（未绑定过）。
// 返回取消订阅函数。
export function watchMyProfile(callback) {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    callback(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'profiles', uid),
    snap => callback(snap.exists() ? snap.data() : null),
    () => callback(null),
  );
}

// ── Regret Card（后悔卡：付费补打漏卡日，仅限推文未发出的日期） ────
// 校验、扣卡、写 type:'makeup' checkin 全在云函数事务内完成。
// 失败码：failed-precondition（推已发/非打卡日）、already-exists（已打卡）、
// resource-exhausted（没卡了）。
export async function redeemRegretCard(taskId, date) {
  const call = httpsCallable(functions, 'redeemRegretCard');
  const {data} = await call({taskId, date});
  return data.regretCardsLeft;
}

// 全部失败留痕（HomeScreen 判定哪些漏卡日还能用后悔卡补救）
export async function getAllUserFailures() {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const q = query(collection(db, 'failures'), where('userId', '==', uid));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({id: d.id, ...d.data()}));
}

// ── Failures（失败留痕，D-5：由云端惩罚执行器写入，客户端只读） ────
export async function getTaskFailures(taskId) {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const q = query(
    collection(db, 'failures'),
    where('userId', '==', uid),
    where('taskId', '==', taskId),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({id: d.id, ...d.data()}));
}
