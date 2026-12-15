import { Alert, Linking } from "react-native";

/**
 * The support inbox shown in Settings, the privacy policy and the community guidelines.
 * PRIVACY_POLICY_URL is still a PLACEHOLDER: the policy has to be hosted at a public https URL
 * for App Store Connect (guideline 5.1.1). Change these here and nowhere else.
 */
export const SUPPORT_EMAIL = "support.encoreentertainment@gmail.com";
export const PRIVACY_POLICY_URL = "https://encore.example/privacy";

/** Date shown at the top of the privacy policy. Update it whenever the policy text changes. */
export const PRIVACY_POLICY_UPDATED = "December 15, 2026";

/** Opens Mail addressed to support, falling back to showing the address. */
export function contactSupport(subject = "Encore support") {
  const url = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
  Linking.openURL(url).catch(() => Alert.alert("Contact support", `Email us at ${SUPPORT_EMAIL}`));
}
