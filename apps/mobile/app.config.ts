import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * app.json holds the config; this only decides whether plain-HTTP traffic is allowed.
 * Local development talks to `http://<your Mac>:4000`, which needs iOS's local-networking
 * exception and Android cleartext traffic. Once EXPO_PUBLIC_API_URL points at a hosted
 * https API (every TestFlight / store build), both are switched off so the app can only
 * talk to the server over TLS.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? "";
  // eas.json ships placeholders until the real values are filled in; refuse to build an app that can't reach its servers.
  if (process.env.EAS_BUILD_PROFILE) {
    const required = ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];
    const unset = required.filter((name) => !process.env[name] || /REPLACE/.test(process.env[name] ?? ""));
    if (unset.length) {
      throw new Error(`Set ${unset.join(", ")} in apps/mobile/eas.json before building.`);
    }
  }
  const release = apiUrl.startsWith("https://");
  if (!release) return config as ExpoConfig;

  const { NSAppTransportSecurity: _ats, ...infoPlist } = config.ios?.infoPlist ?? {};
  return {
    ...config,
    ios: { ...config.ios, infoPlist },
    android: { ...config.android, usesCleartextTraffic: false },
  } as ExpoConfig;
};
