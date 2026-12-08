/**
 * Talks to the Koffito backend (the same API the web app uses).
 *
 * The app identifies itself as a native client (`X-Koffito-Client: native`), so the server
 * returns the refresh token in the JSON body instead of relying on a browser cookie:
 *  - the access token (15 min) lives only in memory;
 *  - the refresh token (30 days, rotated on every use) is kept in the OS keychain/keystore
 *    via expo-secure-store and sent back in the body of /auth/refresh and /auth/logout.
 * Refreshes are serialised: tokens rotate, and the server treats a reused one as stolen.
 */
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";

/** Public API origin + `/api` (the web app's origin in production; Vite proxy in dev). */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:5173/api").replace(/\/$/, "");
const HEADERS = { "X-Requested-With": "koffito", "X-Koffito-Client": "native" };
const REFRESH_KEY = "koffito.refresh";
const APP_RETURN_URL = "koffito://oauth-callback";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Session = { access_token: string; expires_in: number; refresh_token?: string | null };
/** Login's answer for accounts with two-factor sign-in: no session until a code is sent. */
type MfaChallenge = { mfa_required: true; mfa_token: string };

// shortcut: Expo web has no secure store, so there the refresh token is memory-only (sign in
// again after a reload); the real web client is koffito-web.
const store = {
  memory: null as string | null,
  async get() {
    return Platform.OS === "web" ? this.memory : SecureStore.getItemAsync(REFRESH_KEY);
  },
  async set(token: string | null) {
    if (Platform.OS === "web") {
      this.memory = token;
    } else if (token) {
      await SecureStore.setItemAsync(REFRESH_KEY, token);
    } else {
      await SecureStore.deleteItemAsync(REFRESH_KEY);
    }
  },
};

let accessToken: string | null = null;
let onSignedOut: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;

/** Called when the session can't be renewed any more (refresh rejected). */
export function setSignedOutHandler(handler: () => void) {
  onSignedOut = handler;
}

async function storeSession(session: Session) {
  accessToken = session.access_token;
  if (session.refresh_token) await store.set(session.refresh_token);
}

async function parse(response: Response) {
  if (response.status === 204) return undefined;
  const text = await response.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!response.ok) {
    const error = data?.error ?? {};
    throw new ApiError(
      response.status,
      error.code ?? "http_error",
      friendlyMessage(error.code, error.message ?? `Request failed (${response.status})`),
      error.details,
    );
  }
  return data;
}

/** Messages for the codes users can actually hit, in the app's tone. */
function friendlyMessage(code: string | undefined, fallback: string) {
  switch (code) {
    case "rate_limited":
      return "Too many tries. Take a sip and try again in a minute.";
    case "upstream_unavailable":
      return "We can't reach Koffito right now. Try again shortly.";
    case "validation_error":
      return "Some details don't look right.";
    case "invalid_mfa_code":
      return "That code didn't work. Check your authenticator app and try again.";
    case "invalid_token":
      return "That took too long. Log in again.";
    default:
      return fallback;
  }
}

/** Renew the access token with the stored refresh token. Returns false when signed out. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const token = await store.get();
      if (!token) return false;
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: token }),
      });
      if (!response.ok) {
        accessToken = null;
        if (response.status === 401) await store.set(null);
        return false;
      }
      await storeSession(await response.json());
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

type RequestOptions = { method?: string; body?: unknown; auth?: boolean };

/** JSON request to the API; retries once after renewing an expired access token. */
export async function api<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = true } = options;
  const send = () =>
    fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...HEADERS,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let response = await send();
  if (auth && response.status === 401) {
    if (await refreshSession()) {
      response = await send();
    } else {
      onSignedOut?.();
    }
  }
  return parse(response) as Promise<T>;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** What Google sign-in ended with. */
export type GoogleResult = { kind: "signed-in" } | { kind: "mfa"; mfaToken: string } | { kind: "cancelled" };

// --- auth ---------------------------------------------------------------------------------------

export const auth = {
  /** Signs in, or returns the challenge token when the account needs an authenticator code. */
  async login(email: string, password: string): Promise<{ mfaToken: string } | null> {
    const result = await api<Session | MfaChallenge>("/auth/login", {
      method: "POST",
      body: { email, password },
      auth: false,
    });
    // Never store a challenge as if it were a session.
    if ("mfa_required" in result) return { mfaToken: result.mfa_token };
    await storeSession(result);
    return null;
  },
  async verifyMfa(mfaToken: string, code: string) {
    await storeSession(
      await api<Session>("/auth/mfa/verify", { method: "POST", body: { mfa_token: mfaToken, code }, auth: false }),
    );
  },
  mfaSetup() {
    return api<{ secret: string; otpauth_uri: string }>("/auth/mfa/setup", { method: "POST" });
  },
  async mfaEnable(code: string) {
    await storeSession(await api<Session>("/auth/mfa/enable", { method: "POST", body: { code } }));
  },
  register(email: string, password: string, firstName: string) {
    return api("/auth/register", {
      method: "POST",
      body: { email, password, first_name: firstName },
      auth: false,
    });
  },
  resendVerification(email: string) {
    return api("/auth/resend-verification", { method: "POST", body: { email }, auth: false });
  },
  forgotPassword(email: string) {
    return api("/auth/forgot-password", { method: "POST", body: { email }, auth: false });
  },
  async changePassword(currentPassword: string, newPassword: string) {
    await storeSession(
      await api<Session>("/auth/change-password", {
        method: "POST",
        body: { current_password: currentPassword, new_password: newPassword },
      }),
    );
  },
  async oauthProviders() {
    return (await api<{ providers: string[] }>("/auth/oauth/providers", { auth: false })).providers;
  },
  /**
   * Google in an in-app browser. The server sends it back to koffito://oauth-callback with a
   * one-time code that only works with `verifier`, a secret that never leaves this app (PKCE).
   */
  async signInWithGoogle(): Promise<GoogleResult> {
    const verifier = base64url(Crypto.getRandomBytes(32));
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
      encoding: Crypto.CryptoEncoding.BASE64,
    });
    const challenge = digest.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const result = await WebBrowser.openAuthSessionAsync(
      `${API_URL}/auth/oauth/google/start?code_challenge=${challenge}`,
      APP_RETURN_URL,
    );
    if (result.type !== "success") return { kind: "cancelled" };
    const query = Linking.parse(result.url).queryParams ?? {};
    const param = (name: string) => (typeof query[name] === "string" ? (query[name] as string) : null);
    const error = param("error");
    if (error) {
      throw new ApiError(
        400,
        error,
        error === "oauth_email_unverified" ? "Your Google email isn't verified yet." : "Google sign-in didn't work.",
      );
    }
    const mfaToken = param("mfa_token");
    if (mfaToken) return { kind: "mfa", mfaToken };
    await storeSession(
      await api<Session>("/auth/oauth/exchange", {
        method: "POST",
        body: { code: param("code"), code_verifier: verifier },
        auth: false,
      }),
    );
    return { kind: "signed-in" };
  },
  async logout() {
    const token = await store.get();
    try {
      if (token) await api("/auth/logout", { method: "POST", body: { refresh_token: token }, auth: false });
    } finally {
      accessToken = null;
      await store.set(null);
    }
  },
};
