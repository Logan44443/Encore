import { z } from "zod";
import { MEDIA_TYPES, PERFORMER_ROLES, PROFILE_VISIBILITIES, REPORT_KINDS, REPORT_REASONS, SHOW_KINDS, SONG_REACTIONS, TIERS } from "./constants";

/** True for a real calendar date in YYYY-MM-DD form (rejects 2024-02-31, 2024-13-01, …). */
export function isValidIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && y <= 2200 && date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

export const isoDateSchema = z.string().refine(isValidIsoDate, "Use a real date in YYYY-MM-DD form");
const isoDate = isoDateSchema;
/** Only https image URLs are kept; anything else is dropped so profiles never load arbitrary schemes. */
const httpsImageUrl = z
  .string()
  .max(1000)
  .nullish()
  .transform((v) => (v && /^https:\/\/[^\s]+$/i.test(v) && URL.canParse(v) ? v : null));
const optionalText = (max: number) => z.string().trim().max(max).nullish();

/** Keeps the capitalisation typed; uniqueness and lookups ignore case (enforced in the database). */
export const usernameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_]{3,24}$/, "3–24 characters: letters, numbers, underscores");
export const displayNameSchema = z.string().trim().min(1, "Enter a name").max(60);
/** Same rule everywhere a password is set: sign-up, change, reset. */
export const newPasswordSchema = z.string().min(8, "Use at least 8 characters").max(200);

export const registerSchema = z.object({
  email: z.email().max(254),
  username: usernameSchema,
  displayName: displayNameSchema.optional(),
  password: newPasswordSchema,
  /** Device region at sign-up; ignored if not a valid code. */
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional().catch(undefined),
});

export const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Use a two-letter country code");

/**
 * manual: true when the user picked it; false when it comes from the device region.
 * Device syncs don't override a manual pick unless reset is set ("use my phone's region").
 */
export const updateCountrySchema = z.object({
  country: countryCodeSchema,
  manual: z.boolean(),
  reset: z.boolean().optional(),
});

/** "My services": the full list of TMDB provider ids, replacing what was saved. */
export const updateServicesSchema = z.object({
  providerIds: z.array(z.number().int().positive()).max(60).transform((ids) => [...new Set(ids)]),
});

export const loginSchema = z.object({
  login: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(200),
});

export const mediaTypeSchema = z.enum(MEDIA_TYPES);
export const tierSchema = z.enum(TIERS);

export const episodeRefSchema = z.object({
  season: z.number().int().min(0),
  episode: z.number().int().min(1),
  name: z.string().max(300),
});

/** Someone you watched with: a friend on Encore, or just a name (kept private to you). */
export const companionInputSchema = z.union([
  z.object({ userId: z.uuid() }),
  z.object({ name: z.string().trim().min(1, "Enter a name").max(60) }),
]);
/** Replaces the whole "watched with" list when sent. */
const companionsField = z.array(companionInputSchema).max(30, "That's a lot of people. 30 at most").optional();

export const createEntrySchema = z.object({
  mediaType: mediaTypeSchema,
  tmdbId: z.number().int().positive(),
  genreId: z.number().int(),
  tier: tierSchema,
  /** Entry that should sit directly above the new one; null = top of the list. */
  aboveEntryId: z.uuid().nullable(),
  /**
   * Score you set yourself with the slider, only allowed while the list has fewer
   * than SET_SCORE_BELOW other titles. The API places the title by it and ignores aboveEntryId.
   */
  score: z.number().min(0).max(10).nullish(),
  review: optionalText(5000),
  favoriteEpisode: episodeRefSchema.nullish(),
  leastFavoriteEpisode: episodeRefSchema.nullish(),
  watchedAt: isoDate.nullish(),
  companions: companionsField,
});

export const updateEntrySchema = createEntrySchema
  .pick({ review: true, favoriteEpisode: true, leastFavoriteEpisode: true, watchedAt: true, companions: true })
  .partial();

export const rerankEntrySchema = z.object({
  genreId: z.number().int(),
  tier: tierSchema,
  aboveEntryId: z.uuid().nullable(),
  /** Same as on create. Re-ranking by comparison instead clears a score you set. */
  score: z.number().min(0).max(10).nullish(),
});

/** How many titles each "Top ..." list on a profile shows. */
export const PROFILE_TOP_SIZE = 5;

/**
 * The titles you chose for one of your profile's top lists, best first.
 * An empty list goes back to showing your highest scores.
 */
export const setProfilePicksSchema = z.object({
  mediaType: mediaTypeSchema,
  entryIds: z
    .array(z.uuid())
    .max(PROFILE_TOP_SIZE)
    .refine((ids) => new Set(ids).size === ids.length, "Each title can only be picked once"),
});

/** Rank one season of a show against the other seasons of that same show. */
export const createSeasonEntrySchema = z.object({
  tmdbId: z.number().int().positive(),
  seasonNumber: z.number().int().min(0).max(200),
  tier: tierSchema,
  /** Season entry that should sit directly above the new one; null = top of that tier. */
  aboveEntryId: z.uuid().nullable(),
});

export const rerankSeasonEntrySchema = z.object({
  tier: tierSchema,
  aboveEntryId: z.uuid().nullable(),
});

/** Rank one episode against the other episodes of the same show (any season). */
export const createEpisodeEntrySchema = z.object({
  tmdbId: z.number().int().positive(),
  seasonNumber: z.number().int().min(0).max(200),
  episodeNumber: z.number().int().min(1).max(5000),
  tier: tierSchema,
  /** Episode entry that should sit directly above the new one; null = top of that tier. */
  aboveEntryId: z.uuid().nullable(),
});

export const rerankEpisodeEntrySchema = rerankSeasonEntrySchema;

export const dismissTitleSchema = z.object({
  mediaType: mediaTypeSchema,
  tmdbId: z.number().int().positive(),
  genreIds: z.array(z.number().int()).max(20).default([]),
});

export const liveSongSchema = z.object({
  title: z.string().trim().min(1).max(300),
  encore: z.boolean().default(false),
  reaction: z.enum(SONG_REACTIONS).nullable().default(null),
  note: optionalText(500),
});

/** A performer from MusicBrainz (mbid set) or typed in manually (mbid null). */
export const performerRefSchema = z.object({
  mbid: z.uuid().nullish(),
  name: z.string().trim().min(1).max(300),
  disambiguation: z.string().max(300).nullish(),
  country: z.string().max(10).nullish(),
  type: z.string().max(50).nullish(),
  imageUrl: httpsImageUrl,
});

export const venueInputSchema = z.object({
  name: z.string().trim().min(1).max(300),
  city: optionalText(200),
  region: optionalText(200),
  country: optionalText(100),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  setlistFmId: optionalText(50),
});

export const lineupSlotSchema = z.object({
  performer: performerRefSchema,
  role: z.enum(PERFORMER_ROLES).default("support"),
  songs: z.array(liveSongSchema).max(150).default([]),
});

export const createLiveShowSchema = z.object({
  kind: z.enum(SHOW_KINDS).default("concert"),
  /** Festival or production name, e.g. "Glastonbury 2025" or "Hamilton". */
  name: optionalText(200),
  date: isoDate,
  venue: venueInputSchema.nullish(),
  tourName: optionalText(300),
  setlistFmId: optionalText(50),
  rating: z.number().min(0).max(10).multipleOf(0.5).nullish(),
  liked: optionalText(5000),
  disliked: optionalText(5000),
  notes: optionalText(5000),
  lineup: z.array(lineupSlotSchema).min(1, "Add at least one performer").max(60),
  companions: companionsField,
});

export const updateLiveShowSchema = createLiveShowSchema.partial();

const watchNote = optionalText(500);

export const addWatchlistSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("movie"), tmdbId: z.number().int().positive(), note: watchNote }),
  z.object({ kind: z.literal("tv"), tmdbId: z.number().int().positive(), note: watchNote }),
  z.object({ kind: z.literal("book"), tmdbId: z.number().int().positive(), note: watchNote }),
  z.object({ kind: z.literal("performer"), performer: performerRefSchema, note: watchNote }),
  z.object({
    kind: z.literal("festival"),
    name: z.string().trim().min(1).max(200),
    date: isoDate.nullish(),
    city: optionalText(200),
    country: optionalText(100),
    note: watchNote,
  }),
]);

export const updateWatchlistSchema = z.object({
  note: watchNote,
  name: z.string().trim().min(1).max(200).optional(),
  date: isoDate.nullish(),
  city: optionalText(200),
  country: optionalText(100),
});

/** Deleting an account asks for the password again so a borrowed, unlocked phone can't do it. */
export const deleteAccountSchema = z.object({
  password: z.string().min(1).max(200),
});

/** Settings > Edit profile. Send only what changed. */
export const updateProfileSchema = z
  .object({ displayName: displayNameSchema.optional(), username: usernameSchema.optional() })
  .refine((v) => v.displayName !== undefined || v.username !== undefined, "Nothing to change");

/** Settings > Privacy. Send only what changed. */
export const updatePrivacySchema = z
  .object({
    profileVisibility: z.enum(PROFILE_VISIBILITIES).optional(),
    shareReviews: z.boolean().optional(),
    searchable: z.boolean().optional(),
    allowFriendRequests: z.boolean().optional(),
    allowTags: z.boolean().optional(),
    shareWatchlist: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change");

export const sendFriendRequestSchema = z.object({ username: z.string().trim().min(1).max(24) });

export const blockUserSchema = z.object({ userId: z.uuid() });

export const reportSchema = z
  .object({
    userId: z.uuid(),
    kind: z.enum(REPORT_KINDS).default("user"),
    /** The entry (review) or live show (show_note) being reported. */
    targetId: z.uuid().nullish(),
    reason: z.enum(REPORT_REASONS),
    details: z.string().trim().max(1000).nullish(),
    /** Block them in the same step. */
    block: z.boolean().default(false),
  })
  .refine((v) => v.kind === "user" || v.targetId, { message: "Say which review or note you're reporting", path: ["targetId"] });

/** The current password is required so a borrowed, unlocked phone can't take over the account. */
export const changeEmailSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(200),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: newPasswordSchema,
});

/** Picks the right title for an imported film or book Encore couldn't match, or skips it (no tmdbId). */
export const importFixSchema = z.object({
  key: z.string().min(1).max(300),
  tmdbId: z.number().int().positive().optional(),
});

/**
 * Places an imported title once it's been compared: directly under `aboveEntryId`
 * (null = top of its list). Left out, it stays where its stars put it.
 */
export const importCompareSchema = z.object({
  entryId: z.uuid(),
  aboveEntryId: z.uuid().nullable().optional(),
});

export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type EpisodeRef = z.infer<typeof episodeRefSchema>;
export type CompanionInput = z.input<typeof companionInputSchema>;
export type CreateEntryInput = z.input<typeof createEntrySchema>;
export type UpdateEntryInput = z.input<typeof updateEntrySchema>;
export type RerankEntryInput = z.input<typeof rerankEntrySchema>;
export type SetProfilePicksInput = z.input<typeof setProfilePicksSchema>;
export type CreateSeasonEntryInput = z.input<typeof createSeasonEntrySchema>;
export type RerankSeasonEntryInput = z.input<typeof rerankSeasonEntrySchema>;
export type CreateEpisodeEntryInput = z.input<typeof createEpisodeEntrySchema>;
export type RerankEpisodeEntryInput = z.input<typeof rerankEpisodeEntrySchema>;
export type DismissTitleInput = z.input<typeof dismissTitleSchema>;
export type UpdateCountryInput = z.input<typeof updateCountrySchema>;
export type UpdateServicesInput = z.input<typeof updateServicesSchema>;
export type DeleteAccountInput = z.input<typeof deleteAccountSchema>;
export type UpdateProfileInput = z.input<typeof updateProfileSchema>;
export type ChangeEmailInput = z.input<typeof changeEmailSchema>;
export type UpdatePrivacyInput = z.input<typeof updatePrivacySchema>;
export type SendFriendRequestInput = z.input<typeof sendFriendRequestSchema>;
export type BlockUserInput = z.input<typeof blockUserSchema>;
export type ReportInput = z.input<typeof reportSchema>;
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;
export type LiveSongInput = z.input<typeof liveSongSchema>;
export type PerformerRef = z.input<typeof performerRefSchema>;
export type VenueInput = z.input<typeof venueInputSchema>;
export type LineupSlotInput = z.input<typeof lineupSlotSchema>;
export type CreateLiveShowInput = z.input<typeof createLiveShowSchema>;
export type UpdateLiveShowInput = z.input<typeof updateLiveShowSchema>;
export type AddWatchlistInput = z.input<typeof addWatchlistSchema>;
export type UpdateWatchlistInput = z.input<typeof updateWatchlistSchema>;
export type ImportFixInput = z.input<typeof importFixSchema>;
export type ImportCompareInput = z.input<typeof importCompareSchema>;
