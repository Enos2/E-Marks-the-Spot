/**
 * PROJECT: E Marks the Spot
 * FILE: mobile/app/(tabs)/hunts.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Hunts tab of the E Marks the Spot mobile app: the treasure hunt game section.
 *
 * DETAILED EXPLANATION:
 *   Placeholder for now, because hunts need the server's hunts, chat and help modules. Once they exist this tab will let users:
 *     - browse OPEN hunts that anyone can join, and see the ones they were invited to (EXCLUSIVE hunts),
 *     - create a hunt with checkpoints; a checkpoint counts as found when the player is within a set distance of its location
 *       (and, optionally, enters a code or takes a photo), with checks against GPS faking,
 *     - chat with the other players of a hunt,
 *     - use the "I am lost" / "I need help" button during a hunt; for medical help the app will show the emergency numbers
 *       (999 / 112) first, then alert the hunt organiser, trusted contacts and nearby helpers who agreed to be helpers.
 *   Safety rules planned for hunts: no hunts on private land or in protected areas, and a clear warning that the app does not
 *   replace the emergency services.
 *
 * CONNECTS TO: src/components/ui.tsx. Will connect to huntsApi and helpApi in src/lib/api.ts when they exist.
 *
 * AI NOTE: Hunt checkpoint locations must never be sent to the phone before the player is allowed to see them.
 */
import { View } from "react-native";
import { AppText, Card, Screen } from "../../src/components/ui";
import { spacing } from "../../src/lib/theme";

export default function HuntsScreen() {
  return (
    <Screen>
      <View style={{ gap: spacing.xs, marginTop: spacing.md }}>
        <AppText variant="title">Treasure hunts</AppText>
        <AppText variant="muted">Play with friends, or with the whole world.</AppText>
      </View>

      <Card>
        <AppText variant="heading">🗺️ Coming soon</AppText>
        <AppText variant="muted">Create open or invite-only hunts, find checkpoints by following clues, and chat with your team.</AppText>
      </Card>

      <Card>
        <AppText variant="heading">Built for safety</AppText>
        <AppText variant="muted">🆘 An "I am lost" button that alerts people who can help</AppText>
        <AppText variant="muted">📞 Emergency numbers shown first when it is serious</AppText>
        <AppText variant="muted">🔒 Invite-only hunts for your own group</AppText>
      </Card>
    </Screen>
  );
}

// File: mobile/app/(tabs)/hunts.tsx
// End of file