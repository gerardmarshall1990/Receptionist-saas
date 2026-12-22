import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Plus One HQ",
    short_name: "Plus One",
    description: "Plus One Homes: routes, doors and leads",
    start_url: "/closer",
    scope: "/",
    display: "standalone",
    background_color: "#F7F4EE",
    theme_color: "#1F4D3A",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
