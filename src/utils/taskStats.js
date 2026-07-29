// 打卡统计工具：进度 / streak 全部由 checkins 实时推导，不依赖 tasks 上的冗余计数字段。

// 日期口径：全 App 统一使用设备本地日期（firestore.js 写入与此处推导一致）。
// 云端惩罚执行器按 task.utcOffsetMinutes 换算到同一本地日历，见 functions/index.js。
export function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayKey() {
  return dateKey(new Date());
}

// createdAt → deadline 之间按 cycleDays 应打卡的天数，作为进度分母
export function countScheduledDays(task) {
  const cycle = Array.isArray(task.cycleDays) ? task.cycleDays : [];
  if (cycle.length === 0) {
    return 1;
  }
  const start = task.createdAt?.toDate ? task.createdAt.toDate() : new Date();
  const end = new Date(task.deadline);
  const d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  let n = 0;
  while (d <= endDay) {
    if (cycle.includes(d.getDay())) {
      n++;
    }
    d.setDate(d.getDate() + 1);
  }
  return Math.max(1, n);
}

// 连续打卡：从今天往回逐日回溯，非打卡日跳过（不断签）；
// 今天是打卡日但还没打卡时不终止（视为"进行中"）。
// longest 为历史最长连续段。
export function computeStreak(dateSet, cycleDays, today = new Date()) {
  const cycle = Array.isArray(cycleDays) ? cycleDays : [];
  if (cycle.length === 0 || dateSet.size === 0) {
    return {current: 0, longest: 0};
  }

  const todayStr = dateKey(today);
  let current = 0;
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (let i = 0; i < 3700; i++) {
    if (cycle.includes(d.getDay())) {
      const key = dateKey(d);
      if (dateSet.has(key)) {
        current++;
      } else if (key !== todayStr) {
        break;
      }
    }
    d.setDate(d.getDate() - 1);
  }

  // longest：把所有打卡日按时间排序，非 cycleDays 间隔不算断
  const sorted = [...dateSet].sort();
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const key of sorted) {
    if (prev === null) {
      run = 1;
    } else {
      run = hasGap(prev, key, cycle) ? 1 : run + 1;
    }
    longest = Math.max(longest, run);
    prev = key;
  }
  return {current, longest};
}

// prev 与 next 两个打卡日之间是否隔着未打卡的 cycleDays 日
function hasGap(prevKey, nextKey, cycle) {
  const d = parseKey(prevKey);
  const end = parseKey(nextKey);
  d.setDate(d.getDate() + 1);
  while (d < end) {
    if (cycle.includes(d.getDay())) {
      return true;
    }
    d.setDate(d.getDate() + 1);
  }
  return false;
}

function parseKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// 把全部 checkins 按 taskId 分组为日期 Set，供首页/我的页一次拉取后派生统计
export function groupCheckinDates(checkins) {
  const map = {};
  for (const c of checkins) {
    if (!map[c.taskId]) {
      map[c.taskId] = new Set();
    }
    map[c.taskId].add(c.date);
  }
  return map;
}

export function buildTaskStats(task, dateSet = new Set()) {
  const total = countScheduledDays(task);
  const count = dateSet.size;
  const {current, longest} = computeStreak(dateSet, task.cycleDays);
  return {
    checkedToday: dateSet.has(todayKey()),
    count,
    total,
    progress: Math.min(100, (count / total) * 100),
    streak: current,
    longestStreak: longest,
  };
}
