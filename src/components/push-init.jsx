"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { getPushToken, registerPushToken, setPushToken } from "@/lib/push";

/**
 * Initializes Capacitor Push Notifications on native Android/iOS platforms.
 * Requests permission, registers with Firebase Cloud Messaging (FCM), and
 * sends the FCM token to the backend whenever a user is signed in, so the
 * server can notify this device about that user's orders.
 * Safe no-op on regular web browsers.
 */
export function PushInit() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const [token, setToken] = useState(null);
  const [platform, setPlatform] = useState(null);

  // One-time native setup: listeners first, then register(). Adding the
  // listeners after register() can miss the "registration" event entirely
  // if FCM answers quickly, which loses the token.
  useEffect(() => {
    let cancelled = false;
    const handles = [];

    (async () => {
      const { Capacitor } = await import("@capacitor/core");
      if (!Capacitor.isNativePlatform()) return;

      const { PushNotifications } = await import("@capacitor/push-notifications");

      handles.push(
        await PushNotifications.addListener("registration", ({ value }) => {
          console.log("[Push] Registered with FCM. Token:", value);
          setPushToken(value);
          if (!cancelled) {
            setPlatform(Capacitor.getPlatform());
            setToken(value);
          }
        }),
        await PushNotifications.addListener("registrationError", (error) => {
          console.error("[Push] Registration error:", error);
        }),
        await PushNotifications.addListener("pushNotificationReceived", (notification) => {
          // Shown as a system notification by presentationOptions in
          // capacitor.config.ts; nothing else to do here.
          console.log("[Push] Received in foreground:", notification);
        }),
        await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
          const url = notification?.data?.url;
          // Only follow in-app paths, never arbitrary URLs from a payload.
          if (typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) {
            router.push(url);
          }
        })
      );

      // Android 8+ needs a channel for notifications to show with sound/heads-up.
      if (Capacitor.getPlatform() === "android") {
        await PushNotifications.createChannel({
          id: "orders",
          name: "Orders",
          description: "Order and dispense updates",
          importance: 4,
          visibility: 1,
        }).catch((err) => console.warn("[Push] createChannel failed:", err));
      }

      let permStatus = await PushNotifications.checkPermissions();
      if (permStatus.receive === "prompt" || permStatus.receive === "prompt-with-rationale") {
        permStatus = await PushNotifications.requestPermissions();
      }
      if (permStatus.receive !== "granted") {
        console.log("[Push] Notification permission was not granted");
        return;
      }

      await PushNotifications.register();
    })().catch((err) => {
      console.error("[Push] Initialization failed:", err);
    });

    return () => {
      cancelled = true;
      handles.forEach((h) => h.remove());
    };
  }, [router]);

  // (Re)attach the token to whoever is signed in — covers both "already
  // logged in at launch" and "logged in later in this session".
  useEffect(() => {
    const value = token || getPushToken();
    if (!value || !userId) return;
    registerPushToken(value, platform).catch((err) => console.error("[Push]", err));
  }, [token, platform, userId]);

  return null;
}
