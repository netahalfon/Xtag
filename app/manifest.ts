import type { MetadataRoute } from "next";

// 📲 07.12 (Tamuz): "XTAG" on the phone's home screen — opens the portal like an app, one tap.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "XTAG · פורטל עובדים",
    short_name: "XTAG",
    description: "משמרות, משכורת, צ׳ק-אין לאירועים",
    start_url: "/",
    scope: "/",
    display: "standalone",
    dir: "rtl",
    lang: "he",
    background_color: "#ffffff",
    theme_color: "#e95b26",
    icons: [
      { src: "/pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
