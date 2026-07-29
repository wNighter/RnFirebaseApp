import React, {useState, useEffect, useMemo} from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Image,
} from 'react-native';
import {getTaskCheckins, getTaskFailures, archiveTask} from '../services/firestore';
import {ChevronLeftIcon, ArchiveBoxIcon} from 'react-native-heroicons/outline';
import {startOfDay, sameDay, getCalendarGrid, MONTH_NAMES, DAY_LABELS} from '../utils/calendar';
import {dateKey, computeStreak, countScheduledDays} from '../utils/taskStats';

// ── Heatmap（已打卡 / 冻结 / 已发推失败 / 应打未打 / 休息日 / 未来） ────────

function Heatmap({task, checkinSet, freezeSet, failureSet}) {
  const today = startOfDay(new Date());
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const cells = useMemo(
    () => getCalendarGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  const cycle = Array.isArray(task.cycleDays) ? task.cycleDays : [];
  const created = task.createdAt?.toDate ? startOfDay(task.createdAt.toDate()) : null;
  const deadline = startOfDay(new Date(task.deadline));

  function prevMonth() {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(y => y - 1); }
    else { setViewMonth(m => m - 1); }
  }
  function nextMonth() {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(y => y + 1); }
    else { setViewMonth(m => m + 1); }
  }

  return (
    <View style={heat.card}>
      <View style={heat.nav}>
        <TouchableOpacity onPress={prevMonth} style={heat.navBtn} activeOpacity={0.6}>
          <Text style={heat.navArrow}>‹</Text>
        </TouchableOpacity>
        <Text style={heat.monthTitle}>{MONTH_NAMES[viewMonth]} {viewYear}</Text>
        <TouchableOpacity onPress={nextMonth} style={heat.navBtn} activeOpacity={0.6}>
          <Text style={heat.navArrow}>›</Text>
        </TouchableOpacity>
      </View>

      <View style={heat.weekRow}>
        {DAY_LABELS.map(l => (
          <Text key={l} style={heat.dowLabel}>{l}</Text>
        ))}
      </View>

      <View style={heat.grid}>
        {cells.map((date, idx) => {
          if (!date) {
            return <View key={`e-${idx}`} style={heat.cell} />;
          }
          const d = startOfDay(date);
          const key = dateKey(d);
          const isFuture = d > today;
          const isCycleDay = cycle.includes(d.getDay());
          const inTaskRange = (!created || d >= created) && d <= deadline;
          const frozen = freezeSet.has(key);
          const checked = checkinSet.has(key) && !frozen;
          const failed = failureSet.has(key); // D-5：认输推文已真实发出的日子，永久疤痕
          const missed =
            !isFuture && !checked && !frozen && !failed &&
            isCycleDay && inTaskRange && !sameDay(d, today);
          const isToday = sameDay(d, today);

          return (
            <View key={idx} style={heat.cell}>
              <View style={[
                heat.day,
                checked && heat.dayChecked,
                frozen && heat.dayFrozen,
                failed && heat.dayFailed,
                missed && heat.dayMissed,
                !checked && !frozen && !failed && !missed && isCycleDay && !isFuture && heat.dayRestCycle,
                isToday && heat.dayToday,
              ]}>
                <Text style={[
                  heat.dayText,
                  checked && heat.dayTextChecked,
                  frozen && heat.dayTextFrozen,
                  failed && heat.dayTextFailed,
                  missed && heat.dayTextMissed,
                  isFuture && heat.dayTextFuture,
                ]}>
                  {failed ? '💣' : date.getDate()}
                </Text>
              </View>
            </View>
          );
        })}
      </View>

      <View style={heat.legend}>
        <View style={heat.legendItem}>
          <View style={[heat.legendDot, {backgroundColor: '#FF6B35'}]} />
          <Text style={heat.legendText}>Checked in</Text>
        </View>
        <View style={heat.legendItem}>
          <View style={[heat.legendDot, {borderWidth: 1.5, borderColor: '#EF4444'}]} />
          <Text style={heat.legendText}>Missed</Text>
        </View>
        {freezeSet.size > 0 && (
          <View style={heat.legendItem}>
            <View style={[heat.legendDot, {backgroundColor: '#BAE6FD'}]} />
            <Text style={heat.legendText}>Frozen</Text>
          </View>
        )}
        {failureSet.size > 0 && (
          <View style={heat.legendItem}>
            <View style={[heat.legendDot, {backgroundColor: '#7F1D1D'}]} />
            <Text style={heat.legendText}>Tweeted</Text>
          </View>
        )}
        <View style={heat.legendItem}>
          <View style={[heat.legendDot, {backgroundColor: '#F1F5F9'}]} />
          <Text style={heat.legendText}>Rest / off</Text>
        </View>
      </View>
    </View>
  );
}

const heat = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  navBtn: {
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: '#FFF0EA',
    alignItems: 'center', justifyContent: 'center',
  },
  navArrow: {fontSize: 18, color: '#FF6B35', fontWeight: '700'},
  monthTitle: {fontSize: 15, fontWeight: '800', color: '#1A1A2E'},
  weekRow: {flexDirection: 'row', marginBottom: 2},
  dowLabel: {
    flex: 1, textAlign: 'center', fontSize: 10, fontWeight: '700',
    color: '#9CA3AF', textTransform: 'uppercase', paddingVertical: 3,
  },
  grid: {flexDirection: 'row', flexWrap: 'wrap'},
  cell: {
    width: `${100 / 7}%`,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 1,
  },
  day: {
    width: 30, height: 30, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
  },
  dayChecked: {backgroundColor: '#FF6B35'},
  dayFrozen: {backgroundColor: '#BAE6FD'},
  dayFailed: {backgroundColor: '#7F1D1D'},
  dayMissed: {borderWidth: 1.5, borderColor: '#EF4444'},
  dayRestCycle: {backgroundColor: '#FFF0EA'},
  dayToday: {borderWidth: 2, borderColor: '#FF6B35'},
  dayText: {fontSize: 12, fontWeight: '600', color: '#374151'},
  dayTextChecked: {color: '#fff', fontWeight: '800'},
  dayTextFrozen: {color: '#0369A1', fontWeight: '800'},
  dayTextFailed: {fontSize: 11},
  dayTextMissed: {color: '#EF4444', fontWeight: '700'},
  dayTextFuture: {color: '#D1D5DB'},
  legend: {
    flexDirection: 'row', gap: 14, marginTop: 10, paddingTop: 10,
    borderTopWidth: 1, borderTopColor: '#FFF0EA',
  },
  legendItem: {flexDirection: 'row', alignItems: 'center', gap: 5},
  legendDot: {width: 11, height: 11, borderRadius: 6},
  legendText: {fontSize: 11, color: '#9CA3AF'},
});

// ── Timeline item ─────────────────────────────────────────────────

function CheckinItem({item, index}) {
  const isFreeze = item.type === 'freeze';
  const date = new Date(item.date);
  const label = date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return (
    <View style={styles.item}>
      <View style={[styles.itemDot, isFreeze && styles.itemDotFreeze]} />
      {index !== 0 && <View style={styles.itemLine} />}
      <View style={styles.itemContent}>
        <Text style={styles.itemDate}>{label}</Text>
        {isFreeze ? (
          <Text style={styles.itemNote}>Freeze day used</Text>
        ) : item.note ? (
          <Text style={styles.itemNote}>{item.note}</Text>
        ) : null}
        {!isFreeze && item.photoUrl ? (
          <Image source={{uri: item.photoUrl}} style={styles.itemPhoto} />
        ) : null}
      </View>
      <View style={[styles.itemBadge, isFreeze && styles.itemBadgeFreeze]}>
        <Text style={styles.itemBadgeText}>{isFreeze ? '❄' : '✓'}</Text>
      </View>
    </View>
  );
}

export default function TaskHistoryScreen({route, navigation}) {
  const {task} = route.params;
  const [checkins, setCheckins] = useState([]);
  const [failures, setFailures] = useState([]);
  const [loading, setLoading] = useState(true);
  const [archiving, setArchiving] = useState(false);

  // 归档：从首页移除、停止提醒与失败追责（isActive = false）
  function handleArchive() {
    Alert.alert(
      'Archive this goal?',
      'It will disappear from Home and no more surrender tweets will be posted for it. Check-in history is kept.',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Archive',
          style: 'destructive',
          onPress: async () => {
            setArchiving(true);
            try {
              await archiveTask(task.id);
              navigation.goBack();
            } catch (e) {
              Alert.alert('Archive failed', e.message);
              setArchiving(false);
            }
          },
        },
      ],
    );
  }

  useEffect(() => {
    Promise.all([
      getTaskCheckins(task.id).catch(() => []),
      getTaskFailures(task.id).catch(() => []),
    ])
      .then(([ci, fl]) => {
        setCheckins(ci);
        setFailures(fl);
      })
      .finally(() => setLoading(false));
  }, [task.id]);

  const checkinSet = useMemo(() => new Set(checkins.map(c => c.date)), [checkins]);
  const freezeSet = useMemo(
    () => new Set(checkins.filter(c => c.type === 'freeze').map(c => c.date)),
    [checkins],
  );
  // 只有推文真实发出的失败日才留疤（D-5）
  const failureSet = useMemo(
    () => new Set(failures.filter(f => f.tweeted).map(f => f.date)),
    [failures],
  );
  const {current, longest} = useMemo(
    () => computeStreak(checkinSet, task.cycleDays),
    [checkinSet, task.cycleDays],
  );
  const completion = Math.min(
    100,
    Math.round((checkinSet.size / countScheduledDays(task)) * 100),
  );

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} activeOpacity={0.7}>
          <ChevronLeftIcon size={28} color="#FF6B35" />
        </TouchableOpacity>
        <Text style={styles.title} numberOfLines={1}>{task.name}</Text>
        <TouchableOpacity
          onPress={handleArchive}
          disabled={archiving}
          style={styles.archiveBtn}
          activeOpacity={0.7}>
          {archiving ? (
            <ActivityIndicator size="small" color="#9CA3AF" />
          ) : (
            <ArchiveBoxIcon size={22} color="#9CA3AF" />
          )}
        </TouchableOpacity>
      </View>

      {/* Stats */}
      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statNum}>🔥 {current}</Text>
          <Text style={styles.statLabel}>Streak</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statNum}>🏆 {longest}</Text>
          <Text style={styles.statLabel}>Best</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statNum}>{completion}%</Text>
          <Text style={styles.statLabel}>Completion</Text>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color="#FF6B35" style={{marginTop: 40}} />
      ) : checkins.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyEmoji}>📋</Text>
          <Text style={styles.emptyText}>No check-ins yet</Text>
          <Text style={styles.emptyHint}>
            Complete your first check-in on the Home screen
          </Text>
        </View>
      ) : (
        <FlatList
          data={checkins}
          keyExtractor={c => c.id}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <View style={styles.heatWrap}>
              <Heatmap
                task={task}
                checkinSet={checkinSet}
                freezeSet={freezeSet}
                failureSet={failureSet}
              />
            </View>
          }
          renderItem={({item, index}) => (
            <CheckinItem item={item} index={index} />
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: '#FFFBF7'},

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 14,
    backgroundColor: '#FFFBF7',
  },
  backBtn: {width: 60},
  archiveBtn: {width: 60, alignItems: 'flex-end', paddingVertical: 2},
  title: {flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: '#1A1A2E'},

  statsRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  statNum: {fontSize: 20, fontWeight: '800', color: '#FF6B35', marginBottom: 2},
  statLabel: {fontSize: 12, color: '#9CA3AF', fontWeight: '500'},

  heatWrap: {marginHorizontal: -16},
  list: {paddingHorizontal: 16, paddingBottom: 32},

  item: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    position: 'relative',
  },
  itemDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FF6B35',
    marginRight: 14,
  },
  itemDotFreeze: {backgroundColor: '#7DD3FC'},
  itemLine: {
    position: 'absolute',
    left: 5,
    bottom: '100%',
    width: 2,
    height: 12,
    backgroundColor: '#FFE8DE',
  },
  itemContent: {flex: 1},
  itemDate: {fontSize: 15, fontWeight: '600', color: '#1A1A2E'},
  itemNote: {fontSize: 13, color: '#6B7280', marginTop: 2},
  itemPhoto: {
    width: 120,
    height: 90,
    borderRadius: 10,
    marginTop: 8,
    resizeMode: 'cover',
  },
  itemBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#D1FAF0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBadgeFreeze: {backgroundColor: '#E0F2FE'},
  itemBadgeText: {color: '#00A878', fontSize: 14, fontWeight: '700'},

  empty: {flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 60},
  emptyEmoji: {fontSize: 48, marginBottom: 12},
  emptyText: {fontSize: 18, fontWeight: '700', color: '#1A1A2E', marginBottom: 6},
  emptyHint: {fontSize: 14, color: '#9CA3AF', textAlign: 'center', paddingHorizontal: 32},
});
