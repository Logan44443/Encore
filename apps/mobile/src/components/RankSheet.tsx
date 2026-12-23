import {
  SET_SCORE_BELOW,
  TIER_LABELS,
  TIER_RANGES,
  TIERS,
  answerMixed,
  genreName,
  genresFor,
  isMixedDone,
  isValidIsoDate,
  mixedInsertionIndex,
  mixedNextIndex,
  startMixedComparison,
  type ComparisonAnswer,
  type MixedComparison,
  type Entry,
  type EntryResult,
  type Episode,
  type EpisodeRef,
  type Tier,
  type MediaType,
  type Title,
} from "@encore/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../api";
import { draftsToInput, type CompanionDraft } from "../companions";
import { doneVerb, formatEpisode, localToday } from "../format";
import { colors, scoreColor, tierColor } from "../theme";
import { episodeCount } from "../tv";
import { CompanionPicker } from "./CompanionPicker";
import { DateField } from "./DateField";
import { Poster } from "./Poster";
import { ScoreSlider } from "./ScoreSlider";
import { SeasonRank } from "./SeasonRank";
import { Button, Chip, ErrorText, Loading, Muted, ScoreBadge, sheetPaddingTop } from "./ui";

type Step = "genre" | "tier" | "compare" | "score" | "details" | "seasons" | "done";

export interface EntryDetails {
  review: string;
  watchedAt: string;
  favoriteEpisode: EpisodeRef | null;
  leastFavoriteEpisode: EpisodeRef | null;
  companions: CompanionDraft[];
}

const NOUN: Record<MediaType, string> = { movie: "movie", tv: "show", book: "book" };

function emptyDetails(companions: CompanionDraft[] = []): EntryDetails {
  return { review: "", watchedAt: localToday(), favoriteEpisode: null, leastFavoriteEpisode: null, companions };
}

/** Message for a bad "watched on" date, or null when it's blank or valid. */
export function watchedAtError(value: string): string | null {
  const v = value.trim();
  return v && !isValidIsoDate(v) ? "That date isn't valid. Pick one from the calendar, or clear it" : null;
}

export function RankSheet({
  title,
  existing: current,
  initialCompanions,
  onClose,
}: {
  title: Title;
  existing?: Entry | null;
  /** Prefills "Watched with", e.g. the friend who tagged you. */
  initialCompanions?: CompanionDraft[];
  onClose: () => void;
}) {
  // Fixed when the sheet opens: saving a new ranking refreshes the title, which would turn this into a re-rank halfway through.
  const [existing] = useState(current);
  // Only genres the API ranks in; a catalog genre outside the list would be rejected on save.
  const known = title.genres.filter((g) => genresFor(title.mediaType).some((k) => k.id === g.id));
  const genreOptions = known.length > 0 ? known : genresFor(title.mediaType);
  const [step, setStep] = useState<Step>(genreOptions.length === 1 && !existing ? "tier" : "genre");
  const [genreId, setGenreId] = useState(existing?.genreId ?? genreOptions[0].id);
  const [tier, setTier] = useState<Tier | null>(null);
  /** Genre first, then the other genres in between (see startMixedComparison). Null while loading or on the slider. */
  const [cmp, setCmp] = useState<MixedComparison | null>(null);
  /** Score set with the slider; only used while the list is too small to compare against. */
  const [score, setScore] = useState<number | null>(null);
  const [details, setDetails] = useState<EntryDetails>(() => emptyDetails(initialCompanions));
  const patchDetails = (patch: Partial<EntryDetails>) => setDetails((d) => ({ ...d, ...patch }));
  const [result, setResult] = useState<EntryResult | null>(null);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();

  const candidatesQuery = useQuery({
    queryKey: ["candidates", title.mediaType, tier, existing?.id],
    queryFn: () => api.entries.candidates({ mediaType: title.mediaType, tier: tier!, excludeEntryId: existing?.id }),
    enabled: (step === "compare" || step === "score") && tier !== null,
    staleTime: 0,
    gcTime: 0,
  });
  const candidates = candidatesQuery.data?.candidates ?? [];

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["title", title.mediaType, title.tmdbId] });
    queryClient.invalidateQueries({ queryKey: ["profile"] });
    queryClient.invalidateQueries({ queryKey: ["trending"] });
    queryClient.invalidateQueries({ queryKey: ["top-rated"] });
    queryClient.invalidateQueries({ queryKey: ["recommendations"] });
    queryClient.invalidateQueries({ queryKey: ["genres"] });
    queryClient.invalidateQueries({ queryKey: ["watchlist"] });
    queryClient.invalidateQueries({ queryKey: ["feed"] });
    queryClient.invalidateQueries({ queryKey: ["tv"] });
  };

  const save = useMutation({
    mutationFn: async (state: MixedComparison | null) => {
      const index = state ? mixedInsertionIndex(state) : 0;
      // With a slider score the API places the title itself.
      const aboveEntryId = score !== null || index === 0 ? null : candidates[index - 1].entryId;
      if (existing) return api.entries.rerank(existing.id, { genreId, tier: tier!, aboveEntryId, score });
      return api.entries.create({
        mediaType: title.mediaType,
        tmdbId: title.tmdbId,
        genreId,
        tier: tier!,
        aboveEntryId,
        score,
        review: details.review.trim() || null,
        watchedAt: details.watchedAt.trim() || null,
        favoriteEpisode: details.favoriteEpisode,
        leastFavoriteEpisode: details.leastFavoriteEpisode,
        companions: details.companions.length ? draftsToInput(details.companions) : undefined,
      });
    },
    onSuccess: (res) => {
      setResult(res);
      invalidate();
      if (!existing && title.mediaType === "tv" && title.seasons.length > 0) setStep("seasons");
      else setStep("done");
    },
  });

  useEffect(() => {
    if (step !== "compare" || !candidatesQuery.data || cmp) return;
    const list = candidatesQuery.data.candidates;
    if (list.length < SET_SCORE_BELOW) {
      // Too few titles to compare against yet: you set the score yourself.
      const { min, max } = TIER_RANGES[tier!];
      setCmp(null);
      setScore(list[0]?.score ?? Math.round(((min + max) / 2) * 10) / 10);
      setStep("score");
    } else {
      setCmp(
        startMixedComparison(
          list.map((c) => c.genreId),
          genreId,
        ),
      );
    }
  }, [step, candidatesQuery.data, cmp, tier, genreId]);

  const advance = (next: MixedComparison) => {
    setCmp(next);
    if (isMixedDone(next)) {
      if (existing) save.mutate(next);
      else setStep("details");
    }
  };
  const answer = (a: ComparisonAnswer) => cmp && advance(answerMixed(cmp, a));

  const opponentIdx = cmp ? mixedNextIndex(cmp) : null;
  const opponent = opponentIdx !== null ? candidates[opponentIdx] : null;
  const genre = genreName(title.mediaType, genreId);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.ink }}
        contentContainerStyle={{ padding: 20, paddingTop: sheetPaddingTop(insets.top), paddingBottom: insets.bottom + 24, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        // "Your thoughts" opens the keyboard over Save: let the sheet scroll above it, and drag down to close it.
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.top}>
          <Text style={styles.kicker}>{existing ? "Re-rank" : "Rank"} · {title.name}</Text>
          <Pressable onPress={onClose}>
            <Text style={styles.close}>Close</Text>
          </Pressable>
        </View>

        {step === "genre" && (
          <View style={{ gap: 12 }}>
            <Text style={styles.h2}>Which genre should it compete in?</Text>
            <Muted>
              It'll be compared against your other {genre.toLowerCase()} picks first, then against the {NOUN[title.mediaType]}s
              ranked around that spot.
            </Muted>
            <View style={styles.wrap}>
              {genreOptions.map((g) => (
                <Chip key={g.id} label={g.name} active={g.id === genreId} onPress={() => setGenreId(g.id)} />
              ))}
            </View>
            <Button label="Continue" onPress={() => setStep("tier")} />
          </View>
        )}

        {step === "tier" && (
          <View style={{ gap: 12 }}>
            <Text style={styles.h2}>How was it?</Text>
            <Muted>Your gut reaction — we'll fine-tune it next.</Muted>
            {TIERS.map((t) => (
              <Pressable
                key={t}
                onPress={() => {
                  setTier(t);
                  setCmp(null);
                  setScore(null);
                  setStep("compare");
                }}
                style={[styles.tier, { borderColor: tierColor[t] }]}
              >
                <Text style={{ color: tierColor[t], fontWeight: "700" }}>{TIER_LABELS[t]}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {step === "compare" && (
          <View style={{ gap: 12 }}>
            <Text style={styles.h2}>Which did you like more?</Text>
            <Muted>
              {cmp && candidates.length > 0
                ? `Question ${cmp.asked + 1} · ${cmp.phase === "all" ? "narrowing it down" : genre}`
                : "Loading your list…"}
            </Muted>
            <ErrorText error={candidatesQuery.error ?? save.error} />
            {candidatesQuery.isLoading && <Loading />}
            {candidatesQuery.error && !candidatesQuery.isFetching ? (
              <Button label="Try again" tone="ghost" onPress={() => void candidatesQuery.refetch()} />
            ) : null}
            {/* A re-rank saves as soon as the last question is answered. */}
            {cmp && isMixedDone(cmp) && save.isPending ? <Muted>Saving…</Muted> : null}
            {cmp && isMixedDone(cmp) && save.isError ? (
              <Button label="Try again" tone="ghost" onPress={() => save.mutate(cmp)} />
            ) : null}
            {opponent && (
              <>
                <View style={styles.compare}>
                  <CompareCard name={title.name} year={title.year} posterUrl={title.posterUrl} highlight onPress={() => answer("new")} />
                  <CompareCard name={opponent.title.name} year={opponent.title.year} posterUrl={opponent.title.posterUrl} onPress={() => answer("existing")} />
                </View>
                <Button label="Unsure" tone="ghost" onPress={() => answer("tie")} />
              </>
            )}
          </View>
        )}

        {step === "score" && tier && score !== null && (
          <View style={{ gap: 12 }}>
            <Text style={styles.h2}>What would you give it?</Text>
            <Muted>
              {candidates.length === 0
                ? `It's your first ${NOUN[title.mediaType]} under "${TIER_LABELS[tier]}", so you pick the score.`
                : `It's your second ${NOUN[title.mediaType]} under "${TIER_LABELS[tier]}", so you pick this one too. After that, new ones get ranked by comparing.`}
            </Muted>
            <View style={{ alignItems: "center", paddingVertical: 8 }}>
              <ScoreBadge score={score} size={80} />
            </View>
            <ScoreSlider
              value={score}
              min={TIER_RANGES[tier].min}
              max={TIER_RANGES[tier].max}
              color={scoreColor(score)}
              onChange={setScore}
            />
            {candidates[0] && (
              <Muted>
                For reference: {candidates[0].title.name} is{" "}
                <Text style={{ color: scoreColor(candidates[0].score), fontWeight: "700" }}>{candidates[0].score.toFixed(1)}</Text>
              </Muted>
            )}
            <ErrorText error={save.error} />
            <Button
              label={existing ? (save.isPending ? "Saving…" : "Save ranking") : "Continue"}
              disabled={save.isPending}
              onPress={() => (existing ? save.mutate(cmp) : setStep("details"))}
            />
          </View>
        )}

        {step === "details" && (
          <View style={{ gap: 12 }}>
            <Text style={styles.h2}>Anything to add?</Text>
            <Muted>Optional — you can edit this later.</Muted>
            <Text style={styles.label}>Your thoughts</Text>
            <TextInput
              style={[styles.input, { minHeight: 100 }]}
              multiline
              placeholder="What stood out?"
              placeholderTextColor={colors.muted}
              value={details.review}
              onChangeText={(review) => patchDetails({ review })}
            />
            <Text style={styles.label}>{doneVerb(title.mediaType)} on</Text>
            <DateField value={details.watchedAt} onChange={(watchedAt) => patchDetails({ watchedAt })} noFuture />
            <CompanionPicker
              label={`${doneVerb(title.mediaType)} with`}
              value={details.companions}
              onChange={(companions) => patchDetails({ companions })}
            />
            {title.mediaType === "tv" && title.seasons.length > 0 && (
              <>
                <EpisodeField
                  label="Favorite episode"
                  tmdbId={title.tmdbId}
                  seasons={title.seasons}
                  value={details.favoriteEpisode}
                  onChange={(favoriteEpisode) => patchDetails({ favoriteEpisode })}
                />
                <EpisodeField
                  label="Least favorite episode"
                  tmdbId={title.tmdbId}
                  seasons={title.seasons}
                  value={details.leastFavoriteEpisode}
                  onChange={(leastFavoriteEpisode) => patchDetails({ leastFavoriteEpisode })}
                />
              </>
            )}
            {watchedAtError(details.watchedAt) ? <ErrorText error={new Error(watchedAtError(details.watchedAt)!)} /> : null}
            <ErrorText error={save.error} />
            <Button
              label={save.isPending ? "Saving…" : "Save ranking"}
              disabled={save.isPending || Boolean(watchedAtError(details.watchedAt))}
              onPress={() => save.mutate(cmp)}
            />
          </View>
        )}

        {step === "seasons" && (
          <SeasonRank title={title} mode="batch" onFinished={() => setStep("done")} onSkip={() => setStep("done")} />
        )}

        {step === "done" && (
          <View style={{ alignItems: "center", gap: 12, paddingTop: 24 }}>
            {result ? (
              <>
                <ScoreBadge score={result.entry.score} size={80} />
                <Text style={styles.h2}>
                  #{result.rank} of {result.outOf} in {result.entry.genreName}
                </Text>
                <Muted>
                  {title.name} scored{" "}
                  <Text style={{ color: scoreColor(result.entry.score), fontWeight: "700" }}>{result.entry.score.toFixed(1)}</Text> / 10
                </Muted>
                <Button label="Done" onPress={onClose} />
              </>
            ) : (
              <>
                <ErrorText error={save.error} />
                {save.isPending ? <Muted>Saving…</Muted> : null}
                {save.isError && (
                  <Button
                    label="Start over"
                    tone="ghost"
                    onPress={() => {
                      setCmp(null);
                      setScore(null);
                      setStep("tier");
                      save.reset();
                    }}
                  />
                )}
              </>
            )}
          </View>
        )}
      </ScrollView>
    </Modal>
  );
}

export function CompareCard({
  name,
  year,
  posterUrl,
  onPress,
  highlight,
  note,
}: {
  name: string;
  year: number | null;
  posterUrl: string | null;
  onPress: () => void;
  highlight?: boolean;
  /** A line under the year, such as its stars on another site. */
  note?: string;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.compareCard, highlight && { borderColor: "rgba(245,158,11,0.45)" }]}>
      <Poster uri={posterUrl} name={name} width={120} />
      <Text style={styles.compareName} numberOfLines={2}>
        {name}
      </Text>
      {year ? <Text style={styles.meta}>{year}</Text> : null}
      {note ? <Text style={styles.meta}>{note}</Text> : null}
    </Pressable>
  );
}

export function EpisodeField({
  label,
  tmdbId,
  seasons,
  value,
  onChange,
}: {
  label: string;
  tmdbId: number;
  seasons: Title["seasons"];
  value: EpisodeRef | null;
  onChange: (v: EpisodeRef | null) => void;
}) {
  const [open, setOpen] = useState(false);
  // A show with one season (specials aside) opens straight onto its episodes.
  const numbered = seasons.filter((s) => s.seasonNumber > 0);
  const onlySeason = seasons.length === 1 ? seasons[0].seasonNumber : numbered.length === 1 ? numbered[0].seasonNumber : null;
  const canPickSeason = seasons.length > 1;
  const [season, setSeason] = useState<number | null>(value?.season ?? onlySeason);
  const episodes = useQuery({
    queryKey: ["episodes", tmdbId, season],
    queryFn: () => api.catalog.season(tmdbId, season!),
    enabled: open && season !== null,
  });

  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        onPress={() => {
          setSeason(value?.season ?? onlySeason);
          setOpen(true);
        }}
        style={styles.input}
      >
        <Text style={{ color: value ? colors.text : colors.muted }}>{value ? formatEpisode(value) : "Choose an episode"}</Text>
      </Pressable>
      {value && (
        <Pressable onPress={() => onChange(null)}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Clear</Text>
        </Pressable>
      )}
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <ScrollView style={{ flex: 1, backgroundColor: colors.ink }} contentContainerStyle={{ padding: 20, gap: 10 }}>
          <View style={styles.top}>
            <Text style={styles.h2}>{season === null || !canPickSeason ? label : season === 0 ? "Specials" : `Season ${season}`}</Text>
            <Pressable onPress={() => (season === null || !canPickSeason ? setOpen(false) : setSeason(null))}>
              <Text style={styles.close}>{season === null || !canPickSeason ? "Close" : "Back"}</Text>
            </Pressable>
          </View>
          {season === null ? (
            seasons.map((s) => (
              <Pressable key={s.seasonNumber} onPress={() => setSeason(s.seasonNumber)} style={styles.tier}>
                <Text style={{ color: colors.text, fontWeight: "700" }}>
                  {s.seasonNumber === 0 ? s.name : `Season ${s.seasonNumber}`}
                </Text>
                <Text style={styles.meta}>{episodeCount(s.episodeCount)}</Text>
              </Pressable>
            ))
          ) : episodes.isLoading ? (
            <Loading />
          ) : (
            (episodes.data?.episodes ?? []).map((ep: Episode) => (
              <Pressable
                key={`${ep.season}-${ep.episode}`}
                onPress={() => {
                  onChange({ season: ep.season, episode: ep.episode, name: ep.name });
                  setOpen(false);
                }}
                style={styles.tier}
              >
                <Text style={{ color: colors.text }}>
                  E{ep.episode} · {ep.name}
                </Text>
              </Pressable>
            ))
          )}
          <ErrorText error={episodes.error} />
        </ScrollView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  kicker: { color: colors.muted, fontSize: 12, fontWeight: "700", textTransform: "uppercase", flex: 1 },
  close: { color: colors.brand, fontWeight: "700" },
  h2: { color: colors.text, fontSize: 22, fontWeight: "800" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tier: { borderWidth: 1, borderColor: colors.line, borderRadius: 14, padding: 16, backgroundColor: colors.panel2, gap: 4 },
  compare: { flexDirection: "row", gap: 10 },
  compareCard: { flex: 1, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel2, borderRadius: 16, padding: 8, gap: 6 },
  compareName: { color: colors.text, fontWeight: "700", fontSize: 13 },
  meta: { color: colors.muted, fontSize: 12 },
  label: { color: colors.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase" },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.panel2,
    color: colors.text,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
});
