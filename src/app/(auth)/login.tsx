import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import type { TextInput } from "react-native";
import { Platform, Pressable, View } from "react-native";

import { AuthHero } from "@/components/auth/auth-hero";
import { AuthSwitchLink } from "@/components/auth/auth-switch-link";
import { Screen } from "@/components/layout";
import { Button, Header, Input, Text } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session";
import { auth } from "@/lib/api";
import { isValid, validateEmail, validateRequired } from "@/lib/validation";

export default function LoginPage() {
  const { signIn, verifyMfa, signInWithGoogle } = useSession();
  const toast = useToast();
  const passwordRef = useRef<TextInput>(null);

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  // Set once the password (or Google) was right on an account with two-factor sign-in.
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [google, setGoogle] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  useEffect(() => {
    void auth.oauthProviders().then(
      (providers) => setGoogle(providers.includes("google")),
      () => {},
    );
  }, []);

  const errors = {
    identifier: validateEmail(identifier),
    password: validateRequired(password, "Enter your password"),
  };

  const handleLogin = async () => {
    setSubmitted(true);
    if (!isValid(errors)) return;

    setLoading(true);
    try {
      const { error, mfaToken: challenge } = await signIn(identifier, password);
      if (challenge) {
        setMfaToken(challenge);
        return;
      }
      if (error?.code === "email_not_verified") {
        router.push({ pathname: "/check-email", params: { email: identifier.trim() } });
        return;
      }
      if (error) {
        toast.show({ title: "Could not log in", message: error.message, variant: "error" });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setGoogleLoading(true);
    try {
      const { error, mfaToken: challenge } = await signInWithGoogle();
      if (challenge) setMfaToken(challenge);
      else if (error) toast.show({ title: "Google sign-in didn't work", message: error.message, variant: "error" });
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleCode = async () => {
    if (!mfaToken || code.trim().length < 6) return;
    setLoading(true);
    try {
      const { error } = await verifyMfa(mfaToken, code);
      if (error?.code === "invalid_token") setMfaToken(null);
      if (error) toast.show({ title: "Could not log in", message: error.message, variant: "error" });
    } finally {
      setLoading(false);
    }
  };

  if (mfaToken) {
    return (
      <Screen header={<Header title="" onBack={() => setMfaToken(null)} />} contentClassName="gap-8 pt-4">
        <AuthHero emoji="🔐" title="One more step" subtitle="Enter the 6-digit code from your authenticator app." />
        <Input
          label="Code"
          placeholder="123456"
          leftIcon="lock-closed-outline"
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          returnKeyType="done"
          maxLength={6}
          value={code}
          onChangeText={(value) => setCode(value.replace(/\D/g, ""))}
          onSubmitEditing={handleCode}
        />
        <Button title="Verify" size="lg" fullWidth loading={loading} disabled={code.length < 6} onPress={handleCode} />
      </Screen>
    );
  }

  return (
    <Screen
      header={<Header title="" onBack={router.canGoBack() ? router.back : undefined} />}
      contentClassName="gap-8 pt-4">
      <AuthHero emoji="👋" title="Welcome back" subtitle="Your next coffee chat is waiting for you." />

      <View className="gap-4">
        <Input
          label="Email"
          placeholder="you@example.com"
          leftIcon="person-outline"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          returnKeyType="next"
          value={identifier}
          onChangeText={setIdentifier}
          onSubmitEditing={() => passwordRef.current?.focus()}
          error={submitted ? errors.identifier : undefined}
        />
        <Input
          ref={passwordRef}
          label="Password"
          placeholder="Your password"
          leftIcon="lock-closed-outline"
          secureTextEntry
          textContentType="password"
          returnKeyType="done"
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={handleLogin}
          error={submitted ? errors.password : undefined}
        />
        <Pressable
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => router.push({ pathname: "/forgot-password", params: { email: identifier.trim() } })}
          className="-mt-1 self-end px-1 py-1">
          <Text variant="label" tone="primary">
            Forgot password?
          </Text>
        </Pressable>
      </View>

      <View className="gap-2">
        <Button title="Log in" size="lg" fullWidth loading={loading} onPress={handleLogin} />
        {google && Platform.OS !== "web" && (
          <Button
            title="Continue with Google"
            variant="outline"
            size="lg"
            fullWidth
            leftIcon="logo-google"
            loading={googleLoading}
            onPress={handleGoogle}
          />
        )}
        <AuthSwitchLink
          prompt="Don't have an account?"
          actionLabel="Register"
          onPress={() => router.replace("/register")}
        />
      </View>
    </Screen>
  );
}
