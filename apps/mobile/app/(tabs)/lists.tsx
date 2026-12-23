import type { MediaType } from "@encore/shared";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { api } from "@/api";
import { EntryRow } from "@/components/EntryRow";
import { ActiveFilters, FilterButton, FilterSheet } from "@/components/RankingsFilter";
import { EpisodeScoreRow, SeasonScoreRow, ShowScoreRow } from "@/components/TvRows";
import { AuthGate, Button, Chip, Empty, ErrorText, H1, Loading, Muted, Screen, SearchField, Segmented } from "@/components/ui";
import { parseMediaType } from "@/format";
import { activeFilterCount, filterRanked, genreOptions, NO_FILTERS, type GenreOption, type RankingFilters } from "@/rankingFilters";

type TvLevel = "shows" | "seasons" | "episodes";

const TV_LEVELS: { value: TvLevel; label: string }[] = [
  { value: "shows", label: "Shows" },
  { value: "seasons", label: "Seasons" },
  { value: "episodes", label: "Episodes" },
];

const SEARCH_PLACEHOLDER: Record<MediaType, string> = {
  movie: "Search your movies",
  tv: "Search your TV",
  book: "Search your books",
};

/** What a list's search box and filters are set to, owned by the Rankings screen. */
interface ListControls {
  query: string;
  setQuery: (query: string) => void;
  filters: RankingFilters;
  setFilters: (filters: RankingFilters) => void;
}

function NoMatches({ query, filters }: { query: string; filters: RankingFilters }) {
  const q = query.trim();
  const narrowed = filters.genres.length + filters.tiers.length > 0;
  return (
    <Empty
      title="No matches"
      body={
        q && narrowed
          ? `Nothing you've ranked matches "${q}" with these filters.`
          : q
            ? `Nothing you've ranked here matches "${q}".`
            : "Nothing you've ranked here fits these filters."
      }
    />
  );
}

/** Search box and Filter button on one row, the filters that are on, and the filter sheet. */
function FilterBar({
  controls,
  placeholder,
  genres,
  genreNote,
  resultCount,
}: {
  controls: ListControls;
  placeholder: string;
  genres: GenreOption[];
  genreNote?: string;
  resultCount: number;
}) {
  const [open, setOpen] = useState(false);
  const { query, setQuery, filters, setFilters } = controls;
  return (
    <>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <SearchField value={query} onChangeText={setQuery} placeholder={placeholder} returnKeyType="done" />
        </View>
        <FilterButton filters={filters} onPress={() => setOpen(true)} />
      </View>
      <ActiveFilters filters={filters} genres={genres} onClear={() => setFilters(NO_FILTERS)} />
      <FilterSheet
        visible={open}
        filters={filters}
        genres={genres}
        genreNote={genreNote}
        resultCount={resultCount}
        onChange={setFilters}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/** Movies and books: everything you've ranked, best score first. */
function GenreRankings({ mediaType, controls }: { mediaType: "movie" | "book"; controls: ListControls }) {
  const router = useRouter();
  const { query, filters } = controls;
  const { data, error, isLoading } = useQuery({
    queryKey: ["entries", mediaType],
    queryFn: () => api.entries.list({ mediaType }),
  });
  const all = data?.entries ?? [];
  const genres = useMemo(() => genreOptions(all, (e) => ({ id: e.genreId, name: e.genreName })), [all]);
  const entries = filterRanked(all, filters, query, {
    genre: (e) => e.genreId,
    score: (e) => e.score,
    fields: (e) => [e.title.name, e.title.author],
    sortKey: (e) => e.title.name,
  });
  return (
    <>
      <FilterBar controls={controls} placeholder={SEARCH_PLACEHOLDER[mediaType]} genres={genres} resultCount={entries.length} />
      <ErrorText error={error} />
      {isLoading ? (
        <Loading />
      ) : error && !data ? null : all.length === 0 ? (
        mediaType === "movie" ? (
          <>
            <Empty title="Nothing ranked yet" body="Rank a movie from its page, or bring over everything you've rated on Letterboxd." />
            <Button label="Import from Letterboxd" tone="ghost" onPress={() => router.push("/import-letterboxd")} />
          </>
        ) : (
          <>
            <Empty title="No books ranked yet" body="Rank a book from its page, or bring over everything you've rated on Goodreads." />
            <Button label="Import from Goodreads" tone="ghost" onPress={() => router.push("/import-goodreads")} />
          </>
        )
      ) : entries.length === 0 ? (
        <NoMatches query={query} filters={filters} />
      ) : (
        entries.map(({ item: e, rank }) => <EntryRow key={e.id} entry={e} rank={rank} />)
      )}
    </>
  );
}

function TvRankings({ controls }: { controls: ListControls }) {
  const [level, setLevel] = useState<TvLevel>("shows");
  const { query, filters } = controls;
  const { data, error, isLoading } = useQuery({ queryKey: ["tv", "all"], queryFn: () => api.tv() });
  // Seasons and episodes have no genre of their own, so they count under their show's.
  const showGenre = useMemo(
    () => new Map((data?.shows ?? []).map((s) => [s.title.tmdbId, { id: s.genreId, name: s.genreName }])),
    [data],
  );
  const genres = useMemo(() => {
    if (level === "shows") return genreOptions(data?.shows ?? [], (s) => ({ id: s.genreId, name: s.genreName }));
    const items: { tmdbId: number }[] = level === "seasons" ? (data?.seasons ?? []) : (data?.episodes ?? []);
    return genreOptions(items, (i) => showGenre.get(i.tmdbId));
  }, [data, level, showGenre]);

  const shows = filterRanked(data?.shows ?? [], filters, query, {
    genre: (s) => s.genreId,
    score: (s) => s.score,
    fields: (s) => [s.title.name],
    sortKey: (s) => s.title.name,
  });
  const seasons = filterRanked(data?.seasons ?? [], filters, query, {
    genre: (s) => showGenre.get(s.tmdbId)?.id,
    score: (s) => s.score,
    fields: (s) => [s.showName, s.name],
    sortKey: (s) => `${s.showName} ${s.seasonNumber}`,
  });
  const episodes = filterRanked(data?.episodes ?? [], filters, query, {
    genre: (e) => showGenre.get(e.tmdbId)?.id,
    score: (e) => e.score,
    fields: (e) => [e.showName, e.name],
    sortKey: (e) => `${e.showName} ${e.seasonNumber} ${e.episodeNumber}`,
  });
  const resultCount = level === "shows" ? shows.length : level === "seasons" ? seasons.length : episodes.length;
  const narrowed = query.trim().length > 0 || activeFilterCount(filters) > 0;

  return (
    <>
      <FilterBar
        controls={controls}
        placeholder={SEARCH_PLACEHOLDER.tv}
        genres={genres}
        genreNote={level === "shows" ? undefined : `Pick as many as you like. ${level === "seasons" ? "Seasons" : "Episodes"} count under their show's genre.`}
        resultCount={resultCount}
      />
      <Segmented options={TV_LEVELS} value={level} onChange={setLevel} />
      <Muted>
        {level === "shows"
          ? "Shows you've ranked, plus shows scored from your seasons."
          : level === "seasons"
            ? "Every season you've ranked, plus seasons scored from your episodes."
            : "Episodes are ranked against other episodes of the same show. Open a season from a show's page to rank them."}
      </Muted>
      <ErrorText error={error} />
      {isLoading ? (
        <Loading />
      ) : error && !data ? null : level === "shows" ? (
        shows.length === 0 ? (
          narrowed && (data?.shows ?? []).length > 0 ? <NoMatches query={query} filters={filters} /> : <Empty title="No shows ranked yet" />
        ) : (
          shows.map(({ item: s, rank }) => <ShowScoreRow key={s.title.tmdbId} show={s} rank={rank} />)
        )
      ) : level === "seasons" ? (
        seasons.length === 0 ? (
          narrowed && (data?.seasons ?? []).length > 0 ? (
            <NoMatches query={query} filters={filters} />
          ) : (
            <Empty title="No seasons ranked yet" body="Rank a season from a show's page, or rank some of its episodes." />
          )
        ) : (
          seasons.map(({ item: s, rank }) => <SeasonScoreRow key={`${s.tmdbId}:${s.seasonNumber}`} season={s} rank={rank} />)
        )
      ) : episodes.length === 0 ? (
        narrowed && (data?.episodes ?? []).length > 0 ? (
          <NoMatches query={query} filters={filters} />
        ) : (
          <Empty title="No episodes ranked yet" body="Open a show, pick a season, and tap an episode to rank it." />
        )
      ) : (
        episodes.map(({ item: e, rank }) => <EpisodeScoreRow key={e.id} episode={e} rank={rank} />)
      )}
    </>
  );
}

function Rankings() {
  const router = useRouter();
  // A title page's "See your … ranking" link opens on its own type (?type=tv or book).
  const params = useLocalSearchParams<{ type?: string }>();
  const [type, setType] = useState<MediaType>(() => parseMediaType(params.type));
  useEffect(() => {
    if (!params.type) return;
    setType(parseMediaType(params.type));
    // Clear it so the next link with the same type still switches the tab.
    router.setParams({ type: undefined });
  }, [params.type, router]);
  // Kept when switching between Movies, TV and Books, so one search can check each.
  const [query, setQuery] = useState("");
  // Genres differ between movies, TV and books, so each keeps its own filters.
  const [filtersByType, setFiltersByType] = useState<Record<MediaType, RankingFilters>>({
    movie: NO_FILTERS,
    tv: NO_FILTERS,
    book: NO_FILTERS,
  });
  const controls: ListControls = {
    query,
    setQuery,
    filters: filtersByType[type],
    setFilters: (filters) => setFiltersByType((all) => ({ ...all, [type]: filters })),
  };

  return (
    <Screen safeTop>
      <H1>Your rankings</H1>
      <Muted>
        {type !== "tv"
          ? "Scores come from head-to-head comparisons with the other titles you've ranked."
          : "Rank shows, seasons or single episodes. Episodes fill in their season's score, and seasons fill in the show's, unless you've ranked it yourself."}
      </Muted>
      <Button label="Rank something" onPress={() => router.push(`/discover?type=${type}`)} />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Chip label="Movies" active={type === "movie"} onPress={() => setType("movie")} />
        <Chip label="TV" active={type === "tv"} onPress={() => setType("tv")} />
        <Chip label="Books" active={type === "book"} onPress={() => setType("book")} />
      </View>
      {type === "tv" ? <TvRankings controls={controls} /> : <GenreRankings key={type} mediaType={type} controls={controls} />}
    </Screen>
  );
}

export default function ListsScreen() {
  return (
    <AuthGate safeTop>
      <Rankings />
    </AuthGate>
  );
}
