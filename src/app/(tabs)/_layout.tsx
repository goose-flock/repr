// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { View } from 'react-native';
import { Tabs } from 'expo-router';
import { TabBar } from '@/ui';
import { ComposerBar } from '@/features/goosie/ComposerBar';

const TITLES: Record<string, string> = { index: 'Today', history: 'History', plans: 'Plans', you: 'You' };

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => (
        <View>
          {/* "Tell Goosie…" sits directly above the tabs on Today and Plans */}
          <ComposerBar routeName={props.state.routes[props.state.index]?.name ?? ''} />
          <TabBar titles={TITLES} {...props} />
        </View>
      )}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: 'Today' }} />
      <Tabs.Screen name="history" options={{ title: 'History' }} />
      <Tabs.Screen name="plans" options={{ title: 'Plans' }} />
      <Tabs.Screen name="you" options={{ title: 'You' }} />
    </Tabs>
  );
}
