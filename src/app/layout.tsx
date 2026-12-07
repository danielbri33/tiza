import type { Metadata } from "next";
import { Geist } from "next/font/google";
import "./globals.css";

// Solo Geist Sans: la interfaz no usa fuentes monoespaciadas.
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Tiza",
  description: "Agenda, cobranza y liquidaciones para academias de reforzamiento y PAES.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es-CL" className={geistSans.variable}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
