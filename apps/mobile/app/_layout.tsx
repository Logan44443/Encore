import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AppState } from "react-native";
import { AuthProvider } from "@/auth";
import { headerOptions } from "@/theme";

const client = new QueryClient();

// React Query only knows about browser tabs. Tell it when the app comes back to the foreground, so the
// inbox bell, friends' activity and the rest refresh instead of showing what was loaded at launch.
AppState.addEventListener("change", (state) => focusManager.setFocused(state === "active"));

export default function RootLayout() {
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <StatusBar style="light" />
        <Stack screenOptions={headerOptions}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: "Back" }} />
          <Stack.Screen name="login" options={{ title: "Sign in", presentation: "modal" }} />
          <Stack.Screen name="register" options={{ title: "Join Encore", presentation: "modal" }} />
          <Stack.Screen name="forgot-password" options={{ title: "Reset password", presentation: "modal" }} />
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
          <Stack.Screen name="report" options={{ title: "Report", presentation: "modal" }} />
          <Stack.Screen name="import-letterboxd" options={{ title: "Letterboxd", presentation: "modal" }} />
          <Stack.Screen name="import-goodreads" options={{ title: "Goodreads", presentation: "modal" }} />
          <Stack.Screen name="guidelines" options={{ title: "Community guidelines", presentation: "modal" }} />
          <Stack.Screen name="privacy-policy" options={{ title: "Privacy policy", presentation: "modal" }} />
          <Stack.Screen name="credits" options={{ title: "Credits", presentation: "modal" }} />
        </Stack>
      </AuthProvider>
    </QueryClientProvider>
  );
}
