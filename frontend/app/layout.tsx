import type { Metadata } from "next";
import { APP_NAME } from "../lib/constants";
import { PreferencesProvider } from "../components/layout/preferences";
import { SiteShell } from "../components/layout/site-shell";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: `${APP_NAME} · Alquiler de vehículos`,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es"><body><PreferencesProvider><SiteShell>{children}</SiteShell></PreferencesProvider></body></html>;
}
