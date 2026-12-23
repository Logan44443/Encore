import { PROFILE_VISIBILITIES, PROFILE_VISIBILITY_LABELS, type UpdatePrivacyInput } from "@encore/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import { api } from "@/api";
import { useAuth } from "@/auth";
import { AuthGate, Muted, Screen, SettingsGroup, SettingsRow, ToggleRow } from "@/components/ui";
import { errorMessage } from "@/format";

export default function PrivacyScreen() {
  return (
    <AuthGate>
      <Privacy />
    </AuthGate>
  );
}

const VISIBILITY_DETAIL = {
  private: "Nobody else sees your rankings, shows or reviews, not even friends. The switches below still decide who can find you, send requests and tag you.",
  friends: "Only friends see your rankings, scores and live shows.",
  public: "Anyone signed in to Encore sees your rankings and shows. Reviews and notes stay friends-only.",
};

function Privacy() {
  const { user, setUser } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  if (!user) return null;
  const { privacy } = user;

  const save = async (change: UpdatePrivacyInput) => {
    setPending(true);
    try {
      setUser((await api.account.updatePrivacy(change)).user);
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
    } catch (err) {
      Alert.alert("Couldn't save", errorMessage(err) ?? "Try again.");
    } finally {
      setPending(false);
    }
  };

  return (
    <Screen>
      <SettingsGroup title="Who can see my profile">
        {PROFILE_VISIBILITIES.map((v, i) => (
          <SettingsRow
            key={v}
            label={PROFILE_VISIBILITY_LABELS[v]}
            selected={privacy.profileVisibility === v}
            onPress={pending || privacy.profileVisibility === v ? undefined : () => save({ profileVisibility: v })}
            last={i === PROFILE_VISIBILITIES.length - 1}
          />
        ))}
      </SettingsGroup>
      <Muted>{VISIBILITY_DETAIL[privacy.profileVisibility]}</Muted>

      <SettingsGroup title="Friends">
        <ToggleRow
          label="Share my reviews with friends"
          detail="Reviews and live show notes. Nobody else ever sees them."
          value={privacy.shareReviews}
          disabled={pending}
          onChange={(shareReviews) => save({ shareReviews })}
        />
        <ToggleRow
          label="Allow friend requests"
          value={privacy.allowFriendRequests}
          disabled={pending}
          onChange={(allowFriendRequests) => save({ allowFriendRequests })}
        />
        <ToggleRow
          label="Share my watchlist with friends"
          detail="Friends see when you want to watch something they're looking at."
          value={privacy.shareWatchlist}
          disabled={pending}
          onChange={(shareWatchlist) => save({ shareWatchlist })}
        />
        <ToggleRow
          label="Let friends tag me"
          detail="Friends can say they watched something with you. You confirm each one."
          value={privacy.allowTags}
          disabled={pending}
          onChange={(allowTags) => save({ allowTags })}
        />
        <ToggleRow
          label="Show me in search"
          detail="When off, people need your profile link to find you."
          value={privacy.searchable}
          disabled={pending}
          onChange={(searchable) => save({ searchable })}
          last
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsRow label="Blocked accounts" onPress={() => router.push("/settings/blocked")} last />
      </SettingsGroup>
    </Screen>
  );
}
