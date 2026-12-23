import { isValidIsoDate, WATCHLIST_KIND_LABELS, WATCHLIST_KINDS, type WatchlistItem, type WatchlistKind } from "@encore/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { PerformerSearch } from "@/components/LiveForm";
import { DateField } from "@/components/DateField";
import { PerformerPhoto } from "@/components/PerformerPhoto";
import { Poster } from "@/components/Poster";
import { AuthGate, Button, Chip, Empty, ErrorText, Field, H1, Loading, Muted, Screen } from "@/components/ui";
import { daysUntil, formatDate, titleByline } from "@/format";
import { colors } from "@/theme";
import { useWatchlist, useWatchlistMutations } from "@/watchlist";

type Tab = "all" | WatchlistKind;

const KIND_NAME: Partial<Record<WatchlistKind, string>> = { movie: "Movie", tv: "TV", book: "Book" };

export default function WatchlistScreen() {
  return (
    <AuthGate safeTop>
      <Watchlist />
    </AuthGate>
  );
}

function Watchlist() {
  const [tab, setTab] = useState<Tab>("all");
  const { data, error, isLoading } = useWatchlist();
  const items = data?.items ?? [];
  const counts = Object.fromEntries(WATCHLIST_KINDS.map((k) => [k, items.filter((i) => i.kind === k).length])) as Record<WatchlistKind, number>;
  let visible = tab === "all" ? items : items.filter((i) => i.kind === tab);
  if (tab === "festival") visible = [...visible].sort((a, b) => (a.festival?.date ?? "9999").localeCompare(b.festival?.date ?? "9999"));

  return (
    <Screen safeTop>
      <H1>Watchlist</H1>
      <Muted>Movies, shows, books, artists, and festivals. They come off once you rank or log them.</Muted>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Chip label={`All ${items.length}`} active={tab === "all"} onPress={() => setTab("all")} />
        {WATCHLIST_KINDS.map((k) => (
          <Chip key={k} label={`${WATCHLIST_KIND_LABELS[k]} ${counts[k]}`} active={tab === k} onPress={() => setTab(k)} />
        ))}
      </View>
      <AddPanel tab={tab} />
      <ErrorText error={error} />
      {isLoading ? (
        <Loading />
      ) : error && !data ? null : visible.length === 0 ? (
        <Empty title="Nothing here yet" body="Save something you don't want to forget." />
      ) : (
        visible.map((item) => <WatchRow key={item.id} item={item} />)
      )}
    </Screen>
  );
}

function WatchRow({ item }: { item: WatchlistItem }) {
  const router = useRouter();
  const { remove } = useWatchlistMutations();
  const title = item.title?.name ?? item.performer?.name ?? item.festival?.name ?? "";
  const festival = item.festival;
  const days = festival?.date ? daysUntil(festival.date) : null;
  const open = () => {
    if (item.title) router.push(`/title/${item.kind}/${item.title.tmdbId}`);
    else if (item.performer) {
      router.push({
        pathname: "/show/new",
        params: {
          performer: item.performer.name,
          ...(item.performer.mbid ? { mbid: item.performer.mbid } : {}),
          ...(item.performer.imageUrl ? { image: item.performer.imageUrl } : {}),
        },
      });
    } else if (festival) {
      router.push({
        pathname: "/show/new",
        params: { kind: "festival", name: festival.name, ...(festival.date ? { date: festival.date } : {}) },
      });
    }
  };
  return (
    <View style={{ flexDirection: "row", gap: 10, alignItems: "center", backgroundColor: colors.panel, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 10 }}>
      {item.title ? <Poster uri={item.title.posterUrl} name={title} width={48} /> : null}
      {item.performer ? <PerformerPhoto uri={item.performer.imageUrl} name={item.performer.name} size={48} /> : null}
      <Pressable onPress={open} style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontWeight: "700" }}>{title}</Text>
        <Muted>
          {item.title
            ? [KIND_NAME[item.kind], titleByline(item.title)].filter(Boolean).join(" · ")
            : item.performer
              ? "Artist"
              : `Festival${festival?.date ? ` · ${formatDate(festival.date)}` : ""}${days !== null && days >= 0 ? (days === 0 ? " · today" : days === 1 ? " · tomorrow" : ` · in ${days} days`) : ""}`}
        </Muted>
        {item.note ? <Muted>{item.note}</Muted> : null}
      </Pressable>
      <Pressable onPress={() => remove.mutate(item.id)}>
        <Text style={{ color: colors.disliked, fontWeight: "700" }}>Remove</Text>
      </Pressable>
    </View>
  );
}

function AddPanel({ tab }: { tab: Tab }) {
  const { add } = useWatchlistMutations();
  const router = useRouter();
  if (tab === "performer") {
    return (
      <View style={{ gap: 8 }}>
        <Text style={{ color: colors.text, fontWeight: "800" }}>Add an artist you want to see live</Text>
        <PerformerSearch onSelect={(performer) => add.mutate({ kind: "performer", performer })} />
        <ErrorText error={add.error} />
      </View>
    );
  }
  if (tab === "festival") {
    return <AddFestival />;
  }
  if (tab === "all") return null;
  const find = { movie: "Find movies", tv: "Find shows", book: "Find books" } as const;
  return <Button label={find[tab]} tone="ghost" onPress={() => router.push(`/discover?type=${tab}`)} />;
}

function AddFestival() {
  const { add } = useWatchlistMutations();
  const [f, setF] = useState({ name: "", date: "", city: "", country: "", note: "" });
  const patch = (p: Partial<typeof f>) => setF((prev) => ({ ...prev, ...p }));
  const badDate = Boolean(f.date.trim()) && !isValidIsoDate(f.date.trim());
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.text, fontWeight: "800" }}>Add a festival</Text>
      <Field label="Name" value={f.name} onChangeText={(name) => patch({ name })} placeholder="Glastonbury 2027" autoCorrect={false} />
      <DateField label="Date" value={f.date} onChange={(date) => patch({ date })} />
      <Field label="City" value={f.city} onChangeText={(city) => patch({ city })} autoCorrect={false} />
      <Field label="Country" value={f.country} onChangeText={(country) => patch({ country })} autoCorrect={false} />
      <Field label="Note" value={f.note} onChangeText={(note) => patch({ note })} />
      {badDate ? <ErrorText error={new Error("That date isn't valid. Pick one from the calendar, or clear it")} /> : null}
      <ErrorText error={add.error} />
      <Button
        label="Add festival"
        disabled={!f.name.trim() || badDate || add.isPending}
        onPress={() =>
          add.mutate(
            { kind: "festival", name: f.name, date: f.date.trim() || null, city: f.city || null, country: f.country || null, note: f.note || null },
            { onSuccess: () => setF({ name: "", date: "", city: "", country: "", note: "" }) },
          )
        }
      />
    </View>
  );
}
