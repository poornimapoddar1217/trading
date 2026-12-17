import "./globals.css";
import type { ReactNode } from "react";
import Nav from "./components/Nav";

export const metadata = { title: "Trading Review Agent", description: "Read-only trade review and advice" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Nav />{children}</body>
    </html>
  );
}
