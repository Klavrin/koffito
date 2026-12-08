import { router } from "expo-router";
import { useEffect } from "react";

/**
 * Google sign-in returns to koffito://oauth-callback. The in-app browser session normally
 * catches it (see auth.signInWithGoogle); if Android also opens the deep link, step back
 * to where the user was instead of showing "unmatched route".
 */
export default function OAuthCallback() {
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, []);
  return null;
}
