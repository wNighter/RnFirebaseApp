import React, {useState, useCallback, useRef, useMemo, useEffect} from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  StatusBar,
  Modal,
  Pressable,
  Animated,
  Share,
  useWindowDimensions,
} from 'react-native';
import Svg, {Defs, LinearGradient, Stop, Rect, Circle} from 'react-native-svg';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useFocusEffect} from '@react-navigation/native';
import {launchCamera, launchImageLibrary} from 'react-native-image-picker';
import {ref, uploadBytes, getDownloadURL} from 'firebase/storage';
import {storage} from '../services/firebase';
import {
  PlusIcon,
  ChevronRightIcon,
  ChevronDownIcon,
  XMarkIcon,
  FlagIcon,
  FireIcon,
} from 'react-native-heroicons/outline';
import {CheckCircleIcon, CheckIcon} from 'react-native-heroicons/solid';
import {getCurrentUser} from '../services/auth';
import {
  getUserTasks,
  getAllUserCheckins,
  getAllUserFailures,
  createCheckin,
  consumeFreeze,
  freezesLeftOf,
  redeemRegretCard,
  watchMyProfile,
} from '../services/firestore';
import {purchaseRegretCard} from '../services/purchases';
import {activeTaskLimit, isProActive, regretCardsOf} from '../utils/subscription';
import {
  syncTaskNotifications,
  cancelLastCall,
  getInitialNotificationTaskId,
  notifee,
  EventType,
  LAST_CALL_HOUR,
} from '../services/notifications';
import {groupCheckinDates, buildTaskStats, todayKey, dateKey} from '../utils/taskStats';

// ─── helpers ────────────────────────────────────────────────────────────────

function daysLeft(deadlineIso) {
  const diff = new Date(deadlineIso) - new Date();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function isTodayCheckinDay(task) {
  const today = new Date().getDay();
  return Array.isArray(task.cycleDays) && task.cycleDays.includes(today);
}

function deadlineLabelOf(task, long = false) {
  const days = daysLeft(task.deadline);
  if (days < 0) {
    return 'Overdue';
  }
  if (days === 0) {
    return 'Due today';
  }
  return long ? `${days} days left` : `${days}d left`;
}

// ─── CheckIn Modal ───────────────────────────────────────────────────────────
// 不再是打卡主路径（主路径为 Hero 卡内长按），保留供未来推送/深链直达打卡使用。

const RING_SIZE = 148;
const RING_CENTER = RING_SIZE / 2;
const RING_RADIUS = 56;
const RING_STROKE = 5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const MOTIVATIONS = [
  'Every rep counts. Show up.',
  'Consistency beats perfection.',
  'You said you would. You are.',
  'Small steps, big results.',
  'This is the way.',
  'One day at a time.',
  'Progress over perfection.',
  'Make it count.',
];

export function CheckInModal({task, onConfirm, onClose}) {
  const progress = useRef(new Animated.Value(0)).current;
  const buttonScale = useRef(new Animated.Value(1)).current;
  const glowScale = useRef(new Animated.Value(1)).current;
  const successScale = useRef(new Animated.Value(0)).current;
  const [completed, setCompleted] = useState(false);
  const progressAnim = useRef(null);
  const glowAnim = useRef(null);

  const motivation = useMemo(
    () => MOTIVATIONS[task.name.length % MOTIVATIONS.length],
    [task.name],
  );

  const strokeDashoffset = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [RING_CIRCUMFERENCE, 0],
  });

  function onPressIn() {
    if (completed) {return;}
    Animated.spring(buttonScale, {toValue: 0.92, useNativeDriver: true}).start();
    glowAnim.current = Animated.loop(
      Animated.sequence([
        Animated.timing(glowScale, {toValue: 1.18, duration: 550, useNativeDriver: true}),
        Animated.timing(glowScale, {toValue: 1.0, duration: 550, useNativeDriver: true}),
      ]),
    );
    glowAnim.current.start();
    progressAnim.current = Animated.timing(progress, {
      toValue: 1,
      duration: 1500,
      useNativeDriver: false,
    });
    progressAnim.current.start(({finished}) => {
      if (!finished) {return;}
      glowAnim.current?.stop();
      glowScale.setValue(1);
      setCompleted(true);
      Animated.spring(successScale, {
        toValue: 1,
        tension: 65,
        friction: 5,
        useNativeDriver: true,
      }).start();
      setTimeout(() => {
        onConfirm();
        onClose();
      }, 950);
    });
  }

  function onPressOut() {
    if (completed) {return;}
    progressAnim.current?.stop();
    glowAnim.current?.stop();
    Animated.spring(buttonScale, {toValue: 1, useNativeDriver: true}).start();
    Animated.spring(glowScale, {toValue: 1, useNativeDriver: true}).start();
    Animated.timing(progress, {toValue: 0, duration: 260, useNativeDriver: false}).start();
  }

  return (
    <Modal transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={modal.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={modal.sheet}>
          <Svg style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="mbg" x1="0.15" y1="0" x2="0.85" y2="1">
                <Stop offset="0" stopColor="#FFC285" />
                <Stop offset="0.5" stopColor="#FF6B35" />
                <Stop offset="1" stopColor="#D63079" />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#mbg)" />
          </Svg>
          <View style={modal.decoTR} />
          <View style={modal.decoBL} />
          <View style={modal.handle} />
          <Text style={modal.taskName} numberOfLines={2}>{task.name}</Text>
          <View style={modal.deadlineRow}>
            <FlagIcon size={13} color="rgba(255,255,255,0.65)" />
            <Text style={modal.deadlineLabel}> {deadlineLabelOf(task, true)}</Text>
          </View>
          <Text style={modal.motivation}>"{motivation}"</Text>
          <View style={modal.ringArea}>
            <Animated.View style={[modal.glowRing, {transform: [{scale: glowScale}]}]} />
            <Pressable onPressIn={onPressIn} onPressOut={onPressOut}>
              <Animated.View style={[modal.ringWrap, {transform: [{scale: buttonScale}]}]}>
                <Svg width={RING_SIZE} height={RING_SIZE}>
                  <Circle
                    cx={RING_CENTER}
                    cy={RING_CENTER}
                    r={RING_RADIUS}
                    stroke="rgba(255,255,255,0.2)"
                    strokeWidth={RING_STROKE}
                    fill="rgba(255,255,255,0.1)"
                  />
                  <AnimatedCircle
                    cx={RING_CENTER}
                    cy={RING_CENTER}
                    r={RING_RADIUS}
                    stroke="rgba(255,255,255,0.95)"
                    strokeWidth={RING_STROKE}
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="round"
                    fill="none"
                    rotation="-90"
                    originX={RING_CENTER}
                    originY={RING_CENTER}
                  />
                </Svg>
                <View style={modal.ringCenter}>
                  {completed ? (
                    <Animated.View style={{transform: [{scale: successScale}]}}>
                      <CheckIcon size={44} color="#fff" />
                    </Animated.View>
                  ) : (
                    <FireIcon size={38} color="#fff" />
                  )}
                </View>
              </Animated.View>
            </Pressable>
          </View>
          <Text style={modal.holdLabel}>
            {completed ? '🎉  Checked in!' : 'Hold to check in'}
          </Text>
          {!completed && (
            <TouchableOpacity onPress={onClose} activeOpacity={0.7} style={modal.cancelBtn}>
              <Text style={modal.cancelText}>Cancel</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

const modal = StyleSheet.create({
  overlay: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)'},
  sheet: {
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingTop: 14,
    paddingBottom: 44,
    paddingHorizontal: 28,
    alignItems: 'center',
    overflow: 'hidden',
    minHeight: 480,
  },
  decoTR: {
    position: 'absolute', top: -50, right: -50,
    width: 160, height: 160, borderRadius: 80,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  decoBL: {
    position: 'absolute', bottom: -60, left: -70,
    width: 200, height: 200, borderRadius: 100,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  handle: {
    width: 40, height: 4,
    backgroundColor: 'rgba(255,255,255,0.4)',
    borderRadius: 2, marginBottom: 28,
  },
  taskName: {
    fontSize: 26, fontWeight: '900', color: '#fff',
    textAlign: 'center', letterSpacing: -0.5, marginBottom: 8,
  },
  deadlineRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 20},
  deadlineLabel: {fontSize: 14, color: 'rgba(255,255,255,0.7)', fontWeight: '500'},
  motivation: {
    fontSize: 15, color: 'rgba(255,255,255,0.88)', fontStyle: 'italic',
    textAlign: 'center', lineHeight: 22, marginBottom: 36, paddingHorizontal: 8,
  },
  ringArea: {
    width: RING_SIZE + 48, height: RING_SIZE + 48,
    alignItems: 'center', justifyContent: 'center', marginBottom: 20,
  },
  glowRing: {
    position: 'absolute',
    width: RING_SIZE + 36, height: RING_SIZE + 36,
    borderRadius: (RING_SIZE + 36) / 2,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  ringWrap: {
    width: RING_SIZE, height: RING_SIZE,
    alignItems: 'center', justifyContent: 'center',
  },
  ringCenter: {position: 'absolute', alignItems: 'center', justifyContent: 'center'},
  holdLabel: {
    fontSize: 17, color: '#fff', fontWeight: '700',
    letterSpacing: 0.2, marginBottom: 20,
  },
  cancelBtn: {paddingVertical: 10, paddingHorizontal: 28},
  cancelText: {fontSize: 15, color: 'rgba(255,255,255,0.55)', fontWeight: '600'},
});

// ─── Photo CheckIn Sheet（requirePhotoUpload 任务的打卡流程） ────────────────
// 长按充能完成后弹出：必须附上照片（拍照或相册）才能落库，可附一句备注。

function PhotoCheckInSheet({task, onDone, onClose}) {
  const insets = useSafeAreaInsets();
  const [photo, setPhoto] = useState(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function pick(fromCamera) {
    try {
      const launch = fromCamera ? launchCamera : launchImageLibrary;
      const result = await launch({
        mediaType: 'photo',
        quality: 0.7,
        selectionLimit: 1,
        saveToPhotos: false,
      });
      if (!result.didCancel && result.assets?.[0]) {
        setPhoto(result.assets[0]);
      }
    } catch (e) {
      Alert.alert('Camera unavailable', e.message);
    }
  }

  async function submit() {
    setSubmitting(true);
    try {
      const uid = getCurrentUser()?.uid;
      const response = await fetch(photo.uri);
      const blob = await response.blob();
      const storageRef = ref(
        storage,
        `users/${uid}/checkins/${task.id}/${todayKey()}.jpg`,
      );
      await uploadBytes(storageRef, blob);
      const photoUrl = await getDownloadURL(storageRef);
      await createCheckin(task.id, note.trim(), photoUrl);
      onDone(task);
      onClose();
    } catch (e) {
      Alert.alert('Check-in failed', e.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={photoSheet.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={submitting ? undefined : onClose} />
        <View style={[photoSheet.sheet, {paddingBottom: insets.bottom + 20}]}>
          <View style={photoSheet.handle} />
          <Text style={photoSheet.title} numberOfLines={2}>{task.name}</Text>
          <Text style={photoSheet.subtitle}>📸 Photo proof required for this goal</Text>

          {photo ? (
            <View style={photoSheet.previewWrap}>
              <Image source={{uri: photo.uri}} style={photoSheet.preview} />
              <TouchableOpacity
                style={photoSheet.retakeBtn}
                onPress={() => setPhoto(null)}
                disabled={submitting}
                activeOpacity={0.8}>
                <Text style={photoSheet.retakeText}>✕</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={photoSheet.pickRow}>
              <TouchableOpacity
                style={photoSheet.pickBtn}
                onPress={() => pick(true)}
                activeOpacity={0.8}>
                <Text style={photoSheet.pickIcon}>📷</Text>
                <Text style={photoSheet.pickLabel}>Take photo</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={photoSheet.pickBtn}
                onPress={() => pick(false)}
                activeOpacity={0.8}>
                <Text style={photoSheet.pickIcon}>🖼️</Text>
                <Text style={photoSheet.pickLabel}>From library</Text>
              </TouchableOpacity>
            </View>
          )}

          <TextInput
            style={photoSheet.noteInput}
            placeholder="Add a note (optional)"
            placeholderTextColor="#BBBBBB"
            value={note}
            onChangeText={setNote}
            maxLength={140}
            editable={!submitting}
          />

          <TouchableOpacity
            style={[photoSheet.confirmBtn, (!photo || submitting) && photoSheet.confirmBtnDisabled]}
            onPress={submit}
            disabled={!photo || submitting}
            activeOpacity={0.85}>
            {submitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={photoSheet.confirmText}>Check in ✓</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const photoSheet = StyleSheet.create({
  overlay: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)'},
  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 12,
    paddingHorizontal: 24,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    backgroundColor: '#E2E8F0',
    borderRadius: 2,
    marginBottom: 18,
  },
  title: {
    fontSize: 20,
    fontWeight: '900',
    color: '#1C1917',
    textAlign: 'center',
    letterSpacing: -0.4,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    color: '#78716C',
    textAlign: 'center',
    fontWeight: '600',
    marginBottom: 18,
  },
  pickRow: {flexDirection: 'row', gap: 12, marginBottom: 14},
  pickBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#FFD0BC',
    borderRadius: 14,
    paddingVertical: 22,
    alignItems: 'center',
    backgroundColor: '#FFFBF7',
  },
  pickIcon: {fontSize: 26, marginBottom: 6},
  pickLabel: {fontSize: 13, color: '#FF6B35', fontWeight: '700'},
  previewWrap: {borderRadius: 14, overflow: 'hidden', marginBottom: 14},
  preview: {width: '100%', height: 200, resizeMode: 'cover'},
  retakeBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retakeText: {color: '#fff', fontSize: 14, fontWeight: '700'},
  noteInput: {
    borderWidth: 1.5,
    borderColor: '#F0E6DE',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1C1917',
    backgroundColor: '#FFFBF7',
    marginBottom: 14,
  },
  confirmBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: '#FF6B35',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnDisabled: {opacity: 0.45},
  confirmText: {color: '#fff', fontSize: 16, fontWeight: '800'},
});

// ─── Tweet Preview Modal（失败威慑：预览认输推文） ──────────────────────────

function TweetPreviewModal({task, onClose}) {
  const user = getCurrentUser();
  const initial = user?.displayName?.[0]?.toUpperCase() ?? '?';
  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={tweet.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={tweet.card}>
          <Text style={tweet.heading}>💣 If you give up, this goes public:</Text>
          <View style={tweet.tweetBox}>
            <View style={tweet.tweetHead}>
              {user?.photoURL ? (
                <Image source={{uri: user.photoURL}} style={tweet.avatar} />
              ) : (
                <View style={[tweet.avatar, tweet.avatarFallback]}>
                  <Text style={tweet.avatarInitial}>{initial}</Text>
                </View>
              )}
              <View>
                <Text style={tweet.name}>{user?.displayName ?? 'You'}</Text>
                <Text style={tweet.meta}>on X · when you miss a day</Text>
              </View>
            </View>
            <Text style={tweet.body}>{task.failureTweetText}</Text>
            {task.failureTweetImageUrl ? (
              <Image source={{uri: task.failureTweetImageUrl}} style={tweet.image} />
            ) : null}
          </View>
          <TouchableOpacity style={tweet.closeBtn} onPress={onClose} activeOpacity={0.8}>
            <Text style={tweet.closeText}>Keep my streak alive</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const tweet = StyleSheet.create({
  overlay: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 24,
  },
  card: {
    alignSelf: 'stretch', backgroundColor: '#fff', borderRadius: 20, padding: 20,
  },
  heading: {fontSize: 15, fontWeight: '800', color: '#1C1917', marginBottom: 14},
  tweetBox: {
    borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 14, padding: 14,
  },
  tweetHead: {flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10},
  avatar: {width: 40, height: 40, borderRadius: 20},
  avatarFallback: {
    backgroundColor: '#FFF0E8', alignItems: 'center', justifyContent: 'center',
  },
  avatarInitial: {fontSize: 17, fontWeight: '800', color: '#FF6B35'},
  name: {fontSize: 14, fontWeight: '800', color: '#1C1917'},
  meta: {fontSize: 12, color: '#94A3B8'},
  body: {fontSize: 15, color: '#1C1917', lineHeight: 22},
  image: {
    width: '100%', height: 150, borderRadius: 10, marginTop: 10, resizeMode: 'cover',
  },
  closeBtn: {
    marginTop: 16, backgroundColor: '#FF6B35', borderRadius: 12,
    paddingVertical: 13, alignItems: 'center',
  },
  closeText: {color: '#fff', fontSize: 15, fontWeight: '800'},
});

// ─── Header Ring ─────────────────────────────────────────────────────────────

const HR = 30;
const HR_SIZE = HR * 2 + 16;
const HR_CIRC = 2 * Math.PI * HR;
const HR_SW = 5;
const HR_C = HR_SIZE / 2;

function HeaderRing({done, total}) {
  const ratio = total > 0 ? Math.min(1, done / total) : 0;
  const offset = HR_CIRC * (1 - ratio);
  return (
    <View style={hring.wrap}>
      <Svg width={HR_SIZE} height={HR_SIZE}>
        <Circle
          cx={HR_C} cy={HR_C} r={HR}
          stroke="rgba(255,255,255,0.22)"
          strokeWidth={HR_SW}
          fill="none"
        />
        <Circle
          cx={HR_C} cy={HR_C} r={HR}
          stroke="rgba(255,255,255,0.92)"
          strokeWidth={HR_SW}
          fill="none"
          strokeDasharray={HR_CIRC}
          strokeDashoffset={offset}
          strokeLinecap="round"
          rotation="-90"
          originX={HR_C}
          originY={HR_C}
        />
      </Svg>
      <View style={hring.center}>
        <Text style={hring.fraction}>
          <Text style={hring.num}>{done}</Text>
          <Text style={hring.of}>/{total}</Text>
        </Text>
      </View>
    </View>
  );
}

const hring = StyleSheet.create({
  wrap: {
    width: HR_SIZE,
    height: HR_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {position: 'absolute', alignItems: 'center'},
  fraction: {lineHeight: 18},
  num: {fontSize: 16, fontWeight: '900', color: '#fff'},
  of: {fontSize: 11, fontWeight: '600', color: 'rgba(255,255,255,0.65)'},
});

// ─── Task Card（休息任务列表用） ─────────────────────────────────────────────

function TaskCard({task, stats, onHistory}) {
  const days = daysLeft(task.deadline);
  const overdue = days < 0;
  const todayIsDay = isTodayCheckinDay(task);
  const checkedIn = stats.checkedToday;

  const stripeColor = checkedIn
    ? '#22C55E'
    : overdue
    ? '#EF4444'
    : todayIsDay
    ? '#FF6B35'
    : '#CBD5E1';

  return (
    <View style={[styles.taskCard, {borderLeftColor: stripeColor}]}>
      <View style={styles.taskCardTop}>
        <View style={styles.taskCardInfo}>
          <Text style={styles.taskName} numberOfLines={1}>{task.name}</Text>
          <View style={styles.taskMeta}>
            <FlagIcon size={12} color={overdue ? '#EF4444' : '#94A3B8'} />
            <Text style={[styles.taskDeadline, overdue && styles.taskDeadlineOver]}>
              {' '}{deadlineLabelOf(task)}
            </Text>
            {stats.streak >= 2 && (
              <Text style={styles.taskStreak}>  🔥 {stats.streak}</Text>
            )}
          </View>
        </View>

        {checkedIn ? (
          <View style={styles.checkedBadge}>
            <CheckCircleIcon size={14} color="#22C55E" />
            <Text style={styles.checkedBadgeText}>Done</Text>
          </View>
        ) : (
          <View style={styles.restDayBadge}>
            <Text style={styles.restDayText}>Rest day</Text>
          </View>
        )}
      </View>

      <View style={styles.progressRow}>
        <View style={styles.progressTrack}>
          <View
            style={[styles.progressFill, {
              width: `${stats.progress}%`,
              backgroundColor: stripeColor,
            }]}
          />
        </View>
        <Text style={styles.progressText}>{Math.round(stats.progress)}%</Text>
      </View>

      <TouchableOpacity
        style={styles.historyRow}
        onPress={() => onHistory(task)}
        activeOpacity={0.7}>
        <Text style={styles.historyLink}>View History</Text>
        <ChevronRightIcon size={13} color="#94A3B8" />
      </TouchableOpacity>
    </View>
  );
}

// ─── Hero Task Card：卡内长按 1.5s 一步打卡 ─────────────────────────────────

const HERO_RING_SIZE = 176;
const HERO_RING_RADIUS = 78;
const HERO_RING_STROKE = 8;
const HERO_RING_CIRC = 2 * Math.PI * HERO_RING_RADIUS;
const HERO_RING_C = HERO_RING_SIZE / 2;
const CHARGE_RADIUS = 64;
const CHARGE_STROKE = 6;
const CHARGE_CIRC = 2 * Math.PI * CHARGE_RADIUS;
const HOLD_DURATION = 1500;

function HeroTaskCard({task, stats, onCheckIn, onHistory, onPreviewTweet, onFreeze, onShare}) {
  const days = daysLeft(task.deadline);
  const overdue = days < 0;
  const stripeColor = stats.checkedToday ? '#22C55E' : overdue ? '#EF4444' : '#FF6B35';
  const ringOffset = HERO_RING_CIRC * (1 - stats.progress / 100);

  const ringScale = useRef(new Animated.Value(1)).current;
  const charge = useRef(new Animated.Value(0)).current;
  const successScale = useRef(new Animated.Value(0)).current;
  const popAnim = useRef(new Animated.Value(0)).current;
  const chargeAnim = useRef(null);
  const [justChecked, setJustChecked] = useState(false);
  const [popStreak, setPopStreak] = useState(null);

  const chargeOffset = charge.interpolate({
    inputRange: [0, 1],
    outputRange: [CHARGE_CIRC, 0],
  });

  const done = stats.checkedToday || justChecked;

  function onPressIn() {
    if (done) {return;}
    Animated.spring(ringScale, {toValue: 0.94, useNativeDriver: true, speed: 50, bounciness: 6}).start();
    chargeAnim.current = Animated.timing(charge, {
      toValue: 1,
      duration: HOLD_DURATION,
      useNativeDriver: false,
    });
    chargeAnim.current.start(async ({finished}) => {
      if (!finished) {return;}
      Animated.spring(ringScale, {toValue: 1, useNativeDriver: true}).start();
      const ok = await onCheckIn(task);
      if (!ok) {
        charge.setValue(0);
        return;
      }
      setJustChecked(true);
      setPopStreak(stats.streak + 1);
      Animated.spring(successScale, {
        toValue: 1, tension: 65, friction: 5, useNativeDriver: true,
      }).start();
      Animated.sequence([
        Animated.spring(popAnim, {toValue: 1, tension: 80, friction: 6, useNativeDriver: true}),
        Animated.delay(1400),
        Animated.timing(popAnim, {toValue: 0, duration: 250, useNativeDriver: true}),
      ]).start();
    });
  }

  function onPressOut() {
    if (done) {return;}
    chargeAnim.current?.stop();
    Animated.spring(ringScale, {toValue: 1, useNativeDriver: true, speed: 50, bounciness: 6}).start();
    Animated.timing(charge, {toValue: 0, duration: 260, useNativeDriver: false}).start();
  }

  return (
    <View style={hero.card}>
      <View style={hero.deadlineRow}>
        <FlagIcon size={13} color={overdue ? '#EF4444' : '#94A3B8'} />
        <Text style={[hero.deadlineLabel, overdue && hero.deadlineLabelOver]}>
          {' '}{deadlineLabelOf(task, true)}
        </Text>
      </View>
      <Text style={hero.taskName} numberOfLines={2}>{task.name}</Text>
      {stats.streak >= 2 && (
        <Text style={hero.streakLine}>🔥 {stats.streak} day streak</Text>
      )}

      <Pressable disabled={done} onPressIn={onPressIn} onPressOut={onPressOut}>
        <Animated.View style={[hero.ringArea, {transform: [{scale: ringScale}]}]}>
          <Svg width={HERO_RING_SIZE} height={HERO_RING_SIZE}>
            <Circle
              cx={HERO_RING_C}
              cy={HERO_RING_C}
              r={HERO_RING_RADIUS}
              stroke="#F1F5F9"
              strokeWidth={HERO_RING_STROKE}
              fill="none"
            />
            <Circle
              cx={HERO_RING_C}
              cy={HERO_RING_C}
              r={HERO_RING_RADIUS}
              stroke={stripeColor}
              strokeWidth={HERO_RING_STROKE}
              strokeDasharray={HERO_RING_CIRC}
              strokeDashoffset={ringOffset}
              strokeLinecap="round"
              fill="none"
              rotation="-90"
              originX={HERO_RING_C}
              originY={HERO_RING_C}
            />
            <AnimatedCircle
              cx={HERO_RING_C}
              cy={HERO_RING_C}
              r={CHARGE_RADIUS}
              stroke="#D63079"
              strokeWidth={CHARGE_STROKE}
              strokeDasharray={CHARGE_CIRC}
              strokeDashoffset={chargeOffset}
              strokeLinecap="round"
              fill="none"
              rotation="-90"
              originX={HERO_RING_C}
              originY={HERO_RING_C}
            />
          </Svg>
          <View style={hero.ringCenter}>
            {justChecked ? (
              <Animated.View style={{transform: [{scale: successScale}], alignItems: 'center'}}>
                <CheckIcon size={44} color="#22C55E" />
                <Text style={[hero.ringLabel, {color: '#22C55E'}]}>Done!</Text>
              </Animated.View>
            ) : stats.checkedToday ? (
              <>
                <CheckCircleIcon size={40} color="#22C55E" />
                <Text style={[hero.ringLabel, {color: '#22C55E'}]}>Done</Text>
              </>
            ) : (
              <>
                <FireIcon size={36} color={stripeColor} />
                <Text style={[hero.ringLabel, {color: stripeColor}]}>Check In</Text>
              </>
            )}
          </View>
          {popStreak !== null && (
            <Animated.View
              pointerEvents="none"
              style={[hero.streakPop, {
                opacity: popAnim,
                transform: [
                  {scale: popAnim},
                  {translateY: popAnim.interpolate({inputRange: [0, 1], outputRange: [8, -14]})},
                ],
              }]}>
              <Text style={hero.streakPopText}>🔥 {popStreak} day streak!</Text>
            </Animated.View>
          )}
        </Animated.View>
      </Pressable>
      {!done && <Text style={hero.holdHint}>Hold the ring to check in</Text>}

      <View style={hero.progressRow}>
        <View style={hero.progressTrack}>
          <View
            style={[hero.progressFill, {width: `${stats.progress}%`, backgroundColor: stripeColor}]}
          />
        </View>
        <Text style={hero.progressText}>{Math.round(stats.progress)}%</Text>
      </View>

      {!!task.failureTweetText && (() => {
        // B-3b 断签风险预警：打卡日 20:00 后仍未打卡 → 威慑条变红色倒计时
        const hour = new Date().getHours();
        const urgent = !done && hour >= LAST_CALL_HOUR - 1;
        return (
          <TouchableOpacity
            style={[hero.deterrentRow, urgent && hero.deterrentRowUrgent]}
            onPress={() => onPreviewTweet(task)}
            activeOpacity={0.7}>
            <Text
              style={[hero.deterrentText, urgent && hero.deterrentTextUrgent]}
              numberOfLines={1}>
              {urgent
                ? `⏳ Surrender tweet goes out in ${24 - hour}h — check in now`
                : '💣 Skip a day and your surrender tweet goes public'}
            </Text>
            <ChevronRightIcon size={12} color={urgent ? '#DC2626' : '#D63079'} />
          </TouchableOpacity>
        );
      })()}

      {!done && freezesLeftOf(task) > 0 && (
        <TouchableOpacity
          onPress={() => onFreeze(task)}
          activeOpacity={0.7}
          style={hero.freezeRow}>
          <Text style={hero.freezeText}>
            🧊 Sick or traveling? Freeze today ({freezesLeftOf(task)} left)
          </Text>
        </TouchableOpacity>
      )}

      {done && (
        <TouchableOpacity
          onPress={() => onShare(task, stats)}
          activeOpacity={0.7}
          style={hero.shareRow}>
          <Text style={hero.shareText}>Share your streak 🔥</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        onPress={() => onHistory(task)}
        activeOpacity={0.7}
        style={hero.historyRow}>
        <Text style={hero.historyLink}>View History</Text>
        <ChevronRightIcon size={13} color="#94A3B8" />
      </TouchableOpacity>
    </View>
  );
}

const hero = StyleSheet.create({
  card: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  deadlineRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 10},
  deadlineLabel: {fontSize: 13, color: '#78716C', fontWeight: '600'},
  deadlineLabelOver: {color: '#EF4444'},
  taskName: {
    fontSize: 28,
    fontWeight: '900',
    color: '#1C1917',
    textAlign: 'center',
    letterSpacing: -0.6,
    marginBottom: 8,
  },
  streakLine: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FF6B35',
    marginBottom: 4,
  },
  ringArea: {
    width: HERO_RING_SIZE,
    height: HERO_RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
    marginBottom: 10,
  },
  ringCenter: {position: 'absolute', alignItems: 'center', justifyContent: 'center'},
  ringLabel: {fontSize: 13, fontWeight: '800', marginTop: 6, letterSpacing: 0.2},
  streakPop: {
    position: 'absolute',
    top: -26,
    backgroundColor: '#FF6B35',
    borderRadius: 99,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  streakPopText: {color: '#fff', fontSize: 13, fontWeight: '800'},
  holdHint: {
    fontSize: 12,
    color: '#94A3B8',
    fontWeight: '600',
    marginBottom: 16,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 260,
    marginTop: 6,
    marginBottom: 14,
  },
  progressTrack: {
    flex: 1,
    height: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {height: '100%', borderRadius: 3},
  progressText: {fontSize: 12, color: '#78716C', fontWeight: '700', minWidth: 32, textAlign: 'right'},
  deterrentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FDEAF1',
    borderRadius: 99,
    paddingVertical: 6,
    paddingHorizontal: 14,
    marginBottom: 12,
    maxWidth: '100%',
  },
  deterrentText: {fontSize: 12, color: '#D63079', fontWeight: '700', flexShrink: 1},
  deterrentRowUrgent: {backgroundColor: '#FEE2E2'},
  deterrentTextUrgent: {color: '#DC2626'},
  freezeRow: {marginBottom: 10, paddingVertical: 2},
  freezeText: {fontSize: 12, color: '#0EA5E9', fontWeight: '600'},
  shareRow: {
    backgroundColor: '#FFF0E8',
    borderRadius: 99,
    paddingVertical: 7,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  shareText: {fontSize: 12, color: '#C2410C', fontWeight: '800'},
  historyRow: {flexDirection: 'row', alignItems: 'center', gap: 4},
  historyLink: {fontSize: 13, color: '#94A3B8', fontWeight: '600'},
});

// ─── Empty State ─────────────────────────────────────────────────────────────

function EmptyState({onCreateTask}) {
  return (
    <View style={styles.emptyWrap}>
      <View style={styles.emptyIconWrap}>
        <FireIcon size={36} color="#FF6B35" />
      </View>
      <Text style={styles.emptyTitle}>Set your first goal</Text>
      <Text style={styles.emptyDesc}>
        Goals you commit to here{'\n'}become habits you keep.
      </Text>
      <TouchableOpacity
        style={styles.emptyCreateBtn}
        onPress={onCreateTask}
        activeOpacity={0.85}>
        <PlusIcon size={17} color="#fff" />
        <Text style={styles.emptyCreateBtnText}>Create First Goal</Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Today Hero Carousel（全屏，多任务分页 + 缩放动效） ─────────────────────

function TodayHeroCarousel({
  tasks,
  statsByTask,
  onCheckIn,
  onHistory,
  onPreviewTweet,
  onFreeze,
  onShare,
  height,
  restCount,
  onPressDownHint,
  listRef,
}) {
  const {width: screenWidth} = useWindowDimensions();
  const [activeIndex, setActiveIndex] = useState(0);
  const scrollX = useRef(new Animated.Value(0)).current;

  const onMomentumScrollEnd = useCallback(({nativeEvent}) => {
    const idx = Math.round(nativeEvent.contentOffset.x / screenWidth);
    setActiveIndex(idx);
  }, [screenWidth]);

  const onScroll = useMemo(
    () => Animated.event(
      [{nativeEvent: {contentOffset: {x: scrollX}}}],
      {useNativeDriver: true},
    ),
    [scrollX],
  );

  const renderItem = useCallback(({item, index}) => {
    const inputRange = [
      (index - 1) * screenWidth,
      index * screenWidth,
      (index + 1) * screenWidth,
    ];
    const scale = scrollX.interpolate({
      inputRange,
      outputRange: [0.92, 1, 0.92],
      extrapolate: 'clamp',
    });
    const opacity = scrollX.interpolate({
      inputRange,
      outputRange: [0.55, 1, 0.55],
      extrapolate: 'clamp',
    });
    return (
      <View style={{width: screenWidth, height}}>
        <Animated.View style={{flex: 1, transform: [{scale}], opacity}}>
          <HeroTaskCard
            task={item}
            stats={statsByTask[item.id]}
            onCheckIn={onCheckIn}
            onHistory={onHistory}
            onPreviewTweet={onPreviewTweet}
            onFreeze={onFreeze}
            onShare={onShare}
          />
        </Animated.View>
      </View>
    );
  }, [screenWidth, height, statsByTask, onCheckIn, onHistory, onPreviewTweet, onFreeze, onShare, scrollX]);

  return (
    <View style={{height}}>
      <Animated.FlatList
        ref={listRef}
        data={tasks}
        renderItem={renderItem}
        keyExtractor={item => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        onMomentumScrollEnd={onMomentumScrollEnd}
        scrollEventThrottle={16}
        getItemLayout={(_, index) => ({
          length: screenWidth,
          offset: screenWidth * index,
          index,
        })}
      />
      {tasks.length > 1 && (
        <View style={heroDots.row}>
          {tasks.map((_, i) => (
            <View key={i} style={[heroDots.dot, i === activeIndex && heroDots.active]} />
          ))}
        </View>
      )}
      {restCount > 0 && (
        <TouchableOpacity
          style={heroDots.downHint}
          onPress={onPressDownHint}
          activeOpacity={0.7}>
          <ChevronDownIcon size={14} color="#94A3B8" />
          <Text style={heroDots.downHintText}>Resting ({restCount})</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const heroDots = StyleSheet.create({
  row: {
    position: 'absolute',
    bottom: 44,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#CBD5E1',
  },
  active: {
    width: 18,
    borderRadius: 3,
    backgroundColor: '#FF6B35',
  },
  downHint: {
    position: 'absolute',
    bottom: 8,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
  },
  downHintText: {fontSize: 12, color: '#94A3B8', fontWeight: '600'},
});

// ─── Home Screen ─────────────────────────────────────────────────────────────

let bannerDismissedDate = null;

const GradientBg = () => (
  <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
    <Defs>
      <LinearGradient id="hbg" x1="0.1" y1="0" x2="0.9" y2="1">
        <Stop offset="0" stopColor="#FF5722" />
        <Stop offset="1" stopColor="#E91E8C" />
      </LinearGradient>
    </Defs>
    <Rect width="100%" height="100%" fill="url(#hbg)" />
  </Svg>
);

export default function HomeScreen({navigation}) {
  const insets = useSafeAreaInsets();
  const {height: windowHeight} = useWindowDimensions();
  const user = getCurrentUser();
  const [tasks, setTasks] = useState([]);
  const [checkinDatesByTask, setCheckinDatesByTask] = useState({});
  const [failureIds, setFailureIds] = useState(new Set()); // failures 文档 id：`${taskId}_${date}`
  const [profile, setProfile] = useState(null); // profiles/{uid}：订阅态 + 后悔卡余额
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [previewTask, setPreviewTask] = useState(null);
  const [checkInTask, setCheckInTask] = useState(null); // 推送深链直达的打卡弹窗
  const [photoTask, setPhotoTask] = useState(null); // 需拍照任务的打卡弹层
  const [notifTaskId, setNotifTaskId] = useState(null);
  const [todayListOpen, setTodayListOpen] = useState(false); // B-6 头部今日清单
  const [trayHeight, setTrayHeight] = useState(0);
  const [restSectionY, setRestSectionY] = useState(0);
  const [bannerHidden, setBannerHidden] = useState(bannerDismissedDate === todayKey());
  const scrollRef = useRef(null);
  const carouselRef = useRef(null);
  const headerPulse = useRef(new Animated.Value(1)).current;
  const allDoneRef = useRef(null);

  const loadData = useCallback(async () => {
    try {
      const [userTasks, allCheckins, allFailures] = await Promise.all([
        getUserTasks(),
        getAllUserCheckins(),
        getAllUserFailures(),
      ]);
      setTasks(userTasks);
      setCheckinDatesByTask(groupCheckinDates(allCheckins));
      setFailureIds(new Set(allFailures.map(f => f.id)));
    } catch {
      setTasks([]);
      setCheckinDatesByTask({});
      setFailureIds(new Set());
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // 订阅态 + 后悔卡余额（云函数写入 profiles/{uid}，此处实时只读）
  useEffect(() => watchMyProfile(setProfile), []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      loadData();
    }, [loadData]),
  );

  const statsByTask = useMemo(() => {
    const map = {};
    for (const t of tasks) {
      map[t.id] = buildTaskStats(t, checkinDatesByTask[t.id] ?? new Set());
    }
    return map;
  }, [tasks, checkinDatesByTask]);

  // 后悔卡可补救清单：昨天是打卡日却没打卡，且惩罚推文还没发出（无 failures 留痕）。
  // 只看「昨天」—— 更早的漏卡日推文几乎必然已发出，窗口已关。
  const rescueList = useMemo(() => {
    const yd = new Date();
    yd.setDate(yd.getDate() - 1);
    const ydKey = dateKey(yd);
    const ydDow = yd.getDay();
    return tasks
      .filter(t => {
        const cycle = Array.isArray(t.cycleDays) ? t.cycleDays : [];
        if (!cycle.includes(ydDow)) return false;
        if (t.createdAt?.toDate && ydKey < dateKey(t.createdAt.toDate())) return false;
        if (t.deadline && ydKey > dateKey(new Date(t.deadline))) return false;
        if ((checkinDatesByTask[t.id] ?? new Set()).has(ydKey)) return false;
        if (failureIds.has(`${t.id}_${ydKey}`)) return false; // 推已发出，不可挽回
        return true;
      })
      .map(t => ({task: t, date: ydKey}));
  }, [tasks, checkinDatesByTask, failureIds]);

  // C-2/C-3：数据就绪后声明式重建本地通知（提醒 + 断签最后通牒），打卡后自动收敛
  useEffect(() => {
    if (loading) {return;}
    syncTaskNotifications(tasks, statsByTask);
  }, [loading, tasks, statsByTask]);

  // C-2 深链：冷启动由通知拉起 / 前台点按通知 → 记录 taskId
  useEffect(() => {
    getInitialNotificationTaskId().then(id => id && setNotifTaskId(id));
    return notifee.onForegroundEvent(({type, detail}) => {
      if (type === EventType.PRESS && detail.notification?.data?.taskId) {
        setNotifTaskId(detail.notification.data.taskId);
      }
    });
  }, []);

  // 数据加载完成后，把通知携带的任务解析成打卡弹窗（已打卡/休息日则忽略）
  useEffect(() => {
    if (!notifTaskId || loading) {return;}
    const task = tasks.find(t => t.id === notifTaskId);
    setNotifTaskId(null);
    if (task && isTodayCheckinDay(task) && !statsByTask[task.id]?.checkedToday) {
      // 需拍照的任务直达照片弹层，其余走长按打卡弹窗
      if (task.requirePhotoUpload) {
        setPhotoTask(task);
      } else {
        setCheckInTask(task);
      }
    }
  }, [notifTaskId, loading, tasks, statsByTask]);

  const markCheckedLocally = useCallback(taskId => {
    setCheckinDatesByTask(prev => {
      const next = {...prev};
      const set = new Set(next[taskId] ?? []);
      set.add(todayKey());
      next[taskId] = set;
      return next;
    });
  }, []);

  const handleCheckIn = useCallback(async task => {
    // 需拍照的任务：长按只是入口，真正落库发生在照片弹层里
    if (task.requirePhotoUpload) {
      setPhotoTask(task);
      return false; // 充能环回退，卡片状态等照片上传成功后再更新
    }
    try {
      await createCheckin(task.id);
      markCheckedLocally(task.id);
      cancelLastCall(task.id); // 今天的最后通牒不用发了
      return true;
    } catch (e) {
      Alert.alert('Check-in failed', e.message);
      return false;
    }
  }, [markCheckedLocally]);

  // 照片打卡完成（PhotoCheckInSheet 已写入 checkin）
  const handlePhotoCheckedIn = useCallback(task => {
    markCheckedLocally(task.id);
    cancelLastCall(task.id);
  }, [markCheckedLocally]);

  // D-4 冻结卡：确认后写 freeze checkin（当天不算断签、不触发失败推文）
  const handleFreeze = useCallback(task => {
    const left = freezesLeftOf(task);
    Alert.alert(
      'Freeze today? 🧊',
      `Today won't count as a miss — no broken streak, no surrender tweet. ` +
        `You'll have ${left - 1} freeze${left - 1 === 1 ? '' : 's'} left for this goal.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Freeze today',
          onPress: async () => {
            try {
              await consumeFreeze(task);
              setTasks(prev =>
                prev.map(t =>
                  t.id === task.id ? {...t, freezesLeft: freezesLeftOf(t) - 1} : t,
                ),
              );
              markCheckedLocally(task.id);
              cancelLastCall(task.id);
            } catch (e) {
              Alert.alert('Freeze failed', e.message);
            }
          },
        },
      ],
    );
  }, [markCheckedLocally]);

  // 后悔卡：补救昨天的漏卡（推文未发出时才有入口）。
  // 有卡直接确认使用；没卡先走 $0.49 内购，到账（webhook → profiles）后再回来点。
  const handleRegret = useCallback((task, date) => {
    const cards = regretCardsOf(profile);
    if (cards > 0) {
      Alert.alert(
        'Use a Regret Card? 😅',
        `Yesterday's miss on "${task.name}" will be marked as checked in — ` +
          `no surrender tweet, streak saved. You have ${cards} card${cards === 1 ? '' : 's'}.`,
        [
          {text: 'Cancel', style: 'cancel'},
          {
            text: 'Fix yesterday',
            onPress: async () => {
              try {
                await redeemRegretCard(task.id, date);
                loadData();
              } catch (e) {
                Alert.alert('Could not fix it', e.message);
              }
            },
          },
        ],
      );
      return;
    }
    Alert.alert(
      'Regret Card',
      'Missed yesterday? A Regret Card ($0.49) marks it as checked in before the surrender tweet goes out.',
      [
        {text: 'Not now', style: 'cancel'},
        {
          text: 'Buy for $0.49',
          onPress: async () => {
            try {
              const bought = await purchaseRegretCard();
              if (bought) {
                Alert.alert(
                  'Purchased 🎉',
                  'Your card arrives in a few seconds — tap the banner again to use it.',
                );
              }
            } catch (e) {
              Alert.alert('Purchase failed', e.message);
            }
          },
        },
      ],
    );
  }, [profile, loadData]);

  // 建目标前置配额检查：免费(含游客) 1 个 → 引导订阅；Pro 10 个 → 提示上限。
  // 这里只是 UX 拦截，服务端 createTaskSecure 才是强制口径。
  const handleAddGoal = useCallback(() => {
    const limit = activeTaskLimit(profile);
    if (tasks.length >= limit) {
      if (isProActive(profile)) {
        Alert.alert(
          'Goal limit reached',
          `Pro allows up to ${limit} active goals. Archive one to make room.`,
        );
      } else {
        navigation.navigate('Paywall');
      }
      return;
    }
    navigation.navigate('CreateTask');
  }, [tasks.length, profile, navigation]);

  // B-4b 分享：把"坚持 + 赌注"的梗带出去
  const handleShare = useCallback((task, stats) => {
    const streakPart =
      stats.streak >= 2
        ? `Day ${stats.streak} of "${task.name}"`
        : `Checked in "${task.name}" today`;
    const stakesPart = task.failureTweetText
      ? ' — with a public surrender tweet on the line. Miss a day and it posts itself. 💣'
      : '. No excuses. 🔥';
    Share.share({message: `${streakPart} on GoalRoast${stakesPart}`}).catch(() => {});
  }, []);

  function handleHistory(task) {
    navigation.navigate('TaskHistory', {task});
  }

  const firstName = user?.displayName?.split(' ')[0] ?? 'there';
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const dateLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric',
  });

  const todayTasks = tasks.filter(t => isTodayCheckinDay(t));
  const restTasks = tasks.filter(t => !isTodayCheckinDay(t));
  const doneToday = todayTasks.filter(t => statsByTask[t.id]?.checkedToday).length;
  const allDone = todayTasks.length > 0 && doneToday === todayTasks.length;
  const pendingCount = todayTasks.length - doneToday;

  // 当天最后一个任务打完：头部进度环脉冲庆祝（仅在会话内从未完成→完成的瞬间触发一次）
  useEffect(() => {
    if (loading) {return;}
    if (allDoneRef.current === null) {
      allDoneRef.current = allDone;
      return;
    }
    if (allDone && !allDoneRef.current) {
      Animated.sequence([
        Animated.spring(headerPulse, {toValue: 1.18, tension: 120, friction: 4, useNativeDriver: true}),
        Animated.spring(headerPulse, {toValue: 1, tension: 120, friction: 5, useNativeDriver: true}),
        Animated.spring(headerPulse, {toValue: 1.1, tension: 120, friction: 4, useNativeDriver: true}),
        Animated.spring(headerPulse, {toValue: 1, tension: 120, friction: 5, useNativeDriver: true}),
      ]).start();
    }
    allDoneRef.current = allDone;
  }, [allDone, loading, headerPulse]);

  function dismissBanner() {
    bannerDismissedDate = todayKey();
    setBannerHidden(true);
  }

  function onBannerPress() {
    const idx = todayTasks.findIndex(t => !statsByTask[t.id]?.checkedToday);
    if (idx >= 0) {
      carouselRef.current?.scrollToIndex({index: idx, animated: true});
    }
  }

  if (loading) {
    return (
      <View style={[styles.screen, styles.loadingScreen]}>
        <GradientBg />
        <ActivityIndicator color="#fff" size="large" />
      </View>
    );
  }

  const showBanner = pendingCount > 0 && !bannerHidden && todayTasks.length > 1;

  return (
    <View style={styles.screen}>
      <GradientBg />
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      {/* ── GRADIENT HEADER ── */}
      <View style={[styles.header, {paddingTop: insets.top + 14}]}>
        <View style={styles.headerTopRow}>
          <View>
            <Text style={styles.greeting}>{greeting}</Text>
            <Text style={styles.userName}>{firstName}</Text>
            <Text style={styles.dateLabel}>{dateLabel}</Text>
          </View>
          <TouchableOpacity
            style={styles.addBtn}
            onPress={handleAddGoal}
            activeOpacity={0.8}>
            <PlusIcon size={20} color="#FF6B35" />
          </TouchableOpacity>
        </View>

        {todayTasks.length > 0 && (
          <Pressable
            style={styles.headerRingRow}
            onPress={() => setTodayListOpen(v => !v)}>
            <Animated.View style={{transform: [{scale: headerPulse}]}}>
              <HeaderRing done={doneToday} total={todayTasks.length} />
            </Animated.View>
            <View style={styles.ringMeta}>
              <Text style={styles.ringMetaLine}>
                <Text style={styles.ringMetaBold}>{doneToday} of {todayTasks.length}</Text>
                {' '}goals done today
              </Text>
              {allDone ? (
                <Text style={styles.ringAllDone}>All done — great work! 🎉</Text>
              ) : (
                <Text style={styles.ringExpandHint}>
                  {todayListOpen ? 'Hide list ▴' : 'See today\'s list ▾'}
                </Text>
              )}
            </View>
          </Pressable>
        )}

        {/* B-6：进度环展开为今日任务清单，点某项跳到对应轮播页 */}
        {todayListOpen && todayTasks.length > 0 && (
          <View style={styles.todayList}>
            {todayTasks.map((t, i) => {
              const checked = statsByTask[t.id]?.checkedToday;
              return (
                <TouchableOpacity
                  key={t.id}
                  style={styles.todayListRow}
                  activeOpacity={0.7}
                  onPress={() => {
                    setTodayListOpen(false);
                    carouselRef.current?.scrollToIndex({index: i, animated: true});
                  }}>
                  {checked ? (
                    <CheckCircleIcon size={16} color="#B9F6CA" />
                  ) : (
                    <View style={styles.todayListDot} />
                  )}
                  <Text
                    style={[styles.todayListName, checked && styles.todayListNameDone]}
                    numberOfLines={1}>
                    {t.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>

      {/* ── WHITE TRAY ── */}
      <View style={styles.tray} onLayout={e => setTrayHeight(e.nativeEvent.layout.height)}>
        {showBanner && (
          <View style={styles.banner}>
            <Pressable style={styles.bannerBody} onPress={onBannerPress}>
              <Text style={styles.bannerText}>
                {pendingCount} {pendingCount === 1 ? 'goal' : 'goals'} left today — jump to it
              </Text>
            </Pressable>
            <TouchableOpacity onPress={dismissBanner} style={styles.bannerClose} activeOpacity={0.7}>
              <XMarkIcon size={15} color="#C2410C" />
            </TouchableOpacity>
          </View>
        )}
        <ScrollView
          ref={scrollRef}
          style={styles.scrollFill}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scroll,
            {paddingBottom: insets.bottom + 32},
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {setRefreshing(true); loadData();}}
              tintColor="#FF6B35"
            />
          }>

          {tasks.length === 0 ? (
            <EmptyState onCreateTask={handleAddGoal} />
          ) : (
            <>
              {/* 后悔卡补救横幅：昨天漏卡且推文未发出的目标（窗口到次日早上关闭） */}
              {rescueList.map(({task, date}) => (
                <TouchableOpacity
                  key={`rescue-${task.id}`}
                  style={styles.rescueBanner}
                  activeOpacity={0.8}
                  onPress={() => handleRegret(task, date)}>
                  <Text style={styles.rescueEmoji}>😅</Text>
                  <View style={styles.rescueTextWrap}>
                    <Text style={styles.rescueTitle} numberOfLines={1}>
                      Missed yesterday — "{task.name}"
                    </Text>
                    <Text style={styles.rescueSub}>
                      {regretCardsOf(profile) > 0
                        ? `Fix it with a Regret Card (${regretCardsOf(profile)} left) before the tweet goes out`
                        : 'Fix it with a Regret Card ($0.49) before the tweet goes out'}
                    </Text>
                  </View>
                  <ChevronRightIcon size={14} color="#BE185D" />
                </TouchableOpacity>
              ))}
              {/* 轮播容器有 -22 的负上边距（heroWrap 全出血），横幅在其上方时补偿间距 */}
              {rescueList.length > 0 && todayTasks.length > 0 && (
                <View style={styles.rescueSpacer} />
              )}

              {todayTasks.length > 0 && (
                <View style={styles.heroWrap}>
                  <TodayHeroCarousel
                    tasks={todayTasks}
                    statsByTask={statsByTask}
                    onCheckIn={handleCheckIn}
                    onHistory={handleHistory}
                    onPreviewTweet={setPreviewTask}
                    onFreeze={handleFreeze}
                    onShare={handleShare}
                    height={trayHeight || windowHeight * 0.65}
                    restCount={restTasks.length}
                    listRef={carouselRef}
                    onPressDownHint={() =>
                      scrollRef.current?.scrollTo({y: restSectionY, animated: true})
                    }
                  />
                </View>
              )}

              {restTasks.length > 0 && (
                <View
                  style={styles.section}
                  onLayout={e => setRestSectionY(e.nativeEvent.layout.y)}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>RESTING</Text>
                    <View style={styles.sectionBadgeGray}>
                      <Text style={styles.sectionBadgeNumGray}>{restTasks.length}</Text>
                    </View>
                  </View>
                  {restTasks.map(task => (
                    <TaskCard
                      key={task.id}
                      task={task}
                      stats={statsByTask[task.id]}
                      onHistory={handleHistory}
                    />
                  ))}
                </View>
              )}
            </>
          )}
        </ScrollView>
      </View>

      {previewTask && (
        <TweetPreviewModal task={previewTask} onClose={() => setPreviewTask(null)} />
      )}

      {/* 推送深链直达的打卡弹窗（保留的 CheckInModal 场景） */}
      {checkInTask && (
        <CheckInModal
          task={checkInTask}
          onConfirm={() => handleCheckIn(checkInTask)}
          onClose={() => setCheckInTask(null)}
        />
      )}

      {/* 需拍照任务的打卡弹层：照片上传成功才算打卡 */}
      {photoTask && (
        <PhotoCheckInSheet
          task={photoTask}
          onDone={handlePhotoCheckedIn}
          onClose={() => setPhotoTask(null)}
        />
      )}
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#FF5722'},
  loadingScreen: {alignItems: 'center', justifyContent: 'center'},

  // Header
  header: {
    paddingHorizontal: 20,
    paddingBottom: 22,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  greeting: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.72)',
    fontWeight: '500',
    letterSpacing: 0.2,
    marginBottom: 2,
  },
  userName: {
    fontSize: 30,
    fontWeight: '900',
    color: '#fff',
    letterSpacing: -0.8,
    marginBottom: 3,
  },
  dateLabel: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.6)',
    fontWeight: '500',
  },
  addBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 4,
  },
  headerRingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  ringMeta: {justifyContent: 'center'},
  ringMetaLine: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.78)',
    fontWeight: '500',
  },
  ringMetaBold: {
    fontSize: 14,
    color: '#fff',
    fontWeight: '800',
  },
  ringAllDone: {
    fontSize: 12,
    color: '#fff',
    fontWeight: '700',
    marginTop: 3,
  },
  ringExpandHint: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.6)',
    fontWeight: '600',
    marginTop: 3,
  },

  // B-6 今日清单（头部展开）
  todayList: {
    marginTop: 12,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    borderRadius: 14,
    paddingVertical: 4,
    paddingHorizontal: 14,
  },
  todayListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
  },
  todayListDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.55)',
    marginHorizontal: 1,
  },
  todayListName: {flex: 1, fontSize: 13, color: '#fff', fontWeight: '700'},
  todayListNameDone: {
    color: 'rgba(255,255,255,0.55)',
    textDecorationLine: 'line-through',
  },

  // White tray
  tray: {
    flex: 1,
    backgroundColor: '#F7F6F3',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  scroll: {
    paddingHorizontal: 16,
    paddingTop: 22,
  },
  scrollFill: {flex: 1},

  // Pending-goals banner（悬浮在 tray 顶部，可关闭）
  banner: {
    position: 'absolute',
    top: 12,
    left: 16,
    right: 16,
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF0E8',
    borderWidth: 1,
    borderColor: '#FFD0BC',
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 3},
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  bannerBody: {flex: 1, paddingVertical: 11, paddingLeft: 14},
  bannerText: {fontSize: 13, fontWeight: '700', color: '#C2410C'},
  bannerClose: {paddingHorizontal: 12, paddingVertical: 11},

  // 后悔卡补救横幅（昨天漏卡、推文未发出）
  rescueBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FDF2F8',
    borderWidth: 1,
    borderColor: '#FBCFE8',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  rescueEmoji: {fontSize: 20, marginRight: 10},
  rescueTextWrap: {flex: 1, marginRight: 8},
  rescueTitle: {fontSize: 13, fontWeight: '800', color: '#9D174D'},
  rescueSub: {fontSize: 11, color: '#BE185D', marginTop: 2, lineHeight: 15},
  rescueSpacer: {height: 22},

  // Today hero carousel (full-bleed, cancels scroll content padding)
  heroWrap: {
    marginHorizontal: -16,
    marginTop: -22,
  },

  // Sections
  section: {marginBottom: 20},
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  sectionBadgeGray: {
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    backgroundColor: '#F1F5F9',
  },
  sectionBadgeNumGray: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
  },

  // Task card (on white)
  taskCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
    borderLeftWidth: 3,
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  taskCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  taskCardInfo: {flex: 1, marginRight: 12},
  taskName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1C1917',
    marginBottom: 4,
    letterSpacing: -0.1,
  },
  taskMeta: {flexDirection: 'row', alignItems: 'center'},
  taskDeadline: {fontSize: 12, color: '#78716C', fontWeight: '500'},
  taskDeadlineOver: {color: '#EF4444'},
  taskStreak: {fontSize: 12, color: '#FF6B35', fontWeight: '700'},

  checkedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F0FDF4',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#D1FAE5',
  },
  checkedBadgeText: {color: '#22C55E', fontSize: 12, fontWeight: '700'},

  restDayBadge: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  restDayText: {color: '#94A3B8', fontSize: 12, fontWeight: '600'},

  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  progressTrack: {
    flex: 1,
    height: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {height: '100%', borderRadius: 3},
  progressText: {
    fontSize: 11,
    color: '#78716C',
    fontWeight: '600',
    minWidth: 30,
    textAlign: 'right',
  },

  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 10,
  },
  historyLink: {fontSize: 12, color: '#94A3B8', fontWeight: '600'},

  // Empty state
  emptyWrap: {paddingTop: 60, alignItems: 'center'},
  emptyIconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#FFF0E8',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#1C1917',
    marginBottom: 10,
    letterSpacing: -0.3,
  },
  emptyDesc: {
    fontSize: 14,
    color: '#78716C',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 32,
  },
  emptyCreateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FF6B35',
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 32,
    shadowColor: '#FF6B35',
    shadowOffset: {width: 0, height: 4},
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 5,
  },
  emptyCreateBtnText: {color: '#fff', fontSize: 15, fontWeight: '800'},
});
