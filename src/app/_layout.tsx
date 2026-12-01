// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState } from 'react';
import { Text, View, useColorScheme } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AppProvider, ThemeProvider } from '@goose/ui-native';
import { fontFamily, paper } from '@goose/tokens';
import { useAppFonts } from '@/ui';
import { installNativeRestCard } from '@/features/session/nativeRestCard';
import { startAuth } from '@/auth/instance';
import { FlockInbox } from '@/features/flock/FlockInbox';
import { DataProvider, bootstrapData, type AppData } from './_db';

// A link straight into a session or the kit still has Today underneath, so Back goes somewhere.
export const unstable_settings = { initialRouteName: '(tabs)' };

void SplashScreen.preventAutoHideAsync().catch(() => {});
installNativeRestCard();

/**
 * Root: fonts and the database come up behind the splash. Only when both are ready do screens mount,
 * so every screen can call useRepos() and get a repository, never null. A failed boot says so instead
 * of leaving the splash up forever.
 */
export default function Layout() {
  const [fontsLoaded, fontError] = useAppFonts();
  const [data, setData] = useState<AppData | null>(null);
  const [bootError, setBootError] = useState<Error | null>(null);
  // Behind the screens: black on a dark phone, paper on a light one (the session screen paints its own black).
  const ground = useColorScheme() === 'light' ? paper : '#000';

  // Sign-in: read the stored session, and take the browser's return link (also when it arrives after Android killed the app).
  useEffect(() => startAuth(), []);

  useEffect(() => {
    let live = true;
    bootstrapData()
      .then((d) => live && setData(d))
      .catch((e) => live && setBootError(e instanceof Error ? e : new Error(String(e))));
    return () => {
      live = false;
    };
  }, []);

  // Fonts failing is survivable (system fonts); the database failing is not.
  const ready = (fontsLoaded || fontError !== null) && (data !== null || bootError !== null);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;

  if (!data) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', padding: 24 }}>
        <StatusBar style="light" />
        <Text style={{ color: '#fff', fontSize: 20, fontFamily: fontsLoaded ? fontFamily.wordMedium : undefined }}>
          Repr could not open its data.
        </Text>
        <Text selectable style={{ color: 'rgba(255,255,255,0.62)', marginTop: 12, fontFamily: fontsLoaded ? fontFamily.wordRegular : undefined }}>
          {bootError?.message ?? 'Unknown error'}
        </Text>
      </View>
    );
  }

  return (
    <AppProvider app="repr">
      {/* Follows the phone, so a read of useTheme() above a Screen gets the palette the Screen paints; the session Screen
          forces black below it (nearest provider wins). */}
      <ThemeProvider mode="theme">
        <GestureHandlerRootView style={{ flex: 1, backgroundColor: ground }}>
          <DataProvider value={data}>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: ground } }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="session/[id]" />
              {/* Finishing replaces the session; swiping back would reopen a finished one. */}
              <Stack.Screen name="finish/[id]" options={{ gestureEnabled: false }} />
              <Stack.Screen name="exercise/[id]" />
              <Stack.Screen name="plan/[id]" />
              <Stack.Screen name="picker" options={{ presentation: 'modal' }} />
              <Stack.Screen name="signin" options={{ presentation: 'modal' }} />
              <Stack.Screen name="app-icon" />
              {/* Hidden: no link anywhere, reachable only as repr://dev/kit and repr://dev/clock, and only in development builds. */}
              <Stack.Protected guard={__DEV__}>
                <Stack.Screen name="dev/kit" />
                <Stack.Screen name="dev/clock" />
              </Stack.Protected>
            </Stack>
            <FlockInbox />
          </DataProvider>
        </GestureHandlerRootView>
      </ThemeProvider>
    </AppProvider>
  );
}
