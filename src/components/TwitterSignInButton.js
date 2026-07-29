import React from 'react';
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  ActivityIndicator,
  View,
} from 'react-native';
import Svg, {Path} from 'react-native-svg';

function XLogo({size = 18, color = '#fff'}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 300 300" fill="none">
      <Path
        d="M178.57 127.15L290.27 0h-26.46l-97.03 110.38L89.34 0H0l117.13 166.93L0 300h26.46l102.4-116.59L207.66 300H297L178.57 127.15zm-36.26 41.26l-11.87-16.62L36.16 19.48H76.3l76.32 106.86 11.87 16.62 99.04 138.67h-40.14l-80.96-113.22z"
        fill={color}
      />
    </Svg>
  );
}

export default function TwitterSignInButton({onPress, loading}) {
  return (
    <TouchableOpacity
      style={styles.button}
      onPress={onPress}
      disabled={loading}
      activeOpacity={0.8}>
      {loading ? (
        <ActivityIndicator color="#fff" />
      ) : (
        <>
          <View style={styles.iconWrap}>
            <XLogo size={21} color="#fff" />
          </View>
          <Text style={styles.label}>Sign in with X</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 14,
    height: 54,
    marginBottom: 12,
    width: '100%',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  iconWrap: {
    marginRight: 10,
  },
  label: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
});
