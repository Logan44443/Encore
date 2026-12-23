import { Ionicons } from "@expo/vector-icons";
import type { Tier } from "@encore/shared";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { activeFilterCount, NO_FILTERS, toggle, type GenreOption, type RankingFilters, type RankingSort } from "../rankingFilters";
import { colors } from "../theme";
import { Button, Chip, Muted, Segmented } from "./ui";

const SORT_OPTIONS: { value: RankingSort; label: string }[] = [
  { value: "score", label: "Score" },
  { value: "title", label: "Title A–Z" },
];

const TIER_OPTIONS: { value: Tier; label: string }[] = [
  { value: "liked", label: "Liked" },
  { value: "fine", label: "Fine" },
  { value: "disliked", label: "Didn't like" },
];

/** The Filter button beside the Rankings search box; shows how many filters are on. */
export function FilterButton({ filters, onPress }: { filters: RankingFilters; onPress: () => void }) {
  const count = activeFilterCount(filters);
  return (
    <Pressable
      onPress={onPress}
      style={[styles.button, count > 0 && styles.buttonActive]}
      accessibilityRole="button"
      accessibilityLabel={count ? `Filter, ${count} on` : "Filter"}
    >
      <Ionicons name="options-outline" size={18} color={count ? colors.brand : colors.zinc} />
      <Text style={[styles.buttonLabel, count > 0 && { color: colors.brand }]}>Filter</Text>
      {count > 0 ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** One line under the search row naming the filters that are on, with a Clear link. */
export function ActiveFilters({ filters, genres, onClear }: { filters: RankingFilters; genres: GenreOption[]; onClear: () => void }) {
  if (activeFilterCount(filters) === 0) return null;
  const genreNames = filters.genres.map((id) => genres.find((g) => g.id === id)?.name).filter(Boolean);
  const tierNames = TIER_OPTIONS.filter((t) => filters.tiers.includes(t.value)).map((t) => t.label);
  const summary = [filters.sort === "title" ? "A–Z" : "", genreNames.join(", "), tierNames.join(", ")].filter(Boolean).join(" · ");
  return (
    <View style={styles.summary}>
      <Text style={styles.summaryText} numberOfLines={1}>
        {summary}
      </Text>
      <Pressable onPress={onClear} hitSlop={10} accessibilityRole="button">
        <Text style={styles.clear}>Clear</Text>
      </Pressable>
    </View>
  );
}

/** Sort, and pick any mix of genres and reactions; the list behind updates as you tap. */
export function FilterSheet({
  visible,
  filters,
  genres,
  genreNote,
  resultCount,
  onChange,
  onClose,
}: {
  visible: boolean;
  filters: RankingFilters;
  genres: GenreOption[];
  /** Extra line under the Genres heading (e.g. that a season counts under its show's genre). */
  genreNote?: string;
  /** How many titles the current filters (and search) leave, for the bottom button. */
  resultCount: number;
  onChange: (filters: RankingFilters) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const any = activeFilterCount(filters) > 0;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.header}>
          <Pressable onPress={() => onChange(NO_FILTERS)} disabled={!any} hitSlop={12}>
            <Text style={[styles.reset, !any && { color: colors.line }]}>Clear all</Text>
          </Pressable>
          <Text style={styles.title}>Filter</Text>
          <Pressable onPress={onClose} hitSlop={12}>
            <Text style={styles.done}>Done</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ gap: 20, paddingBottom: 8 }} alwaysBounceVertical={false}>
          <View style={styles.section}>
            <Text style={styles.label}>Sort by</Text>
            <Segmented options={SORT_OPTIONS} value={filters.sort} onChange={(sort) => onChange({ ...filters, sort })} />
            {filters.sort === "title" ? <Muted>Rank numbers still show where each title ranks by score.</Muted> : null}
          </View>
          <View style={styles.section}>
            <Text style={styles.label}>How you felt</Text>
            <View style={styles.chips}>
              {TIER_OPTIONS.map((t) => (
                <Chip
                  key={t.value}
                  label={t.label}
                  active={filters.tiers.includes(t.value)}
                  onPress={() => onChange({ ...filters, tiers: toggle(filters.tiers, t.value) })}
                />
              ))}
            </View>
          </View>
          <View style={styles.section}>
            <Text style={styles.label}>Genres</Text>
            <Muted>{genreNote ?? "Pick as many as you like. They're shown together, best score first."}</Muted>
            {genres.length === 0 ? (
              <Muted>Nothing ranked yet.</Muted>
            ) : (
              <View style={styles.chips}>
                {genres.map((g) => (
                  <Chip
                    key={g.id}
                    label={g.name}
                    count={g.count}
                    active={filters.genres.includes(g.id)}
                    onPress={() => onChange({ ...filters, genres: toggle(filters.genres, g.id) })}
                  />
                ))}
              </View>
            )}
          </View>
        </ScrollView>
        <Button label={resultCount === 1 ? "Show 1 title" : `Show ${resultCount} titles`} onPress={onClose} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.panel2,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  buttonActive: { borderColor: colors.brand, backgroundColor: "rgba(245,158,11,0.12)" },
  buttonLabel: { color: colors.zinc, fontWeight: "700", fontSize: 15 },
  badge: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: colors.brand, alignItems: "center", justifyContent: "center" },
  badgeText: { color: colors.ink, fontSize: 11, fontWeight: "800" },
  summary: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: -6 },
  summaryText: { flex: 1, color: colors.muted, fontSize: 13 },
  clear: { color: colors.brand, fontWeight: "700", fontSize: 13 },
  sheet: { flex: 1, backgroundColor: colors.ink, padding: 16, gap: 16 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: colors.text, fontSize: 20, fontWeight: "900" },
  reset: { color: colors.brand, fontWeight: "600", fontSize: 16 },
  done: { color: colors.brand, fontWeight: "800", fontSize: 16 },
  section: { gap: 10 },
  label: { color: colors.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
