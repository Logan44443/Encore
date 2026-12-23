import type { MediaType, WatchProvider } from "@encore/shared";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api";
import { useAuth, useCountry } from "../auth";
import { flag, useCountryName } from "../region";
import { colors } from "../theme";
import { providerWatchUrl } from "../watch-links";
import { Loading, Muted } from "./ui";

export function WhereToWatch({ mediaType, tmdbId, titleName }: { mediaType: MediaType; tmdbId: number; titleName: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const country = useCountry();
  const countryName = useCountryName();
  const { data, isLoading, error } = useQuery({
    queryKey: ["providers", mediaType, tmdbId, country],
    queryFn: () => api.catalog.providers(mediaType, tmdbId, country),
    staleTime: 60 * 60_000,
  });
  const p = data?.providers;
  // Your services first, so "you can watch this now" is the first thing you see.
  const mine = new Set(user?.services ?? []);
  const yoursFirst = (list: WatchProvider[]) => [...list].sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)));
  const groups: [string, WatchProvider[]][] = p
    ? ([
        ["Stream", yoursFirst(p.stream)],
        ["Free", yoursFirst(p.free)],
        ["Rent", p.rent],
        ["Buy", p.buy],
      ] as [string, WatchProvider[]][]).filter(([, list]) => list.length > 0)
    : [];

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>Where to watch</Text>
        <Pressable onPress={() => router.push(user ? "/country" : "/login")} hitSlop={8} style={styles.countryLink}>
          {/* A long country name is cut short so Change always fits. */}
          <Text style={[styles.country, { flexShrink: 1 }]} numberOfLines={1}>
            {flag(country)} {countryName(country)}
          </Text>
          <Text style={[styles.country, { color: colors.brand }]}>Change</Text>
        </Pressable>
      </View>

      {isLoading ? (
        <Loading />
      ) : error && !data ? (
        <Muted>Couldn't load where to watch right now.</Muted>
      ) : groups.length ? (
        groups.map(([label, list]) => (
          <View key={label} style={{ gap: 6 }}>
            <Text style={styles.label}>{label}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
              {list.map((provider) => (
                <Pressable
                  key={provider.id}
                  onPress={() => Linking.openURL(providerWatchUrl(provider.name, titleName)).catch(() => {})}
                  style={styles.provider}
                  accessibilityLabel={`${label} on ${provider.name}`}
                >
                  {provider.logoUrl ? (
                    <Image source={{ uri: provider.logoUrl }} style={[styles.logo, mine.has(provider.id) && styles.logoMine]} contentFit="cover" />
                  ) : (
                    <View style={[styles.logo, styles.logoFallback, mine.has(provider.id) && styles.logoMine]}>
                      <Text style={styles.logoLetter}>{provider.name.slice(0, 1)}</Text>
                    </View>
                  )}
                  <Text style={styles.providerName} numberOfLines={2}>
                    {provider.name}
                  </Text>
                  {mine.has(provider.id) && <Text style={styles.yours}>Yours</Text>}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ))
      ) : (
        <Muted>Not available to stream, rent, or buy in {countryName(country)} right now.</Muted>
      )}

      {user && mine.size === 0 && groups.length > 0 && (
        <Pressable onPress={() => router.push("/services")} hitSlop={8}>
          <Text style={styles.credit}>
            <Text style={{ color: colors.brand }}>Add your services</Text> to see what you can watch right away
          </Text>
        </Pressable>
      )}

      {groups.length > 0 && <Text style={styles.credit}>Streaming data from JustWatch</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.panel, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 12 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { color: colors.text, fontWeight: "800", fontSize: 16 },
  countryLink: { flexDirection: "row", gap: 4, flexShrink: 1 },
  country: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  label: { color: colors.muted, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  provider: { width: 64, alignItems: "center", gap: 4 },
  logo: { width: 48, height: 48, borderRadius: 12, backgroundColor: colors.panel2 },
  logoMine: { borderWidth: 2, borderColor: colors.liked },
  yours: { color: colors.liked, fontSize: 10, fontWeight: "800" },
  logoFallback: { alignItems: "center", justifyContent: "center" },
  logoLetter: { color: colors.text, fontWeight: "800" },
  providerName: { color: colors.text, fontSize: 10, textAlign: "center" },
  credit: { color: colors.muted, fontSize: 11 },
});
