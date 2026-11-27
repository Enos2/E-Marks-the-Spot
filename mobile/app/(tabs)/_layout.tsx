/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(tabs)/_layout.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The bottom tab bar of the signed-in E Marks the Spot mobile app: Home, Explore, Hunts and Profile.
 *
 * DETAILED EXPLANATION:
 *   The (tabs) folder is a route group. Each file in it is one tab, shown at /home, /explore, /hunts and /profile.
 *   - Home     : mark the spot you are standing on (and later: your recent marks)
 *   - Explore  : discover marks and places from other explorers, recommendations (later)
 *   - Hunts    : treasure hunts, open or invite-only, with chat (later)
 *   - Profile  : your account, and later settings, trusted contacts and the "I am lost" setup
 *   The tab bar takes its colours from the theme so it follows dark mode. The default top header is hidden because each
 *   screen draws its own title. Tab icons are emoji, which avoids an extra icon library for now.
 *
 * CONNECTS TO: src/lib/theme.ts, app/_layout.tsx (only signed-in users reach this group).
 *
 * AI NOTE: Add a new tab by creating a new file in this folder AND a <Tabs.Screen> entry below. The "I am lost" button will
 *          be a persistent, always-reachable control added to the Home tab and the map screens, not a separate tab.
 */
import { Text } from "react-native";
import { Tabs } from "expo-router";
import { useTheme } from "../../src/lib/theme";

function tabIcon(emoji: string) {
  return function TabIcon({ focused }: { focused: boolean }) {
    return <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.55 }}>{emoji}</Text>;
  };
}

export default function TabsLayout() {
  const c = useTheme();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.brand,
        tabBarInactiveTintColor: c.muted,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
      }}
    >
      <Tabs.Screen name="home" options={{ title: "Home", tabBarIcon: tabIcon("📍") }} />
      <Tabs.Screen name="explore" options={{ title: "Explore", tabBarIcon: tabIcon("🧭") }} />
      <Tabs.Screen name="hunts" options={{ title: "Hunts", tabBarIcon: tabIcon("🗺️") }} />
      <Tabs.Screen name="profile" options={{ title: "Profile", tabBarIcon: tabIcon("👤") }} />
    </Tabs>
  );
}

// File: mobile/app/(tabs)/_layout.tsx
// End of file