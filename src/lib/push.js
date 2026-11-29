// Holds this device's FCM token for the lifetime of the WebView, so the
// sign-out flow can detach it from the account before the session ends.
let currentToken = null;

export function setPushToken(token) {
  currentToken = token;
}

export function getPushToken() {
  return currentToken;
}

// Sends the token to the backend so it can target this device. Requires a
// logged-in session (the proxy forwards the session cookie).
export async function registerPushToken(token, platform) {
  const res = await fetch("/api/proxy/push/register", {
    method: "POST",
    body: JSON.stringify({ token, platform }),
  });
  if (!res.ok) throw new Error(`Push token registration failed (${res.status})`);
}

// Called before sign-out so the next person to use this phone doesn't get
// the previous account's notifications. Never throws — sign-out must not
// be blocked by a push hiccup.
export async function unregisterPushToken() {
  if (!currentToken) return;
  try {
    await fetch("/api/proxy/push/unregister", {
      method: "POST",
      body: JSON.stringify({ token: currentToken }),
    });
  } catch (err) {
    console.warn("[Push] Unregister failed:", err);
  }
}
