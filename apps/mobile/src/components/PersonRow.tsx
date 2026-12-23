import type { PublicUser } from "@encore/shared";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../theme";
import { Avatar } from "./ui";

/** A person in a list: tap to open their profile. `action` sits on the right (Accept, Add, …). */
export function PersonRow({
  user,
  action,
  detail,
  link = true,
}: {
  user: PublicUser;
  action?: React.ReactNode;
  detail?: string;
  /** False where their profile can't be opened (people you blocked). */
  link?: boolean;
}) {
  const router = useRouter();
  return (
    // The action sits beside the tappable part, not inside it, or VoiceOver reads the row as one button and can't reach it.
    <View style={styles.row}>
      <Pressable
        onPress={link ? () => router.push(`/user/${user.username}`) : undefined}
        disabled={!link}
        style={styles.person}
        accessibilityRole={link ? "button" : undefined}
      >
        <Avatar name={user.displayName} />
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={1}>
            {user.displayName}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            @{user.username}
            {detail ? ` · ${detail}` : ""}
          </Text>
        </View>
      </Pressable>
      {action}
    </View>
  );
}

/** A compact button for the right side of a PersonRow. */
export function RowButton({ label, onPress, tone = "primary", disabled }: { label: string; onPress: () => void; tone?: "primary" | "ghost"; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      style={[styles.btn, tone === "primary" ? { backgroundColor: colors.brand2 } : styles.ghost, disabled && { opacity: 0.5 }]}
    >
      <Text style={{ color: tone === "primary" ? "white" : colors.text, fontWeight: "700", fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.panel,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    paddingRight: 10,
  },
  person: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, padding: 10, paddingRight: 0 },
  name: { color: colors.text, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 12, marginTop: 2 },
  btn: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  ghost: { backgroundColor: colors.panel2, borderWidth: 1, borderColor: colors.line },
});
