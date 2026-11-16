export default function manifest() {
  return {
    id: "/",
    name: "Pamoja Network",
    short_name: "Pamoja",
    description: "Digital chama management for groups that grow together.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#eef4fb",
    theme_color: "#143a66",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
  };
}