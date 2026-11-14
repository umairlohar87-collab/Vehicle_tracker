"use client";

import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";

export function MobilePush() {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const register = async () => {
      let permStatus = await PushNotifications.checkPermissions();
      
      if (permStatus.receive === "prompt") {
        permStatus = await PushNotifications.requestPermissions();
      }
      
      if (permStatus.receive !== "granted") {
        console.log("Push permission denied");
        return;
      }
      
      await PushNotifications.register();
    };

    PushNotifications.addListener("registration", (token) => {
      console.log("FCM Token:", token.value);
      // Send token to your backend
      fetch("https://vehicle-tracker-sfo1.vercel.app/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.value, platform: "android" }),
      });
    });

    PushNotifications.addListener("pushNotificationReceived", (notification) => {
      console.log("Push received:", notification);
    });

    PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      console.log("Push clicked:", action);
      // Navigate to alerts page
      window.location.href = "/alerts";
    });

    register();

    return () => {
      PushNotifications.removeAllListeners();
    };
  }, []);

  return null;
}