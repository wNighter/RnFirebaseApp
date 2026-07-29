import React, {useState} from 'react';
import {
  View,
  Text,
  StyleSheet,
  Alert,
  Platform,
  Image,
  Dimensions,
  StatusBar,
} from 'react-native';
import Svg, {Defs, LinearGradient, Stop, Rect} from 'react-native-svg';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import AppleSignInButton from '../components/AppleSignInButton';
import TwitterSignInButton from '../components/TwitterSignInButton';
import {signInWithApple, signInWithTwitter, signInAsGuest} from '../services/auth';
import strings from '../i18n/strings';

const {width} = Dimensions.get('window');

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const [appleLoading, setAppleLoading] = useState(false);
  const [twitterLoading, setTwitterLoading] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);

  // A-2 游客模式：先体验后注册
  async function handleGuestSignIn() {
    setGuestLoading(true);
    try {
      await signInAsGuest();
    } catch (error) {
      Alert.alert(strings.login.guestError, error.message);
    } finally {
      setGuestLoading(false);
    }
  }

  async function handleAppleSignIn() {
    setAppleLoading(true);
    try {
      await signInWithApple();
    } catch (error) {
      if (error.code !== 'ERR_CANCELED') {
        Alert.alert(strings.login.appleError, error.message);
      }
    } finally {
      setAppleLoading(false);
    }
  }

  async function handleTwitterSignIn() {
    setTwitterLoading(true);
    try {
      await signInWithTwitter();
    } catch (error) {
      if (error.code !== 'auth/cancelled-popup-request') {
        Alert.alert(strings.login.twitterError, error.message);
      }
    } finally {
      setTwitterLoading(false);
    }
  }

  return (
    <View style={styles.gradient}>
      {/* SVG 渐变背景 */}
      <Svg style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="bg" x1="0.15" y1="0" x2="0.85" y2="1">
            <Stop offset="0" stopColor="#FFC285" />
            <Stop offset="0.5" stopColor="#FF6B35" />
            <Stop offset="1" stopColor="#D63079" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#bg)" />
      </Svg>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      {/* 装饰圆 */}
      <View style={styles.circleTopRight} />
      <View style={styles.circleMidLeft} />
      <View style={styles.circleSmallTop} />

      {/* Logo 区域 */}
      <View style={[styles.logoSection, {paddingTop: insets.top + 40}]}>
        <View style={styles.logoWrap}>
          <Image
            source={require('../assets/logo.png')}
            style={styles.logo}
            resizeMode="contain"
          />
        </View>
        <Text style={styles.appName}>GoalRoast</Text>
        <Text style={styles.tagline}>{strings.login.tagline}</Text>
      </View>

      {/* 磨砂玻璃卡片 */}
      <View style={[styles.card, {marginBottom: insets.bottom + 24}]}>
        <View style={styles.cardInner}>
          <Text style={styles.cardTitle}>{strings.login.cardTitle}</Text>
          <Text style={styles.cardSubtitle}>{strings.login.cardSubtitle}</Text>

          <View style={styles.divider} />

          <View style={styles.buttons}>
            {Platform.OS === 'ios' && (
              <AppleSignInButton onPress={handleAppleSignIn} loading={appleLoading} />
            )}
            <TwitterSignInButton onPress={handleTwitterSignIn} loading={twitterLoading} />
          </View>

          <Text style={styles.guestLink} onPress={guestLoading ? undefined : handleGuestSignIn}>
            {guestLoading ? '…' : strings.login.guestSignIn}
          </Text>

          <Text style={styles.terms}>{strings.login.terms}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gradient: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: '#FF6B35',
  },

  /* 装饰圆形 */
  circleTopRight: {
    position: 'absolute',
    top: -80,
    right: -80,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  circleMidLeft: {
    position: 'absolute',
    top: '30%',
    left: -100,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  circleSmallTop: {
    position: 'absolute',
    top: 120,
    right: 40,
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },

  /* Logo */
  logoSection: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  logoWrap: {
    width: width * 0.42,
    height: width * 0.42,
    borderRadius: width * 0.21,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    overflow: 'hidden',
  },
  logo: {
    width: '102%',
    height: '102%',
  },
  appName: {
    fontSize: 36,
    fontWeight: '900',
    color: '#fff',
    letterSpacing: -1,
    marginBottom: 8,
  },
  tagline: {
    fontSize: 15,
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '500',
    letterSpacing: 0.2,
    textAlign: 'center',
  },

  /* 磨砂卡片（纯 RN 模拟） */
  card: {
    marginHorizontal: 20,
    borderRadius: 28,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.45)',
    shadowColor: '#D63079',
    shadowOffset: {width: 0, height: 12},
    shadowOpacity: 0.35,
    shadowRadius: 28,
    elevation: 12,
  },
  cardInner: {
    paddingHorizontal: 28,
    paddingTop: 28,
    paddingBottom: 24,
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  cardTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#fff',
    textAlign: 'center',
    marginBottom: 8,
    letterSpacing: -0.3,
  },
  cardSubtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.78)',
    textAlign: 'center',
    lineHeight: 21,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.2)',
    marginVertical: 22,
  },
  buttons: {
    width: '100%',
  },
  guestLink: {
    fontSize: 14,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.85)',
    textAlign: 'center',
    marginTop: 16,
    textDecorationLine: 'underline',
  },
  terms: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.55)',
    textAlign: 'center',
    marginTop: 18,
    lineHeight: 18,
    paddingHorizontal: 8,
  },
});
