import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    define: {
      "process.env.EXPO_PUBLIC_FIREBASE_API_KEY": JSON.stringify(env.EXPO_PUBLIC_FIREBASE_API_KEY || ""),
      "process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN": JSON.stringify(env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || ""),
      "process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID": JSON.stringify(env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || ""),
      "process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET": JSON.stringify(env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || ""),
      "process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID": JSON.stringify(env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || ""),
      "process.env.EXPO_PUBLIC_FIREBASE_APP_ID": JSON.stringify(env.EXPO_PUBLIC_FIREBASE_APP_ID || ""),
      "process.env.EXPO_PUBLIC_FIREBASE_VAPID_KEY": JSON.stringify(env.EXPO_PUBLIC_FIREBASE_VAPID_KEY || ""),
    },
    build: {
      outDir: "dist",
      sourcemap: false,
    },
  };
});
