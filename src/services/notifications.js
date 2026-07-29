// 本地通知调度（C-2 打卡提醒 / C-3 断签最后通牒）。
// 全部为本地通知（notifee），无需推送服务端；每次首页数据加载后整体重算一遍（声明式同步）。
import notifee, {
  AndroidImportance,
  RepeatFrequency,
  TriggerType,
} from '@notifee/react-native';

const CHANNEL_ID = 'goalroast-reminders';
export const LAST_CALL_HOUR = 21; // 打卡日 21:00 未打卡 → 最后通牒

let channelReady = false;
async function ensureChannel() {
  if (channelReady) {
    return;
  }
  await notifee.createChannel({
    id: CHANNEL_ID,
    name: 'Check-in reminders',
    importance: AndroidImportance.HIGH,
  });
  channelReady = true;
}

// iOS 弹授权框；用户拒绝则静默失败（不阻断任何主流程）
export async function requestNotificationPermission() {
  try {
    await notifee.requestPermission();
    return true;
  } catch {
    return false;
  }
}

// 下一个「星期 dow 的 HH:mm」时间戳（若本周该时刻已过则取下周）
function nextOccurrence(dow, hour, minute, from = new Date()) {
  const d = new Date(from);
  d.setHours(hour, minute, 0, 0);
  let diff = (dow - d.getDay() + 7) % 7;
  if (diff === 0 && d <= from) {
    diff = 7;
  }
  d.setDate(d.getDate() + diff);
  return d.getTime();
}

function parseReminderTime(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(str ?? '');
  if (!m) {
    return null;
  }
  return {hour: Number(m[1]), minute: Number(m[2])};
}

// ── 声明式整体同步 ─────────────────────────────────────────────────────────────
// tasks: 活动任务；statsByTask[taskId].checkedToday 决定今天的最后通牒是否需要。
// 策略：先取消本 App 的全部待触发通知，再按当前数据重建 —— 任务增删改、打卡后都能收敛到正确状态。
export async function syncTaskNotifications(tasks, statsByTask = {}) {
  try {
    await notifee.cancelTriggerNotifications();

    const jobs = [];
    const now = new Date();
    const todayDow = now.getDay();

    for (const task of tasks) {
      const cycle = Array.isArray(task.cycleDays) ? task.cycleDays : [];

      // C-2：每任务按 cycleDays × reminderTime 的每周重复提醒
      const time = parseReminderTime(task.reminderTime);
      if (time && cycle.length > 0) {
        for (const dow of cycle) {
          jobs.push(
            scheduleWeekly(task, dow, time.hour, time.minute, {
              id: `rem-${task.id}-${dow}`,
              title: `🔥 ${task.name}`,
              body: 'Time to check in — keep the streak alive.',
            }),
          );
        }
      }

      // C-3：立了认输推文的任务，打卡日 21:00 仍未打卡 → 最后通牒（当日一次性）
      const stats = statsByTask[task.id];
      const isTodayCycleDay = cycle.includes(todayDow);
      const lastCallAt = new Date(now);
      lastCallAt.setHours(LAST_CALL_HOUR, 0, 0, 0);
      if (
        task.failureTweetText &&
        isTodayCycleDay &&
        !(stats?.checkedToday) &&
        lastCallAt > now
      ) {
        jobs.push(
          scheduleOneShot(task, lastCallAt.getTime(), {
            id: `lastcall-${task.id}`,
            title: '💣 Last call',
            body: `Check in "${task.name}" before midnight or your surrender tweet goes public.`,
          }),
        );
      }
    }

    if (jobs.length > 0) {
      await ensureChannel();
      await Promise.all(jobs);
    }
  } catch (e) {
    // 通知调度失败不影响主流程（例如用户未授权）
    console.warn('syncTaskNotifications failed:', e.message);
  }
}

function baseNotification(task, {id, title, body}) {
  return {
    id,
    title,
    body,
    data: {taskId: task.id},
    android: {channelId: CHANNEL_ID, pressAction: {id: 'default'}},
  };
}

function scheduleWeekly(task, dow, hour, minute, content) {
  return notifee.createTriggerNotification(baseNotification(task, content), {
    type: TriggerType.TIMESTAMP,
    timestamp: nextOccurrence(dow, hour, minute),
    repeatFrequency: RepeatFrequency.WEEKLY,
  });
}

function scheduleOneShot(task, timestamp, content) {
  return notifee.createTriggerNotification(baseNotification(task, content), {
    type: TriggerType.TIMESTAMP,
    timestamp,
  });
}

// 打卡完成后立即取消该任务今天的最后通牒
export async function cancelLastCall(taskId) {
  try {
    await notifee.cancelTriggerNotification(`lastcall-${taskId}`);
  } catch {
    // ignore
  }
}

// 冷启动时由通知打开 App → 返回被点通知携带的 taskId（无则 null）
export async function getInitialNotificationTaskId() {
  try {
    const initial = await notifee.getInitialNotification();
    return initial?.notification?.data?.taskId ?? null;
  } catch {
    return null;
  }
}

export {default as notifee, EventType} from '@notifee/react-native';
