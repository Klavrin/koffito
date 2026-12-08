import { Redirect } from "expo-router";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { AuthHero } from "@/components/auth/auth-hero";
import { Screen } from "@/components/layout";
import { Button, Header, Input, Text } from "@/components/ui";
import { useSession } from "@/context/session";
import { useAction } from "@/hooks/use-action";
import { api, ApiError, auth } from "@/lib/api";
import { goBack } from "@/lib/navigation";

type Props = {
  /** `mfa_setup_required`: 2FA is off. `mfa_required`: on, but this sign-in skipped it. */
  reason: "mfa_setup_required" | "mfa_required";
  onVerified: () => void;
};

/** Admin tools need a sign-in with an authenticator code; this sets it up or asks to re-login. */
export function AdminMfaGate({ reason, onVerified }: Props) {
  const { signOut } = useSession();
  const run = useAction();
  const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);

  const start = () => run(async () => setSetup(await auth.mfaSetup()), "Could not start setup");

  const enable = async () => {
    setLoading(true);
    const ok = await run(() => auth.mfaEnable(code.trim()), "Could not turn on two-factor sign-in");
    setLoading(false);
    if (ok) onVerified();
  };

  if (reason === "mfa_required") {
    return (
      <Screen header={<Header title="Admin" onBack={goBack} />} contentClassName="flex-1 justify-center gap-8">
        <AuthHero
          emoji="🔐"
          title="Log in with your code"
          subtitle="Admin tools need a sign-in with your authenticator code. Log out and back in to continue."
        />
        <Button title="Log out" size="lg" fullWidth onPress={() => void signOut()} />
      </Screen>
    );
  }

  return (
    <Screen header={<Header title="Admin" onBack={goBack} />} contentClassName="gap-6 pt-4">
      <AuthHero
        emoji="🛡️"
        title="Turn on two-factor sign-in"
        subtitle="Admins sign in with a password and a code from an authenticator app (Google Authenticator, 1Password, Authy…)."
      />
      {!setup ? (
        <Button title="Set it up" size="lg" fullWidth onPress={() => void start()} />
      ) : (
        <View className="gap-4">
          <Text tone="muted">
            In your authenticator app, add an account with this key (or open the link on your phone):
          </Text>
          <Text variant="label" selectable className="font-mono">
            {setup.secret.replace(/(.{4})/g, "$1 ").trim()}
          </Text>
          <Button
            title="Open in authenticator app"
            variant="ghost"
            leftIcon="open-outline"
            onPress={() => void Linking.openURL(setup.otpauth_uri).catch(() => undefined)}
          />
          <Input
            label="6-digit code from the app"
            placeholder="123456"
            leftIcon="lock-closed-outline"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            maxLength={6}
            value={code}
            onChangeText={(value) => setCode(value.replace(/\D/g, ""))}
            onSubmitEditing={enable}
          />
          <Button title="Turn on" size="lg" fullWidth loading={loading} disabled={code.length < 6} onPress={enable} />
        </View>
      )}
    </Screen>
  );
}

type Gate = "checking" | "ok" | Props["reason"];

/** Admin-only screens: bounces non-admins home and shows the 2FA gate until the API lets them in. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useSession();
  const [gate, setGate] = useState<Gate>("checking");

  const check = useCallback(async () => {
    try {
      await api("/admin/venues");
      setGate("ok");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      // Anything else (offline, …) lets the screen load and show its own error.
      setGate(code === "mfa_setup_required" || code === "mfa_required" ? code : "ok");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the request answers
    if (isAdmin) void check();
  }, [isAdmin, check]);

  if (!isAdmin) return <Redirect href="/" />;
  if (gate === "checking") return null;
  if (gate !== "ok") return <AdminMfaGate reason={gate} onVerified={() => void check()} />;
  return children;
}
