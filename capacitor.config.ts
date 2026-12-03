import type { CapacitorConfig } from "@capacitor/cli";

const APP_URL =
  process.env.CAP_SERVER_URL || "https://GANTI-DENGAN-URL-TUTRACK.vercel.app";

const config: CapacitorConfig = {
  appId: "id.tunet.tutrack",
  appName: "TuTrack",
  webDir: "www",
  server: { url: APP_URL, cleartext: false },
  android: { allowMixedContent: false, useLegacyBridge: true },
  plugins: {
    CapacitorHttp: { enabled: true },
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
};

export default config;
