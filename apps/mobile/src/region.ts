import { useQuery } from "@tanstack/react-query";
import { getLocales } from "expo-localization";
import { api } from "./api";

/** Region from iOS Settings (General → Language & Region), not GPS, so travelling doesn't change it. */
export function deviceRegion(): string | null {
  const code = getLocales()[0]?.regionCode?.toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) ? code : null;
}

/** Every country with streaming data, by name. Shared by the country picker and useCountryName. */
export function useRegions() {
  return useQuery({ queryKey: ["regions"], queryFn: () => api.catalog.regions(), staleTime: 24 * 60 * 60_000 });
}

/**
 * Turns "US" into "United States". The names come from the API because the JavaScript
 * engine on iOS has no Intl.DisplayNames; the code stands in until they load.
 */
export function useCountryName(): (code: string) => string {
  const { data } = useRegions();
  return (code) => data?.regions.find((r) => r.code === code)?.name ?? code;
}

export function flag(code: string): string {
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
