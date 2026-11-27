/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(tabs)/explore.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Explore tab of the E Marks the Spot mobile app: the place to discover marks, explorers and restaurants shared by
 *   other people.
 *
 * DETAILED EXPLANATION:
 *   Placeholder for now, because discovery needs the server's marks, social and recommendation modules. Once they exist this
 *   tab will show:
 *     - a feed of public marks and marks from people you follow (with likes, comments and reshares),
 *     - a map of public marks near you (marks with "hide exact location" show only an approximate area),
 *     - recommendations from the recommendation algorithm (nearby, popular, and based on what your friends visit),
 *     - search for explorers, with follow and block controls.
 *   Only content its owner chose to make public or friends-only will ever appear here.
 *
 * CONNECTS TO: src/components/ui.tsx. Will connect to marksApi and socialApi in src/lib/api.ts when they exist.
 *
 * AI NOTE: Never display private marks here. The server must enforce visibility; the app must not try to filter private data.
 */
import { View } from "react-native";
import { AppText, Card, Screen } from "../../src/components/ui";
import { spacing } from "../../src/lib/theme";

export default function ExploreScreen() {
  return (
    <Screen>
      <View style={{ gap: spacing.xs, marginTop: spacing.md }}>
        <AppText variant="title">Explore</AppText>
        <AppText variant="muted">Discover places other explorers love.</AppText>
      </View>

      <Card>
        <AppText variant="heading">🧭 Coming soon</AppText>
        <AppText variant="muted">A feed of marks from people you follow, a map of public spots near you, and recommendations picked for you.</AppText>
      </Card>

      <Card>
        <AppText variant="heading">What you will be able to do</AppText>
        <AppText variant="muted">❤️ Like, comment and reshare marks</AppText>
        <AppText variant="muted">👥 Follow explorers and restaurant hunters</AppText>
        <AppText variant="muted">🍽️ Find great food spots shared by others</AppText>
      </Card>
    </Screen>
  );
}

// File: mobile/app/(tabs)/explore.tsx
// End of file