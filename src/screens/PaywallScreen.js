import React, {useEffect, useState} from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, LinearGradient, Stop, Rect} from 'react-native-svg';
import {
  getProOffering,
  purchasePackage,
  restorePurchases,
  isProFromCustomerInfo,
} from '../services/purchases';
import {isGuest} from '../services/auth';
import {PRO_ACTIVE_TASK_LIMIT} from '../config/purchases';

// 三档订阅的展示顺序与角标。packageType 是 RevenueCat 的标准枚举。
const PLAN_ORDER = ['ANNUAL', 'SIX_MONTH', 'MONTHLY'];
const PLAN_META = {
  ANNUAL: {title: 'Yearly', badge: 'BEST VALUE', per: '/year'},
  SIX_MONTH: {title: '6 Months', badge: null, per: '/6 mo'},
  MONTHLY: {title: 'Monthly', badge: null, per: '/month'},
};

export default function PaywallScreen({navigation}) {
  const insets = useSafeAreaInsets();
  const [packages, setPackages] = useState(null); // null = loading
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getProOffering()
      .then(offering => {
        const pkgs = (offering?.availablePackages ?? [])
          .filter(p => PLAN_META[p.packageType])
          .sort(
            (a, b) =>
              PLAN_ORDER.indexOf(a.packageType) - PLAN_ORDER.indexOf(b.packageType),
          );
        setPackages(pkgs);
        setSelected(pkgs[0] ?? null);
      })
      .catch(e => {
        setPackages([]);
        Alert.alert('Store unavailable', e.message);
      });
  }, []);

  async function handleSubscribe() {
    if (!selected) return;
    setBusy(true);
    try {
      const info = await purchasePackage(selected); // 取消返回 null
      if (info && isProFromCustomerInfo(info)) {
        // 即时通道解锁 UI；权威订阅态数秒后由 webhook 写入 profiles
        Alert.alert('Welcome to Pro! 🔥', `You can now run up to ${PRO_ACTIVE_TASK_LIMIT} goals.`);
        navigation.goBack();
      }
    } catch (e) {
      Alert.alert('Purchase failed', e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore() {
    setBusy(true);
    try {
      const info = await restorePurchases();
      if (isProFromCustomerInfo(info)) {
        Alert.alert('Restored', 'Your Pro subscription is back.');
        navigation.goBack();
      } else {
        Alert.alert('Nothing to restore', 'No active subscription found for this Apple ID.');
      }
    } catch (e) {
      Alert.alert('Restore failed', e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.screen}>
      {/* ── 渐变头图（与 Profile hero 同一渐变） ── */}
      <View style={[styles.hero, {paddingTop: insets.top + 16}]}>
        <Svg style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="pw" x1="0.15" y1="0" x2="0.85" y2="1">
              <Stop offset="0" stopColor="#FFC285" />
              <Stop offset="0.5" stopColor="#FF6B35" />
              <Stop offset="1" stopColor="#D63079" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#pw)" />
        </Svg>
        <TouchableOpacity style={styles.closeBtn} onPress={() => navigation.goBack()}>
          <Text style={styles.closeText}>✕</Text>
        </TouchableOpacity>
        <Text style={styles.heroEmoji}>🔥</Text>
        <Text style={styles.heroTitle}>Go Pro</Text>
        <Text style={styles.heroSub}>
          One goal is a warm-up. Run up to {PRO_ACTIVE_TASK_LIMIT} goals at once — and let
          the stakes keep you honest.
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {packages === null ? (
          <ActivityIndicator color="#FF6B35" style={styles.loading} />
        ) : packages.length === 0 ? (
          <Text style={styles.emptyText}>
            Products unavailable. Check your connection and try again.
          </Text>
        ) : (
          packages.map(pkg => {
            const meta = PLAN_META[pkg.packageType];
            const active = selected?.identifier === pkg.identifier;
            return (
              <TouchableOpacity
                key={pkg.identifier}
                style={[styles.planCard, active && styles.planCardActive]}
                activeOpacity={0.8}
                onPress={() => setSelected(pkg)}>
                {meta.badge && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{meta.badge}</Text>
                  </View>
                )}
                <View style={styles.planRow}>
                  <View>
                    <Text style={styles.planTitle}>{meta.title}</Text>
                    <Text style={styles.planPer}>
                      {pkg.product.priceString}
                      {meta.per}
                    </Text>
                  </View>
                  <View style={[styles.radio, active && styles.radioActive]}>
                    {active && <View style={styles.radioDot} />}
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        )}

        {isGuest() && (
          <Text style={styles.guestNote}>
            You're browsing as a guest — sign in with Apple or X before subscribing so
            your purchase stays with your account.
          </Text>
        )}
      </ScrollView>

      <View style={[styles.footer, {paddingBottom: insets.bottom + 12}]}>
        <TouchableOpacity
          style={[styles.cta, (!selected || busy) && styles.ctaDisabled]}
          disabled={!selected || busy}
          onPress={handleSubscribe}>
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.ctaText}>Subscribe</Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity onPress={handleRestore} disabled={busy}>
          <Text style={styles.restoreText}>Restore Purchases</Text>
        </TouchableOpacity>
        <Text style={styles.legalText}>
          Auto-renews until cancelled. Manage in App Store settings.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#FFFBF7'},
  hero: {
    paddingBottom: 28,
    paddingHorizontal: 24,
    alignItems: 'center',
    overflow: 'hidden',
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  closeBtn: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {color: '#fff', fontSize: 15, fontWeight: '700'},
  heroEmoji: {fontSize: 44, marginBottom: 8},
  heroTitle: {fontSize: 30, fontWeight: '900', color: '#fff', letterSpacing: -0.5},
  heroSub: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.9)',
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 8,
  },
  body: {padding: 20, paddingBottom: 8},
  loading: {marginTop: 40},
  emptyText: {textAlign: 'center', color: '#9CA3AF', marginTop: 40, lineHeight: 20},
  planCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#F0E6DE',
    padding: 18,
    marginBottom: 12,
  },
  planCardActive: {borderColor: '#FF6B35'},
  badge: {
    position: 'absolute',
    top: -10,
    right: 14,
    backgroundColor: '#D63079',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: {color: '#fff', fontSize: 10, fontWeight: '900', letterSpacing: 0.6},
  planRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  planTitle: {fontSize: 16, fontWeight: '800', color: '#1A1A2E'},
  planPer: {fontSize: 14, color: '#6B7280', marginTop: 3},
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioActive: {borderColor: '#FF6B35'},
  radioDot: {width: 11, height: 11, borderRadius: 6, backgroundColor: '#FF6B35'},
  guestNote: {
    fontSize: 12,
    color: '#BE185D',
    lineHeight: 17,
    marginTop: 4,
    paddingHorizontal: 4,
  },
  footer: {paddingHorizontal: 20, paddingTop: 4, alignItems: 'center'},
  cta: {
    alignSelf: 'stretch',
    backgroundColor: '#FF6B35',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
  },
  ctaDisabled: {opacity: 0.5},
  ctaText: {color: '#fff', fontSize: 17, fontWeight: '900'},
  restoreText: {color: '#FF6B35', fontSize: 14, fontWeight: '700', marginTop: 14},
  legalText: {color: '#9CA3AF', fontSize: 11, marginTop: 8, textAlign: 'center'},
});
