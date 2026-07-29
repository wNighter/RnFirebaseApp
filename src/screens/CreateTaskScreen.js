import React, {useState, useMemo, useEffect} from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  Image,
  Alert,
  ActivityIndicator,
  StatusBar,
  Modal,
  Platform,
  Pressable,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, LinearGradient, Stop, Rect} from 'react-native-svg';
import {ChevronLeftIcon} from 'react-native-heroicons/outline';
import {launchImageLibrary} from 'react-native-image-picker';
import DateTimePicker from '@react-native-community/datetimepicker';
import {createTask, updateTaskImageUrl, watchMyProfile} from '../services/firestore';
import {linkXForTweeting} from '../services/auth';
import {requestNotificationPermission} from '../services/notifications';
import {ref, uploadBytes, getDownloadURL} from 'firebase/storage';
import {storage, auth} from '../services/firebase';

import {
  startOfDay,
  sameDay,
  getCalendarGrid,
  MONTH_NAMES,
  DAY_LABELS as CAL_DAY_LABELS,
} from '../utils/calendar';

const FREQ_OPTIONS = [
  {label: 'Every Day', days: [0, 1, 2, 3, 4, 5, 6]},
  {label: 'Weekdays', days: [1, 2, 3, 4, 5]},
  {label: 'Custom', days: null},
];
const FREQ_DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// ── Calendar ──────────────────────────────────────────────────────
function CalendarPicker({deadline, onDeadlineChange, checkInDays}) {
  const today = startOfDay(new Date());
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const cells = useMemo(
    () => getCalendarGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );
  const deadlineDay = startOfDay(deadline);

  const canGoPrev =
    viewYear > today.getFullYear() ||
    (viewYear === today.getFullYear() && viewMonth > today.getMonth());

  function prevMonth() {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(y => y - 1); }
    else { setViewMonth(m => m - 1); }
  }
  function nextMonth() {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(y => y + 1); }
    else { setViewMonth(m => m + 1); }
  }
  function handleDayPress(date) {
    if (!date) return;
    const d = startOfDay(date);
    if (d < today) return;
    onDeadlineChange(d);
  }

  return (
    <View style={calStyles.wrap}>
      {/* 月份导航 */}
      <View style={calStyles.nav}>
        <TouchableOpacity
          onPress={prevMonth}
          disabled={!canGoPrev}
          style={calStyles.navBtn}
          activeOpacity={0.6}>
          <Text style={[calStyles.navArrow, !canGoPrev && calStyles.navArrowDisabled]}>
            ‹
          </Text>
        </TouchableOpacity>
        <Text style={calStyles.monthTitle}>
          {MONTH_NAMES[viewMonth]} {viewYear}
        </Text>
        <TouchableOpacity onPress={nextMonth} style={calStyles.navBtn} activeOpacity={0.6}>
          <Text style={calStyles.navArrow}>›</Text>
        </TouchableOpacity>
      </View>

      {/* 星期标题 */}
      <View style={calStyles.weekRow}>
        {CAL_DAY_LABELS.map(l => (
          <Text key={l} style={calStyles.dowLabel}>{l}</Text>
        ))}
      </View>

      {/* 日期网格 */}
      <View style={calStyles.grid}>
        {cells.map((date, idx) => {
          if (!date) return <View key={`e-${idx}`} style={calStyles.cell} />;
          const d = startOfDay(date);
          const isPast = d < today;
          const isToday = sameDay(d, today);
          const isDeadline = sameDay(d, deadlineDay);
          const isCheckin = !isPast && checkInDays.includes(d.getDay()) && d <= deadlineDay;

          return (
            <TouchableOpacity
              key={idx}
              style={calStyles.cell}
              onPress={() => handleDayPress(date)}
              activeOpacity={isPast ? 1 : 0.7}
              disabled={isPast}>
              <View style={[
                calStyles.dayCircle,
                isCheckin && !isDeadline && calStyles.dayCircleCheckin,
                isToday && !isDeadline && calStyles.dayCircleToday,
                isDeadline && calStyles.dayCircleDeadline,
              ]}>
                <Text style={[
                  calStyles.dayText,
                  isPast && calStyles.dayTextPast,
                  isToday && !isDeadline && calStyles.dayTextToday,
                  isCheckin && !isDeadline && calStyles.dayTextCheckin,
                  isDeadline && calStyles.dayTextDeadline,
                ]}>
                  {date.getDate()}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* 图例 */}
      <View style={calStyles.legend}>
        <View style={calStyles.legendItem}>
          <View style={[calStyles.legendDot, {backgroundColor: '#FFF0EA', borderWidth: 1, borderColor: '#FFD0BC'}]} />
          <Text style={calStyles.legendText}>Check-in day</Text>
        </View>
        <View style={calStyles.legendItem}>
          <View style={[calStyles.legendDot, {backgroundColor: '#FF6B35'}]} />
          <Text style={calStyles.legendText}>Deadline</Text>
        </View>
      </View>
    </View>
  );
}

// ── Contract Preview（D-3 承诺仪式：保存前郑重确认合约） ────────────
function ContractPreviewModal({
  visible,
  name,
  freqLabel,
  deadline,
  reminderLabel,
  tweetText,
  failureImageUri,
  saving,
  xLinked,
  xScreenName,
  xLinking,
  onConnectX,
  onConfirm,
  onCancel,
}) {
  if (!visible) {
    return null;
  }
  const deadlineLabel = deadline.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <View style={contract.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={saving ? undefined : onCancel} />
        <View style={contract.card}>
          <Text style={contract.title}>📜 Your Contract</Text>
          <Text style={contract.goalName}>{name}</Text>

          <View style={contract.row}>
            <Text style={contract.rowLabel}>Frequency</Text>
            <Text style={contract.rowValue}>{freqLabel}</Text>
          </View>
          <View style={contract.row}>
            <Text style={contract.rowLabel}>Deadline</Text>
            <Text style={contract.rowValue}>{deadlineLabel}</Text>
          </View>
          <View style={contract.row}>
            <Text style={contract.rowLabel}>Reminder</Text>
            <Text style={contract.rowValue}>{reminderLabel}</Text>
          </View>

          <View style={contract.stakesBox}>
            <Text style={contract.stakesLabel}>💣 THE STAKES</Text>
            {tweetText ? (
              <>
                <Text style={contract.stakesTweet}>"{tweetText}"</Text>
                {failureImageUri ? (
                  <Image source={{uri: failureImageUri}} style={contract.stakesImage} />
                ) : null}
                <Text style={contract.stakesHint}>
                  Miss a check-in day and this tweet goes public on your X account. For real.
                </Text>
                {xLinked ? (
                  <Text style={contract.xOk}>✓ Posts as @{xScreenName}</Text>
                ) : (
                  <>
                    <Text style={contract.xWarn}>
                      ⚠️ This tweet can't be posted yet — no X account connected.
                    </Text>
                    <TouchableOpacity
                      style={contract.xConnectBtn}
                      onPress={onConnectX}
                      disabled={xLinking || saving}
                      activeOpacity={0.85}>
                      {xLinking ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <Text style={contract.xConnectText}>Connect X to make it real</Text>
                      )}
                    </TouchableOpacity>
                  </>
                )}
              </>
            ) : (
              <Text style={contract.stakesNone}>
                No stakes set — a goal without stakes is just a wish.
              </Text>
            )}
          </View>

          <TouchableOpacity
            style={contract.commitBtn}
            onPress={onConfirm}
            disabled={saving}
            activeOpacity={0.85}>
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={contract.commitText}>I commit 🔥</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={contract.backBtn}
            onPress={onCancel}
            disabled={saving}
            activeOpacity={0.7}>
            <Text style={contract.backText}>Go back</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const contract = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 24,
  },
  card: {
    alignSelf: 'stretch',
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 22,
  },
  title: {fontSize: 13, fontWeight: '800', color: '#9CA3AF', letterSpacing: 1, textTransform: 'uppercase', marginBottom: 8},
  goalName: {fontSize: 22, fontWeight: '900', color: '#1A1A2E', letterSpacing: -0.4, marginBottom: 14},
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F0EA',
  },
  rowLabel: {fontSize: 13, color: '#9CA3AF', fontWeight: '600'},
  rowValue: {fontSize: 13, color: '#1A1A2E', fontWeight: '700'},
  stakesBox: {
    marginTop: 14,
    backgroundColor: '#FDF2F8',
    borderWidth: 1,
    borderColor: '#FBCFE8',
    borderRadius: 14,
    padding: 14,
  },
  stakesLabel: {fontSize: 11, fontWeight: '800', color: '#D63079', letterSpacing: 0.8, marginBottom: 8},
  stakesTweet: {fontSize: 15, color: '#1A1A2E', lineHeight: 21, fontStyle: 'italic'},
  stakesImage: {width: '100%', height: 120, borderRadius: 10, marginTop: 10, resizeMode: 'cover'},
  stakesHint: {fontSize: 12, color: '#BE185D', marginTop: 10, lineHeight: 17},
  stakesNone: {fontSize: 13, color: '#9CA3AF', fontStyle: 'italic', lineHeight: 19},
  xOk: {fontSize: 12, color: '#10B981', fontWeight: '700', marginTop: 10},
  xWarn: {fontSize: 12, color: '#B45309', marginTop: 10, lineHeight: 17, fontWeight: '600'},
  xConnectBtn: {
    marginTop: 10,
    backgroundColor: '#1A1A2E',
    borderRadius: 10,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  xConnectText: {color: '#fff', fontSize: 13, fontWeight: '700'},
  commitBtn: {
    marginTop: 18,
    backgroundColor: '#FF6B35',
    borderRadius: 13,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commitText: {color: '#fff', fontSize: 16, fontWeight: '800'},
  backBtn: {marginTop: 8, paddingVertical: 10, alignItems: 'center'},
  backText: {fontSize: 14, color: '#9CA3AF', fontWeight: '600'},
});

// ── Main Screen ───────────────────────────────────────────────────
function defaultDeadline() {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  d.setHours(23, 59, 59, 0);
  return d;
}

export default function CreateTaskScreen({navigation}) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [deadline, setDeadline] = useState(defaultDeadline());
  const [freqIndex, setFreqIndex] = useState(0);
  const [customDays, setCustomDays] = useState([]);
  const [requirePhoto, setRequirePhoto] = useState(false);
  const [tweetText, setTweetText] = useState('');
  const [failureImage, setFailureImage] = useState(null);
  const [saving, setSaving] = useState(false);
  const [showContract, setShowContract] = useState(false);
  // C-1 提醒时间：默认关闭；开启后默认 08:00
  const [reminderOn, setReminderOn] = useState(false);
  const [reminderDate, setReminderDate] = useState(() => {
    const d = new Date();
    d.setHours(8, 0, 0, 0);
    return d;
  });
  const [showTimePicker, setShowTimePicker] = useState(false);
  // X 绑定状态（发推授权）：赌注要真的能发出去，需要绑定 X 账号
  const [profile, setProfile] = useState(null);
  const [xLinking, setXLinking] = useState(false);

  useEffect(() => watchMyProfile(setProfile), []);

  async function handleConnectX() {
    setXLinking(true);
    try {
      await linkXForTweeting();
      // 成功后 watchMyProfile 会自动收到 xLinked=true，弹窗提示原地变绿
    } catch (e) {
      if (!/cancel/i.test(e.message ?? '')) {
        Alert.alert('Connect failed', e.message);
      }
    } finally {
      setXLinking(false);
    }
  }

  const checkInDays = freqIndex === 2 ? customDays : FREQ_OPTIONS[freqIndex].days;

  const reminderTime = reminderOn
    ? `${String(reminderDate.getHours()).padStart(2, '0')}:${String(reminderDate.getMinutes()).padStart(2, '0')}`
    : null;

  async function toggleReminder(on) {
    setReminderOn(on);
    if (on) {
      // 首次开启时申请通知权限（拒绝也不阻断，仅收不到提醒）
      requestNotificationPermission();
      if (Platform.OS === 'android') {
        setShowTimePicker(true);
      }
    }
  }

  function onTimeChange(event, date) {
    if (Platform.OS === 'android') {
      setShowTimePicker(false);
    }
    if (date) {
      setReminderDate(date);
    }
  }

  function toggleCustomDay(i) {
    setCustomDays(prev =>
      prev.includes(i) ? prev.filter(d => d !== i) : [...prev, i],
    );
  }

  async function pickImage() {
    const result = await launchImageLibrary({mediaType: 'photo', quality: 0.8, selectionLimit: 1});
    if (!result.didCancel && result.assets?.[0]) {
      setFailureImage(result.assets[0]);
    }
  }

  async function uploadFailureImage(taskId) {
    const uid = auth.currentUser?.uid;
    const response = await fetch(failureImage.uri);
    const blob = await response.blob();
    const storageRef = ref(storage, `tasks/${uid}/${taskId}/failure-image.jpg`);
    await uploadBytes(storageRef, blob);
    return getDownloadURL(storageRef);
  }

  // D-3 承诺仪式：Save 先弹出合约预览，郑重确认后才真正落库
  function handleSave() {
    if (!name.trim()) {
      Alert.alert('Give your goal a name');
      return;
    }
    if (freqIndex === 2 && customDays.length === 0) {
      Alert.alert('Select at least one check-in day');
      return;
    }
    setShowContract(true);
  }

  async function confirmSave() {
    setSaving(true);
    try {
      const taskId = await createTask({
        name: name.trim(),
        deadline: deadline.toISOString(),
        cycleDays: checkInDays,
        requirePhotoUpload: requirePhoto,
        failureTweetText: tweetText.trim(),
        failureTweetImageUrl: null,
        reminderTime,
      });
      if (failureImage) {
        const imageUrl = await uploadFailureImage(taskId);
        await updateTaskImageUrl(taskId, imageUrl);
      }
      setShowContract(false);
      Alert.alert('Goal created! 🎯', undefined, [
        {text: 'Let\'s go!', onPress: () => navigation.goBack()},
      ]);
    } catch (error) {
      // 服务端配额拦截（createTaskSecure）：免费用户引导订阅，Pro 用户提示上限。
      // HomeScreen 入口已有前置检查，这里是并发/多端场景的兜底。
      if (error.code === 'functions/resource-exhausted') {
        setShowContract(false);
        const isPro = error.details?.isPro === true;
        if (isPro) {
          Alert.alert(
            'Goal limit reached',
            `Pro allows up to ${error.details?.limit ?? 10} active goals. Archive one to make room.`,
          );
        } else {
          Alert.alert(
            'Free plan is full',
            'One active goal is included for free. Go Pro to run up to 10 at once.',
            [
              {text: 'Not now', style: 'cancel'},
              {text: 'See plans', onPress: () => navigation.navigate('Paywall')},
            ],
          );
        }
      } else {
        Alert.alert('Failed to save', error.message);
      }
    } finally {
      setSaving(false);
    }
  }

  const tweetLen = tweetText.length;
  const tweetOver = tweetLen > 280;
  const disabled = saving || tweetOver;

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      {/* ── 渐变 Header ── */}
      <View style={[styles.header, {paddingTop: insets.top + 12}]}>
        <Svg style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="hg" x1="0.15" y1="0" x2="0.85" y2="1">
              <Stop offset="0" stopColor="#FFC285" />
              <Stop offset="0.55" stopColor="#FF6B35" />
              <Stop offset="1" stopColor="#D63079" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#hg)" />
        </Svg>
        <View style={styles.headerDecorTR} />
        <View style={styles.headerDecorBL} />

        {/* 导航行 */}
        <View style={styles.headerNav}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.backBtn}
            activeOpacity={0.7}>
            <ChevronLeftIcon size={28} color="#fff" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>New Goal</Text>
          <View style={styles.headerRight} />
        </View>

        {/* 磨砂输入卡 */}
        <View style={styles.nameCard}>
          <Text style={styles.nameCardLabel}>GOAL NAME</Text>
          <TextInput
            style={styles.nameInput}
            placeholder="What's your goal?"
            placeholderTextColor="rgba(255,255,255,0.5)"
            value={name}
            onChangeText={setName}
            maxLength={60}
            returnKeyType="done"
            autoFocus
          />
          <Text style={styles.nameCounter}>{name.length}/60</Text>
        </View>

        {/* 磨砂摘要条 */}
        <View style={styles.summaryStrip}>
          <View style={styles.summaryItem}>
            <Text style={styles.summaryIcon}>📅</Text>
            <Text style={styles.summaryText}>
              {Math.ceil((deadline - new Date()) / (1000 * 60 * 60 * 24))}d deadline
            </Text>
          </View>
          <View style={styles.summaryDot} />
          <View style={styles.summaryItem}>
            <Text style={styles.summaryIcon}>🔄</Text>
            <Text style={styles.summaryText}>
              {freqIndex === 2 ? `${customDays.length}d / week` : FREQ_OPTIONS[freqIndex].label}
            </Text>
          </View>
          <View style={styles.summaryDot} />
          <View style={styles.summaryItem}>
            <Text style={styles.summaryIcon}>📸</Text>
            <Text style={styles.summaryText}>{requirePhoto ? 'Photo on' : 'No photo'}</Text>
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + 100}]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>

        {/* 打卡频率 */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>Check-in Frequency</Text>
          <View style={styles.freqRow}>
            {FREQ_OPTIONS.map((opt, i) => (
              <TouchableOpacity
                key={i}
                style={[styles.freqBtn, freqIndex === i && styles.freqBtnActive]}
                onPress={() => setFreqIndex(i)}
                activeOpacity={0.7}>
                <Text style={[styles.freqText, freqIndex === i && styles.freqTextActive]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {freqIndex === 2 && (
            <View style={styles.customDaysRow}>
              {FREQ_DAY_LABELS.map((label, i) => {
                const sel = customDays.includes(i);
                return (
                  <TouchableOpacity
                    key={i}
                    style={[styles.dayBtn, sel && styles.dayBtnSelected]}
                    onPress={() => toggleCustomDay(i)}
                    activeOpacity={0.7}>
                    <Text style={[styles.dayLabel, sel && styles.dayLabelSelected]}>
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* 日历截止日期 */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>Schedule & Deadline</Text>
          <Text style={styles.cardHint}>Tap a date to set your deadline</Text>
          <CalendarPicker
            deadline={deadline}
            onDeadlineChange={setDeadline}
            checkInDays={checkInDays}
          />
        </View>

        {/* 需要拍照 */}
        <View style={[styles.card, styles.rowCard]}>
          <View style={styles.switchInfo}>
            <Text style={styles.switchLabel}>Require photo check-in</Text>
            <Text style={styles.switchDesc}>Must attach a photo to count</Text>
          </View>
          <Switch
            value={requirePhoto}
            onValueChange={setRequirePhoto}
            trackColor={{false: '#F0E6DE', true: '#FFB59A'}}
            thumbColor={requirePhoto ? '#FF6B35' : '#fff'}
          />
        </View>

        {/* C-1 提醒时间 */}
        <View style={styles.card}>
          <View style={styles.reminderRow}>
            <View style={styles.switchInfo}>
              <Text style={styles.switchLabel}>Remind me</Text>
              <Text style={styles.switchDesc}>
                {reminderOn
                  ? `Notification on check-in days at ${reminderTime}`
                  : 'Get a nudge on every check-in day'}
              </Text>
            </View>
            {reminderOn && Platform.OS === 'android' && (
              <TouchableOpacity
                style={styles.timeChip}
                onPress={() => setShowTimePicker(true)}
                activeOpacity={0.7}>
                <Text style={styles.timeChipText}>{reminderTime}</Text>
              </TouchableOpacity>
            )}
            <Switch
              value={reminderOn}
              onValueChange={toggleReminder}
              trackColor={{false: '#F0E6DE', true: '#FFB59A'}}
              thumbColor={reminderOn ? '#FF6B35' : '#fff'}
            />
          </View>
          {reminderOn && Platform.OS === 'ios' && (
            <DateTimePicker
              value={reminderDate}
              mode="time"
              display="spinner"
              onChange={onTimeChange}
              style={styles.iosTimePicker}
            />
          )}
          {showTimePicker && Platform.OS === 'android' && (
            <DateTimePicker
              value={reminderDate}
              mode="time"
              display="default"
              onChange={onTimeChange}
            />
          )}
        </View>

        {/* D-3 承诺仪式：The Stakes 正式步骤（默认展开，可留空跳过） */}
        <View style={[styles.card, styles.stakesCard]}>
          <View style={styles.stakesHeader}>
            <Text style={styles.stakesTitle}>💣 The Stakes</Text>
            <View style={styles.xBadge}>
              <Text style={styles.xBadgeText}>X</Text>
            </View>
          </View>
          <Text style={styles.stakesSubtitle}>
            Write the tweet we'll post from your account if you miss a day.
            Leave it empty if you dare — but a goal without stakes is just a wish.
          </Text>
          <View style={styles.tweetWrap}>
            <TextInput
              style={styles.tweetInput}
              placeholder="I failed today... 😅"
              placeholderTextColor="#BBBBBB"
              value={tweetText}
              onChangeText={setTweetText}
              multiline
              numberOfLines={4}
              maxLength={300}
              textAlignVertical="top"
            />
            <Text style={[styles.tweetCount, tweetOver && styles.tweetCountOver]}>
              {280 - tweetLen}
            </Text>
          </View>
          {failureImage ? (
            <View style={styles.imagePreviewWrap}>
              <Image source={{uri: failureImage.uri}} style={styles.imagePreview} />
              <TouchableOpacity
                style={styles.imageRemoveBtn}
                onPress={() => setFailureImage(null)}>
                <Text style={styles.imageRemoveText}>✕</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={styles.imagePickerBtn} onPress={pickImage} activeOpacity={0.7}>
              <Text style={styles.imagePickerText}>+ Add image</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>

      {/* ── 底部 Save 按钮 ── */}
      <View style={[styles.footer, {paddingBottom: insets.bottom + 12}]}>
        <TouchableOpacity
          style={[styles.saveBtn, disabled && styles.saveBtnDisabled]}
          onPress={handleSave}
          disabled={disabled}
          activeOpacity={0.85}>
          <Svg style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="sg" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#FFA559" />
                <Stop offset="0.5" stopColor="#FF6B35" />
                <Stop offset="1" stopColor="#E8366F" />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#sg)" rx="14" />
          </Svg>
          {saving ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.saveBtnText}>Review Contract 📜</Text>
          )}
        </TouchableOpacity>
      </View>

      <ContractPreviewModal
        visible={showContract}
        name={name.trim()}
        freqLabel={
          freqIndex === 2
            ? `${customDays.length} day${customDays.length === 1 ? '' : 's'} / week`
            : FREQ_OPTIONS[freqIndex].label
        }
        deadline={deadline}
        reminderLabel={reminderOn ? `Daily at ${reminderTime}` : 'Off'}
        tweetText={tweetText.trim()}
        failureImageUri={failureImage?.uri}
        saving={saving}
        xLinked={profile?.xLinked === true}
        xScreenName={profile?.xScreenName}
        xLinking={xLinking}
        onConnectX={handleConnectX}
        onConfirm={confirmSave}
        onCancel={() => setShowContract(false)}
      />
    </View>
  );
}

// ── Calendar styles ───────────────────────────────────────────────
const calStyles = StyleSheet.create({
  wrap: {marginTop: 4},
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  navBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFF0EA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navArrow: {fontSize: 20, color: '#FF6B35', fontWeight: '700'},
  navArrowDisabled: {color: '#D1D5DB'},
  monthTitle: {fontSize: 16, fontWeight: '800', color: '#1A1A2E'},

  weekRow: {flexDirection: 'row', marginBottom: 4},
  dowLabel: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: '#9CA3AF',
    textTransform: 'uppercase',
    paddingVertical: 4,
  },

  grid: {flexDirection: 'row', flexWrap: 'wrap'},
  cell: {
    width: `${100 / 7}%`,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 1,
  },
  dayCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCircleCheckin: {backgroundColor: '#FFF0EA', borderWidth: 1, borderColor: '#FFD0BC'},
  dayCircleToday: {borderWidth: 2, borderColor: '#FF6B35'},
  dayCircleDeadline: {backgroundColor: '#FF6B35'},
  dayText: {fontSize: 14, fontWeight: '500', color: '#374151'},
  dayTextPast: {color: '#D1D5DB'},
  dayTextToday: {color: '#FF6B35', fontWeight: '700'},
  dayTextCheckin: {color: '#E55A28', fontWeight: '700'},
  dayTextDeadline: {color: '#fff', fontWeight: '800'},

  legend: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#FFF0EA',
  },
  legendItem: {flexDirection: 'row', alignItems: 'center', gap: 6},
  legendDot: {width: 12, height: 12, borderRadius: 6},
  legendText: {fontSize: 12, color: '#9CA3AF'},
});

// ── Screen styles ─────────────────────────────────────────────────
const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#FFFBF7'},

  /* Header */
  header: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    overflow: 'hidden',
  },
  headerDecorTR: {
    position: 'absolute',
    top: -50,
    right: -50,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  headerDecorBL: {
    position: 'absolute',
    bottom: -30,
    left: -30,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  headerNav: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  backBtn: {paddingRight: 8, paddingVertical: 4},
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: -0.3,
  },
  headerRight: {width: 52},

  /* Scroll */
  scroll: {flex: 1},
  content: {paddingHorizontal: 16, paddingTop: 16},

  /* 磨砂输入卡（浮在渐变上） */
  nameCard: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.4)',
    padding: 18,
    marginBottom: 12,
  },
  nameCardLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.65)',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  nameInput: {
    fontSize: 22,
    fontWeight: '700',
    color: '#fff',
    minHeight: 36,
    padding: 0,
  },
  nameCounter: {
    marginTop: 8,
    fontSize: 11,
    color: 'rgba(255,255,255,0.45)',
    textAlign: 'right',
  },

  /* 磨砂摘要条 */
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  summaryItem: {flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1, justifyContent: 'center'},
  summaryIcon: {fontSize: 13},
  summaryText: {fontSize: 12, color: 'rgba(255,255,255,0.85)', fontWeight: '600'},
  summaryDot: {width: 1, height: 16, backgroundColor: 'rgba(255,255,255,0.25)'},

  /* Cards */
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#FF6B35',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 3,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#9CA3AF',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 12,
  },
  cardHint: {fontSize: 12, color: '#9CA3AF', marginTop: -8, marginBottom: 10},

  /* Frequency */
  freqRow: {flexDirection: 'row', gap: 8},
  freqBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#F0E6DE',
    alignItems: 'center',
    backgroundColor: '#FFFBF7',
  },
  freqBtnActive: {borderColor: '#FF6B35', backgroundColor: '#FFF0EA'},
  freqText: {fontSize: 13, fontWeight: '600', color: '#9CA3AF'},
  freqTextActive: {color: '#FF6B35'},

  customDaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  dayBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1.5,
    borderColor: '#F0E6DE',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFBF7',
  },
  dayBtnSelected: {backgroundColor: '#FF6B35', borderColor: '#FF6B35'},
  dayLabel: {fontSize: 12, fontWeight: '700', color: '#9CA3AF'},
  dayLabelSelected: {color: '#fff'},

  /* Switch */
  switchInfo: {flex: 1, marginRight: 12},
  switchLabel: {fontSize: 15, fontWeight: '700', color: '#1A1A2E', marginBottom: 2},
  switchDesc: {fontSize: 13, color: '#9CA3AF'},

  /* Reminder (C-1) */
  reminderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timeChip: {
    backgroundColor: '#FFF0EA',
    borderWidth: 1,
    borderColor: '#FFD0BC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 10,
  },
  timeChipText: {fontSize: 14, fontWeight: '800', color: '#FF6B35'},
  iosTimePicker: {marginTop: 4, height: 120},

  /* The Stakes (D-3) */
  stakesCard: {
    borderWidth: 1.5,
    borderColor: '#FBCFE8',
    backgroundColor: '#FFFAFC',
  },
  stakesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  stakesTitle: {fontSize: 16, fontWeight: '900', color: '#D63079', letterSpacing: -0.2},
  stakesSubtitle: {fontSize: 12, color: '#9CA3AF', lineHeight: 18, marginBottom: 12},
  xBadge: {
    backgroundColor: '#F3F4F6',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  xBadgeText: {fontSize: 11, color: '#374151', fontWeight: '800'},

  /* Tweet input */
  tweetWrap: {position: 'relative', marginBottom: 12},
  tweetInput: {
    borderWidth: 1.5,
    borderColor: '#F0E6DE',
    borderRadius: 12,
    padding: 12,
    fontSize: 15,
    color: '#1A1A2E',
    minHeight: 90,
    backgroundColor: '#FFFBF7',
    textAlignVertical: 'top',
  },
  tweetCount: {position: 'absolute', bottom: 10, right: 12, fontSize: 12, color: '#9CA3AF'},
  tweetCountOver: {color: '#EF4444'},

  /* Image picker */
  imagePickerBtn: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#FFD0BC',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    backgroundColor: '#FFFBF7',
  },
  imagePickerText: {fontSize: 14, color: '#FF6B35', fontWeight: '600'},
  imagePreviewWrap: {borderRadius: 12, overflow: 'hidden'},
  imagePreview: {width: '100%', height: 160, resizeMode: 'cover'},
  imageRemoveBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageRemoveText: {color: '#fff', fontSize: 13, fontWeight: '700'},

  /* Footer */
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: '#FFFBF7',
    borderTopWidth: 1,
    borderTopColor: '#F0E6DE',
  },
  saveBtn: {
    height: 54,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  saveBtnDisabled: {opacity: 0.45},
  saveBtnText: {color: '#fff', fontSize: 17, fontWeight: '800', letterSpacing: -0.3},
});
