import { MEDIA_TYPES, PROFILE_TOP_SIZE, type Entry, type MediaType } from "@encore/shared";
import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "@/api";
import { useAuth } from "@/auth";
import { Poster } from "@/components/Poster";
import { AuthGate, Button, Empty, ErrorText, Field, Loading, Muted, Screen, ScoreBadge } from "@/components/ui";
import { titleByline } from "@/format";
import { colors } from "@/theme";

const TITLES: Record<MediaType, string> = { movie: "Top movies", tv: "Top series", book: "Top books" };
const NOUNS: Record<MediaType, string> = { movie: "movies", tv: "series", book: "books" };

export default function ProfilePicksScreen() {
  const { type } = useLocalSearchParams<{ type: string }>();
  const mediaType = MEDIA_TYPES.find((t) => t === type) ?? "movie";
  return (
    <AuthGate>
      <Stack.Screen options={{ title: TITLES[mediaType] }} />
      <PicksEditor mediaType={mediaType} />
    </AuthGate>
  );
}

/**
 * Choose which titles show in one "Top ..." list on your profile, and their order.
 * Starts from what your profile shows now (your highest scores until you pick).
 */
function PicksEditor({ mediaType }: { mediaType: MediaType }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const username = user?.username ?? "";
  const profile = useQuery({ queryKey: ["profile", username], queryFn: () => api.users.profile(username), enabled: !!username });
  const entries = useQuery({ queryKey: ["entries", mediaType], queryFn: () => api.entries.list({ mediaType }) });
  const [picks, setPicks] = useState<Entry[] | null>(null);
  const [query, setQuery] = useState("");

  // Start from the list your profile shows today.
  useEffect(() => {
    if (picks || !profile.data) return;
    const current = mediaType === "movie" ? profile.data.topMovies : mediaType === "tv" ? profile.data.topShows : profile.data.topBooks;
    setPicks(current.slice(0, PROFILE_TOP_SIZE));
  }, [picks, profile.data, mediaType]);

  const save = useMutation({
    mutationFn: (entryIds: string[]) => api.entries.setProfilePicks({ mediaType, entryIds }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["profile", username] });
      router.back();
    },
  });

  if (profile.isLoading || entries.isLoading || !picks) {
    return (
      <Screen>
        <ErrorText error={profile.error ?? entries.error} />
        <Loading />
      </Screen>
    );
  }

  const all = entries.data?.entries ?? [];
  const pickedIds = new Set(picks.map((e) => e.id));
  const q = query.trim().toLowerCase();
  const rest = all.filter((e) => !pickedIds.has(e.id) && (!q || e.title.name.toLowerCase().includes(q)));
  const full = picks.length >= PROFILE_TOP_SIZE;

  const move = (index: number, by: -1 | 1) => {
    const next = [...picks];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setPicks(next);
  };
  const remove = (id: string) => setPicks(picks.filter((e) => e.id !== id));
  const add = (entry: Entry) => {
    if (!full) setPicks([...picks, entry]);
  };

  return (
    <Screen>
      <Muted>
        Pick up to {PROFILE_TOP_SIZE} {NOUNS[mediaType]} for your profile and put them in order. Friends see this list on your
        profile.
      </Muted>
      <ErrorText error={save.error} />

      <Text style={styles.label}>
        On your profile ({picks.length}/{PROFILE_TOP_SIZE})
      </Text>
      {picks.length === 0 ? (
        <Empty title={`No ${NOUNS[mediaType]} picked`} body="Add some below, or save to show your highest scores." />
      ) : (
        picks.map((entry, i) => (
          <View key={entry.id} style={styles.row}>
            <Text style={styles.rank}>{i + 1}</Text>
            <Poster uri={entry.title.posterUrl} name={entry.title.name} width={36} />
            <Text style={styles.name} numberOfLines={2}>
              {entry.title.name}
            </Text>
            <IconButton icon="chevron-up" label={`Move ${entry.title.name} up`} disabled={i === 0} onPress={() => move(i, -1)} />
            <IconButton
              icon="chevron-down"
              label={`Move ${entry.title.name} down`}
              disabled={i === picks.length - 1}
              onPress={() => move(i, 1)}
            />
            <IconButton icon="close" label={`Remove ${entry.title.name}`} onPress={() => remove(entry.id)} />
          </View>
        ))
      )}

      <Button label={save.isPending ? "Saving…" : "Save"} onPress={() => save.mutate(picks.map((e) => e.id))} disabled={save.isPending} />
      <Button
        label="Use my highest scores"
        tone="ghost"
        onPress={() => save.mutate([])}
        disabled={save.isPending}
      />

      <Text style={styles.label}>{full ? `Remove one to add another` : `Add from your ${NOUNS[mediaType]}`}</Text>
      {all.length === 0 ? (
        <Empty title={`No ${NOUNS[mediaType]} ranked yet`} />
      ) : (
        <>
          <Field label="Search" value={query} onChangeText={setQuery} autoCorrect={false} placeholder={`Search your ${NOUNS[mediaType]}`} />
          {rest.map((entry) => (
            <Pressable
              key={entry.id}
              onPress={() => add(entry)}
              disabled={full}
              style={[styles.row, full && styles.dim]}
              accessibilityRole="button"
              accessibilityLabel={`Add ${entry.title.name}`}
            >
              <Poster uri={entry.title.posterUrl} name={entry.title.name} width={36} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {entry.title.name}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {[entry.genreName, titleByline(entry.title)].filter(Boolean).join(" · ")}
                </Text>
              </View>
              <ScoreBadge score={entry.score} size={36} />
              <Ionicons name="add-circle" size={24} color={full ? colors.muted : colors.brand} />
            </Pressable>
          ))}
        </>
      )}
    </Screen>
  );
}

function IconButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      style={styles.icon}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={20} color={disabled ? colors.line : colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.muted, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.panel,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 8,
  },
  dim: { opacity: 0.5 },
  rank: { color: colors.muted, width: 18, textAlign: "center", fontWeight: "800", fontVariant: ["tabular-nums"] },
  name: { flex: 1, color: colors.text, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 12, marginTop: 2 },
  icon: { width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 15, backgroundColor: colors.panel2 },
});
