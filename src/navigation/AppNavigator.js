import React, {useEffect, useState} from 'react';
import {ActivityIndicator, View, StyleSheet} from 'react-native';
import {NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {HomeIcon} from 'react-native-heroicons/solid';
import {HomeIcon as HomeOutlineIcon} from 'react-native-heroicons/outline';
import {UserIcon} from 'react-native-heroicons/solid';
import {UserIcon as UserOutlineIcon} from 'react-native-heroicons/outline';
import {onAuthStateChanged} from '../services/auth';
import {initPurchases} from '../services/purchases';

import LoginScreen from '../screens/LoginScreen';
import HomeScreen from '../screens/HomeScreen';
import CreateTaskScreen from '../screens/CreateTaskScreen';
import ProfileScreen from '../screens/ProfileScreen';
import TaskHistoryScreen from '../screens/TaskHistoryScreen';
import PaywallScreen from '../screens/PaywallScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const ACTIVE = '#FF6B35';
const INACTIVE = '#9CA3AF';

function TabHomeIcon({focused}) {
  const color = focused ? ACTIVE : INACTIVE;
  return focused
    ? <HomeIcon size={24} color={color} />
    : <HomeOutlineIcon size={24} color={color} />;
}

function TabProfileIcon({focused}) {
  const color = focused ? ACTIVE : INACTIVE;
  return focused
    ? <UserIcon size={24} color={color} />
    : <UserOutlineIcon size={24} color={color} />;
}

function HomeTabs() {
  return (
    <Tab.Navigator
      screenOptions={({route}) => ({
        headerShown: false,
        tabBarIcon: ({focused}) =>
          route.name === 'Home' ? (
            <TabHomeIcon focused={focused} />
          ) : (
            <TabProfileIcon focused={focused} />
          ),
        tabBarActiveTintColor: '#FF6B35',
        tabBarInactiveTintColor: '#9CA3AF',
        tabBarStyle: {
          backgroundColor: '#fff',
          borderTopWidth: 1,
          borderTopColor: '#F0E6DE',
          height: 80,
          paddingBottom: 20,
          paddingTop: 10,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: '700',
        },
      })}>
      <Tab.Screen name="Home" component={HomeScreen} options={{tabBarLabel: 'Home'}} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{tabBarLabel: 'Me'}} />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const [initializing, setInitializing] = useState(true);
  const [user, setUser] = useState(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(currentUser => {
      setUser(currentUser);
      if (currentUser) {
        // RevenueCat 的 appUserID 必须是 Firebase uid，webhook 才能把
        // 订阅态写回 profiles/{uid}（见 services/purchases.js）
        initPurchases(currentUser.uid);
      }
      if (initializing) {
        setInitializing(false);
      }
    });
    return unsubscribe;
  }, [initializing]);

  if (initializing) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#FF6B35" />
      </View>
    );
  }

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{headerShown: false}}>
        {user ? (
          <>
            <Stack.Screen name="MainTabs" component={HomeTabs} />
            <Stack.Screen name="CreateTask" component={CreateTaskScreen} />
            <Stack.Screen name="TaskHistory" component={TaskHistoryScreen} />
            <Stack.Screen
              name="Paywall"
              component={PaywallScreen}
              options={{presentation: 'modal'}}
            />
          </>
        ) : (
          <Stack.Screen name="Login" component={LoginScreen} />
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFBF7',
  },
});
