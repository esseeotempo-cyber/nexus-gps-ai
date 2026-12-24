import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import RegisterWorker from "@/components/RegisterWorker";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "NEXUS GPS AI", template: "%s | NEXUS GPS AI" },
  description: "Navegação 3D com copiloto em português, sobre dados reais do OpenStreetMap.",
  applicationName: "NEXUS GPS AI",
  appleWebApp: { capable: true, title: "NEXUS GPS", statusBarStyle: "black-translucent" },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#1b2145",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="antialiased">
        {children}
        <RegisterWorker />
      </body>
    </html>
  );
}
