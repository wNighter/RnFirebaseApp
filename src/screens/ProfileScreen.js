import React, {useState, useCallback, useEffect} from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Image,
  Dimensions,
  StatusBar,
  Linking,
} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, LinearGradient, Stop, Rect} from 'react-native-svg';
import {getCurrentUser, signOut, linkXForTweeting, unlinkX} from '../services/auth';
import {getUserTasks, getAllUserCheckins, watchMyProfile} from '../services/firestore';
import {restorePurchases, isProFromCustomerInfo} from '../services/purchases';
import {isProActive, regretCardsOf} from '../utils/subscription';
import {groupCheckinDates, buildTaskStats} from '../utils/taskStats';

const {width} = Dimensions.get('window');

// ── Avatar ────────────────────────────────────────────────────────
function Avatar({user}) {
  const [imgError, setImgError] = useState(false);
  const photoURL = user?.photoURL;
  const initial =
    user?.displayName?.[0]?.toUpperCase() ??
    user?.email?.[0]?.toUpperCase() ??
    '?';

  return (
    <View style={styles.avatarRing}>
      {photoURL && !imgError ? (
        <Image
          source={{uri: photoURL}}
          style={styles.avatarImg}
          onError={() => setImgError(true)}
        />
      ) : (
        <View style={styles.avatarFallback}>
          <Text style={styles.avatarInitial}>{initial}</Text>
        </View>
      )}
    </View>
  );
}

// ── Stat Card ─────────────────────────────────────────────────────
function StatCard({value, label}) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

// ── Task Row ──────────────────────────────────────────────────────
function TaskRow({task, stats, onPress, isLast}) {
  const days = Math.ceil(
    (new Date(task.deadline) - new Date()) / (1000 * 60 * 60 * 24),
  );
  const overdue = days < 0;
  const pct = Math.round(stats.progress);

  return (
    <>
      <TouchableOpacity
        style={styles.taskRow}
        onPress={onPress}
        activeOpacity={0.7}>
        <View style={styles.taskRowLeft}>
          <Text style={styles.taskName} numberOfLines={1}>
            {task.name}
          </Text>
          <View style={styles.taskMeta}>
            <View
              style={[
                styles.deadlineBadge,
                overdue && styles.deadlineBadgeOver,
              ]}>
              <Text
                style={[styles.deadlineText, overdue && styles.deadlineOver]}>
                {overdue ? 'Overdue' : days === 0 ? 'Due today' : `${days}d left`}
              </Text>
            </View>
            <View style={styles.progressRow}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, {width: `${pct}%`}]} />
              </View>
              <Text style={styles.progressPct}>{pct}%</Text>
            </View>
          </View>
        </View>
        <Text style={styles.arrow}>›</Text>
      </TouchableOpacity>
      {!isLast && <View style={styles.divider} />}
    </>
  );
}

// ── Main Screen ───────────────────────────────────────────────────
export default function ProfileScreen({navigation}) {
  const insets = useSafeAreaInsets();
  const user = getCurrentUser();
  const [tasks, setTasks] = useState([]);
  const [checkinDatesByTask, setCheckinDatesByTask] = useState({});
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [xBusy, setXBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);

  useEffect(() => watchMyProfile(setProfile), []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      Promise.all([getUserTasks(), getAllUserCheckins()])
        .then(([userTasks, allCheckins]) => {
          setTasks(userTasks);
          setCheckinDatesByTask(groupCheckinDates(allCheckins));
        })
        .catch(() => {
          setTasks([]);
          setCheckinDatesByTask({});
        })
        .finally(() => setLoading(false));
    }, []),
  );

  const statsByTask = React.useMemo(() => {
    const map = {};
    for (const t of tasks) {
      map[t.id] = buildTaskStats(t, checkinDatesByTask[t.id] ?? new Set());
    }
    return map;
  }, [tasks, checkinDatesByTask]);

  async function handleConnectX() {
    setXBusy(true);
    try {
      const screenName = await linkXForTweeting();
      Alert.alert('Connected', `Failure tweets will post as @${screenName}.`);
    } catch (e) {
      // 用户在授权页主动取消不算错误（与登录页的处理一致）
      if (!/cancel/i.test(e.message ?? '')) {
        Alert.alert('Connect failed', e.message);
      }
    } finally {
      setXBusy(false);
    }
  }

  function handleDisconnectX() {
    Alert.alert(
      'Disconnect X',
      'Without a connected X account, your surrender tweets cannot be posted — your stakes will not be enforced.',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            setXBusy(true);
            try {
              await unlinkX();
            } catch (e) {
              Alert.alert('Error', e.message);
            } finally {
              setXBusy(false);
            }
          },
        },
      ],
    );
  }

  async function handleRestore() {
    setRestoreBusy(true);
    try {
      const info = await restorePurchases();
      if (isProFromCustomerInfo(info)) {
        Alert.alert('Restored', 'Your Pro subscription is back.');
      } else {
        Alert.alert('Nothing to restore', 'No active subscription found for this Apple ID.');
      }
    } catch (e) {
      Alert.alert('Restore failed', e.message);
    } finally {
      setRestoreBusy(false);
    }
  }

  function handleSignOut() {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          try {
            await signOut();
          } catch (e) {
            Alert.alert('Error', e.message);
          }
        },
      },
    ]);
  }

  const totalCheckins = tasks.reduce(
    (sum, t) => sum + (statsByTask[t.id]?.count ?? 0),
    0,
  );
  const avgCompletion =
    tasks.length === 0
      ? 0
      : Math.round(
          tasks.reduce((sum, t) => sum + (statsByTask[t.id]?.progress ?? 0), 0) /
            tasks.length,
        );

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}>

        {/* ── Gradient Hero ── */}
        <View style={[styles.hero, {paddingTop: insets.top + 20}]}>
          <Svg style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="ph" x1="0.15" y1="0" x2="0.85" y2="1">
                <Stop offset="0" stopColor="#FFC285" />
                <Stop offset="0.5" stopColor="#FF6B35" />
                <Stop offset="1" stopColor="#D63079" />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#ph)" />
          </Svg>

          {/* 装饰圆 */}
          <View style={styles.circleTR} />
          <View style={styles.circleBL} />

          {/* 用户信息 */}
          <Avatar user={user} />
          <Text style={styles.displayName}>
            {user?.displayName ?? 'Anonymous'}
          </Text>
          <Text style={styles.email}>{user?.email ?? ''}</Text>

          {/* 统计行 */}
          <View style={styles.statsRow}>
            <StatCard value={tasks.length} label="Goals" />
            <View style={styles.statDivider} />
            <StatCard value={totalCheckins} label="Check-ins" />
            <View style={styles.statDivider} />
            <StatCard value={`${avgCompletion}%`} label="Avg Done" />
          </View>
        </View>

        {/* ── Content ── */}
        <View style={styles.content}>

          {/* My Tasks */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>MY GOALS</Text>
              <TouchableOpacity
                onPress={() => navigation.navigate('CreateTask')}
                style={styles.newBtn}>
                <Text style={styles.newBtnText}>+ New</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              {loading ? (
                <ActivityIndicator
                  color="#FF6B35"
                  style={styles.loadingIndicator}
                />
              ) : tasks.length === 0 ? (
                <View style={styles.emptyWrap}>
                  <Text style={styles.emptyEmoji}>🎯</Text>
                  <Text style={styles.emptyText}>No goals yet</Text>
                </View>
              ) : (
                tasks.map((task, idx) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    stats={statsByTask[task.id]}
                    isLast={idx === tasks.length - 1}
                    onPress={() => navigation.navigate('TaskHistory', {task})}
                  />
                ))
              )}
            </View>
          </View>

          {/* Account */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>ACCOUNT</Text>
            <View style={styles.card}>
              {/* 订阅状态：Pro 显示到期日并跳系统订阅管理；Free 跳 Paywall */}
              <TouchableOpacity
                style={styles.actionRow}
                activeOpacity={0.7}
                onPress={() =>
                  isProActive(profile)
                    ? Linking.openURL('https://apps.apple.com/account/subscriptions')
                    : navigation.navigate('Paywall')
                }>
                <View>
                  <Text style={styles.xRowTitle}>Subscription</Text>
                  <Text style={styles.xRowSub}>
                    {isProActive(profile)
                      ? `Pro · renews/expires ${profile.subscription.expiresAt
                          .toDate()
                          .toLocaleDateString()}`
                      : 'Free · 1 active goal'}
                  </Text>
                </View>
                {isProActive(profile) ? (
                  <Text style={styles.proBadge}>PRO 🔥</Text>
                ) : (
                  <Text style={styles.xConnect}>Go Pro ›</Text>
                )}
              </TouchableOpacity>
              <View style={styles.divider} />

              {/* 后悔卡余额（webhook 到账，实时推送） */}
              <View style={styles.actionRow}>
                <View>
                  <Text style={styles.xRowTitle}>Regret Cards</Text>
                  <Text style={styles.xRowSub}>Fix a missed day before the tweet goes out</Text>
                </View>
                <Text style={styles.regretCount}>😅 × {regretCardsOf(profile)}</Text>
              </View>
              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.actionRow}
                activeOpacity={0.7}
                disabled={restoreBusy}
                onPress={handleRestore}>
                <Text style={styles.xRowTitle}>Restore Purchases</Text>
                {restoreBusy ? (
                  <ActivityIndicator color="#FF6B35" />
                ) : (
                  <Text style={styles.signOutArrow}>›</Text>
                )}
              </TouchableOpacity>
              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.actionRow}
                activeOpacity={0.7}
                disabled={xBusy}
                onPress={profile?.xLinked ? handleDisconnectX : handleConnectX}>
                <View>
                  <Text style={styles.xRowTitle}>X Account</Text>
                  <Text style={styles.xRowSub}>
                    {profile?.xLinked
                      ? `Surrender tweets post as @${profile.xScreenName}`
                      : 'Connect to make your stakes real'}
                  </Text>
                </View>
                {xBusy ? (
                  <ActivityIndicator color="#FF6B35" />
                ) : profile?.xLinked ? (
                  <Text style={styles.xLinked}>@{profile.xScreenName}</Text>
                ) : (
                  <Text style={styles.xConnect}>Connect ›</Text>
                )}
              </TouchableOpacity>
              <View style={styles.divider} />
              <TouchableOpacity
                style={styles.actionRow}
                activeOpacity={0.7}
                onPress={handleSignOut}>
                <Text style={styles.signOutText}>Sign Out</Text>
                <Text style={styles.signOutArrow}>›</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={{height: insets.bottom + 16}} />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#FFFBF7'},
  scroll: {flexGrow: 1},

  /* ── Hero ── */
  hero: {
    alignItems: 'center',
    paddingBottom: 32,
    paddingHorizontal: 24,
    overflow: 'hidden',
  },
  circleTR: {
    position: 'absolute',
    top: -60,
    right: -60,
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  circleBL: {
    position: 'absolute',
    bottom: 20,
    left: -80,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },

  /* Avatar */
  avatarRing: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.6)',
    marginBottom: 14,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 4},
    shadowOpacity: 0.2,
    shadowRadius: 8,
  },
  avatarImg: {width: '100%', height: '100%'},
  avatarFallback: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {fontSize: 36, fontWeight: '800', color: '#fff'},

  displayName: {
    fontSize: 24,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: -0.5,
    marginBottom: 4,
  },
  email: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.75)',
    marginBottom: 28,
  },

  /* Stats */
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    borderRadius: 20,
    paddingVertical: 16,
    paddingHorizontal: 8,
    width: '100%',
  },
  statCard: {flex: 1, alignItems: 'center'},
  statValue: {
    fontSize: 22,
    fontWeight: '900',
    color: '#fff',
    letterSpacing: -0.5,
  },
  statLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.72)',
    marginTop: 2,
    fontWeight: '500',
  },
  statDivider: {
    width: 1,
    height: 32,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },

  /* Content */
  content: {
    backgroundColor: '#FFFBF7',
    paddingHorizontal: 16,
    paddingTop: 24,
  },

  section: {marginBottom: 24},
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#9CA3AF',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  newBtn: {
    backgroundColor: '#FFF0EA',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  newBtnText: {fontSize: 13, color: '#FF6B35', fontWeight: '700'},

  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    overflow: 'hidden',
    shadowColor: '#FF6B35',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 3,
  },

  /* Task Row */
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  taskRowLeft: {flex: 1, marginRight: 8},
  taskName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1A1A2E',
    marginBottom: 6,
  },
  taskMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  deadlineBadge: {
    backgroundColor: '#FFF0EA',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  deadlineBadgeOver: {backgroundColor: '#FEE2E2'},
  deadlineText: {fontSize: 12, fontWeight: '600', color: '#FF6B35'},
  deadlineOver: {color: '#EF4444'},
  progressRow: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6},
  progressTrack: {
    flex: 1,
    height: 4,
    backgroundColor: '#F0E6DE',
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {height: '100%', backgroundColor: '#FF6B35', borderRadius: 2},
  progressPct: {fontSize: 11, color: '#9CA3AF', fontWeight: '600', width: 28},
  arrow: {fontSize: 20, color: '#D1D5DB'},
  divider: {height: 1, backgroundColor: '#FFF0EA', marginHorizontal: 16},

  /* Empty / Loading */
  loadingIndicator: {padding: 24},
  emptyWrap: {padding: 28, alignItems: 'center'},
  emptyEmoji: {fontSize: 36, marginBottom: 8},
  emptyText: {fontSize: 14, color: '#9CA3AF', fontWeight: '500'},

  /* Account */
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  signOutText: {fontSize: 16, color: '#EF4444', fontWeight: '600'},
  signOutArrow: {fontSize: 20, color: '#EF4444', opacity: 0.5},

  /* X Account row */
  xRowTitle: {fontSize: 16, color: '#1A1A2E', fontWeight: '600'},
  xRowSub: {fontSize: 12, color: '#9CA3AF', marginTop: 2},
  xConnect: {fontSize: 15, color: '#FF6B35', fontWeight: '700'},
  xLinked: {fontSize: 14, color: '#10B981', fontWeight: '600'},
  proBadge: {fontSize: 14, color: '#D63079', fontWeight: '900'},
  regretCount: {fontSize: 14, color: '#1A1A2E', fontWeight: '700'},
});
