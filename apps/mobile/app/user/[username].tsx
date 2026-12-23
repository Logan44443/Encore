import { PROFILE_TOP_SIZE, type Entry, type MediaType, type Profile } from "@encore/shared";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { api } from "@/api";
import { EntryRow, LiveShowRow } from "@/components/EntryRow";
import { AuthGate, Avatar, Button, Card, Empty, ErrorText, H1, Loading, Muted, Screen, SettingsGroup, SettingsRow, showMenu } from "@/components/ui";
import { useAuth } from "@/auth";
import { errorMessage } from "@/format";
import { useFriendRequests, useFriends, useRefreshFriends } from "@/friends";
import { colors } from "@/theme";

export function ProfileBody({ username }: { username: string }) {
  const { data, error, isLoading } = useQuery({
    queryKey: ["profile", username],
    queryFn: () => api.users.profile(username),
  });
  if (isLoading) return <Loading />;
  if (error || !data) {
    return (
      <Screen>
        <ErrorText error={error ?? new Error("Profile not found")} />
      </Screen>
    );
  }
  const { user, stats, topMovies, topShows, topBooks, recentLiveShows, relationship, canView } = data;
  const statItems = [
    ["Movies", stats.movies],
    ["Series", stats.series],
    ["Books", stats.books],
    ["Live", stats.liveShows],
    ["Acts", stats.performers],
    ["Cities", stats.cities],
  ] as const;

  return (
    <Screen>
      {relationship !== "self" && <Stack.Screen options={{ headerRight: () => <ProfileMenu profile={data} /> }} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Avatar name={user.displayName} size={64} />
        <View style={{ flex: 1 }}>
          <H1>{user.displayName}</H1>
          <Muted>@{user.username}</Muted>
        </View>
      </View>
      {relationship === "self" ? <FriendsLink /> : <RelationshipActions profile={data} />}
      {relationship !== "self" && canView ? <CompareLink username={user.username} /> : null}
      {!canView ? (
        <Empty
          title="This profile is private"
          body={
            relationship === "friend"
              ? `${user.displayName} keeps their rankings and shows to themselves, even from friends.`
              : `${user.displayName}'s rankings and shows are private.`
          }
        />
      ) : (
        <>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {statItems.map(([label, value]) => (
              <Card key={label} style={{ flex: 1, alignItems: "center", padding: 8 }}>
                {/* Six across leaves little room: a big count (a Letterboxd import) shrinks instead of wrapping. */}
                <Text style={{ color: colors.text, fontWeight: "900" }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                  {value}
                </Text>
                <Text style={{ color: colors.muted, fontSize: 10 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                  {label}
                </Text>
              </Card>
            ))}
          </View>
          <TopList title="Top movies" mediaType="movie" entries={topMovies} editable={relationship === "self"} empty="No movies ranked yet" />
          <TopList title="Top series" mediaType="tv" entries={topShows} editable={relationship === "self"} empty="No series ranked yet" />
          <TopList title="Top books" mediaType="book" entries={topBooks} editable={relationship === "self"} empty="No books ranked yet" />
          <Text style={{ color: colors.text, fontWeight: "800" }}>Recent live shows</Text>
          {recentLiveShows.length ? recentLiveShows.map((s) => <LiveShowRow key={s.id} show={s} owner={relationship === "self" ? undefined : user.username} />) : <Empty title="No live shows yet" />}
        </>
      )}
      {relationship === "friend" && <Together username={user.username} />}
    </Screen>
  );
}

/** One "Top ..." list: the titles they picked, or their highest scores. On your own profile, Edit lets you choose. */
function TopList({
  title,
  mediaType,
  entries,
  editable,
  empty,
}: {
  title: string;
  mediaType: MediaType;
  entries: Entry[];
  editable: boolean;
  empty: string;
}) {
  const router = useRouter();
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: colors.text, fontWeight: "800" }}>{title}</Text>
        {editable && entries.length > 0 ? (
          <Pressable
            onPress={() => router.push({ pathname: "/profile-picks/[type]", params: { type: mediaType } })}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${title.toLowerCase()}`}
          >
            <Text style={{ color: colors.brand, fontWeight: "700" }}>Edit</Text>
          </Pressable>
        ) : null}
      </View>
      {entries.length ? (
        entries.slice(0, PROFILE_TOP_SIZE).map((e, i) => <EntryRow key={e.id} entry={e} rank={i + 1} />)
      ) : (
        <Empty title={empty} />
      )}
    </>
  );
}

/** Everything you and a friend watched together, from either of your logs. */
function Together({ username }: { username: string }) {
  const { user: me } = useAuth();
  const { data } = useQuery({ queryKey: ["together", username], queryFn: () => api.users.together(username) });
  if (!data || (!data.entries.length && !data.shows.length)) return null;
  return (
    <>
      <Text style={{ color: colors.text, fontWeight: "800" }}>Watched together</Text>
      {data.entries.map((e) => (
        <EntryRow key={e.id} entry={e} />
      ))}
      {data.shows.map((s) => (
        <LiveShowRow key={s.id} show={s} owner={s.userId === me?.id ? undefined : username} />
      ))}
    </>
  );
}

function CompareLink({ username }: { username: string }) {
  const router = useRouter();
  return (
    <SettingsGroup>
      <SettingsRow label="Compare tastes" onPress={() => router.push(`/compare/${username}`)} last />
    </SettingsGroup>
  );
}

/** Your own profile: a way into Friends, with the number of requests waiting. */
function FriendsLink() {
  const router = useRouter();
  const friends = useFriends();
  const requests = useFriendRequests();
  const waiting = requests.data?.incoming.length ?? 0;
  const count = friends.data?.friends.length;
  return (
    <SettingsGroup>
      <SettingsRow
        label={waiting ? `Friends · ${waiting} ${waiting === 1 ? "request" : "requests"}` : "Friends"}
        value={count === undefined ? undefined : String(count)}
        onPress={() => router.push("/friends")}
        last
      />
    </SettingsGroup>
  );
}

/** Add friend / Requested / Accept / Friends, depending on where you stand with them. */
function RelationshipActions({ profile }: { profile: Profile }) {
  const refresh = useRefreshFriends();
  const [pending, setPending] = useState(false);
  const { user, relationship, requestId, canRequest } = profile;

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setPending(true);
    try {
      await action();
      await refresh();
    } catch (err) {
      Alert.alert(failure, errorMessage(err) ?? "Try again.");
    } finally {
      setPending(false);
    }
  };

  if (relationship === "friend") {
    return (
      <Button
        label="Friends ✓"
        tone="ghost"
        disabled={pending}
        onPress={() =>
          showMenu(undefined, [
            {
              label: `Remove ${user.displayName} as a friend`,
              destructive: true,
              onPress: () => run(() => api.friends.remove(user.id), "Couldn't remove friend"),
            },
          ])
        }
      />
    );
  }
  if (relationship === "incoming" && requestId) {
    return (
      <View style={{ gap: 8 }}>
        <Muted>{user.displayName} wants to be friends.</Muted>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button label="Accept" disabled={pending} onPress={() => run(() => api.friends.accept(requestId), "Couldn't accept")} />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label="Decline"
              tone="ghost"
              disabled={pending}
              onPress={() => run(() => api.friends.dismissRequest(requestId), "Couldn't decline")}
            />
          </View>
        </View>
      </View>
    );
  }
  if (relationship === "requested" && requestId) {
    return (
      <Button
        label="Requested"
        tone="ghost"
        disabled={pending}
        onPress={() =>
          showMenu(undefined, [
            { label: "Cancel request", destructive: true, onPress: () => run(() => api.friends.dismissRequest(requestId), "Couldn't cancel") },
          ])
        }
      />
    );
  }
  if (!canRequest) return <Muted>{user.displayName} isn't taking friend requests.</Muted>;
  return (
    <Button
      label={pending ? "…" : "Add friend"}
      disabled={pending}
      onPress={() => run(() => api.friends.request({ username: user.username }), "Couldn't send request")}
    />
  );
}

/** The ••• menu on someone else's profile: report and block. */
function ProfileMenu({ profile }: { profile: Profile }) {
  const router = useRouter();
  const refresh = useRefreshFriends();
  const { user } = profile;

  const block = () =>
    Alert.alert(
      `Block ${user.displayName}?`,
      "They won't be able to find you, see your profile or send you requests, and you'll stop being friends. They aren't told.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Block",
          style: "destructive",
          onPress: async () => {
            try {
              await api.safety.block({ userId: user.id });
              await refresh();
              router.back();
            } catch (err) {
              Alert.alert("Couldn't block", errorMessage(err) ?? "Try again.");
            }
          },
        },
      ],
    );

  return (
    <Pressable
      hitSlop={12}
      accessibilityLabel="More"
      onPress={() =>
        showMenu(`@${user.username}`, [
          {
            label: "Report",
            onPress: () => router.push({ pathname: "/report", params: { userId: user.id, username: user.username } }),
          },
          { label: "Block", destructive: true, onPress: block },
        ])
      }
    >
      <Ionicons name="ellipsis-horizontal" color={colors.text} size={22} />
    </Pressable>
  );
}

export default function UserProfile() {
  const { username } = useLocalSearchParams<{ username: string }>();
  if (!username) return <Loading />;
  // Profiles are only for signed-in people (and invite links may open before sign-in).
  return <AuthGate>{<ProfileBody username={username} />}</AuthGate>;
}
