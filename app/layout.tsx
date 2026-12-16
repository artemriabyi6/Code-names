import type { Metadata, Viewport } from "next";
import "@fontsource-variable/manrope";
import "@fontsource-variable/oswald";
import "./globals.scss";

export const metadata: Metadata = {
  title: "Кодові слова — гра для компанії",
  description:
    "Українська версія гри «Кодові слова»: дві команди, капітани, підказки та понад тисячу слів.",
  applicationName: "Кодові слова",
  appleWebApp: {
    capable: true,
    title: "Кодові слова",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0d111b",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="uk">
      <body>{children}</body>
    </html>
  );
}
