import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AppState, Pressable } from "react-native";
import { AuthProvider } from "@/auth";
import { colors, headerOptions } from "@/theme";

const client = new QueryClient();

// React Query only knows about browser tabs. Tell it when the app comes back to the foreground, so the
// inbox bell, friends' activity and the rest refresh instead of showing what was loaded at launch.
AppState.addEventListener("change", (state) => focusManager.setFocused(state === "active"));

/**
 * Screens that slide up over the app. They have no Back button, so they need their own Close,
 * and swiping them down is safe: it's vertical, unlike the edge swipes headerOptions turns off.
 * Only for screens that lead nowhere else: a page opened from one becomes a sheet too, without a way back.
 */
const modalOptions = {
  presentation: "modal" as const,
  gestureEnabled: true,
  headerLeft: () => (
    <Pressable
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel="Close"
      onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
    >
      <Ionicons name="close" color={colors.text} size={24} />
    </Pressable>
  ),
};

export default function RootLayout() {
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <StatusBar style="light" />
        <Stack screenOptions={headerOptions}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: "Back" }} />
          <Stack.Screen name="login" options={{ ...modalOptions, title: "Sign in" }} />
          <Stack.Screen name="register" options={{ ...modalOptions, title: "Join Encore" }} />
          <Stack.Screen name="forgot-password" options={{ ...modalOptions, title: "Reset password" }} />
          <Stack.Screen name="recommended" options={{ title: "Recommended for you" }} />
          <Stack.Screen name="country" options={{ title: "Streaming country" }} />
          <Stack.Screen name="services" options={{ title: "My services" }} />
          <Stack.Screen name="settings/index" options={{ title: "Settings" }} />
          <Stack.Screen name="settings/profile" options={{ title: "Edit profile" }} />
          <Stack.Screen name="settings/email" options={{ title: "Email" }} />
          <Stack.Screen name="settings/password" options={{ title: "Change password" }} />
          <Stack.Screen name="delete-account" options={{ title: "Delete account" }} />
          <Stack.Screen name="title/[type]/[id]" options={{ title: "" }} />
          <Stack.Screen name="season/[id]/[season]" options={{ title: "Season" }} />
          <Stack.Screen name="show/new" options={{ title: "Add a show" }} />
          <Stack.Screen name="show/[id]" options={{ title: "Live show" }} />
          <Stack.Screen name="user/[username]" options={{ title: "Profile" }} />
          <Stack.Screen name="profile-picks/[type]" options={{ title: "Top picks" }} />
          <Stack.Screen name="friends/index" options={{ title: "Friends" }} />
          <Stack.Screen name="friends/add" options={{ title: "Add friends" }} />
          <Stack.Screen name="settings/privacy" options={{ title: "Privacy" }} />
          <Stack.Screen name="settings/blocked" options={{ title: "Blocked accounts" }} />
          <Stack.Screen name="inbox" options={{ title: "Inbox" }} />
          <Stack.Screen name="activity" options={{ title: "From friends" }} />
          <Stack.Screen name="compare/[username]" options={{ title: "Compare" }} />
          <Stack.Screen name="report" options={{ ...modalOptions, title: "Report" }} />
          <Stack.Screen name="import-letterboxd" options={{ title: "Letterboxd" }} />
          <Stack.Screen name="import-goodreads" options={{ title: "Goodreads" }} />
          <Stack.Screen name="guidelines" options={{ ...modalOptions, title: "Community guidelines" }} />
          <Stack.Screen name="privacy-policy" options={{ ...modalOptions, title: "Privacy policy" }} />
          <Stack.Screen name="credits" options={{ ...modalOptions, title: "Credits" }} />
        </Stack>
      </AuthProvider>
    </QueryClientProvider>
  );
}
