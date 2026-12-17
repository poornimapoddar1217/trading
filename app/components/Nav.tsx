"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [["/", "Trade review"], ["/signals", "Setup analyzer"], ["/backtest", "Backtest"], ["/paper", "Paper trading"]];

export default function Nav() {
  const at = usePathname();
  return (
    <nav className="nav">
      {LINKS.map(([href, label]) => <Link key={href} href={href} aria-current={at === href ? "page" : undefined}>{label}</Link>)}
    </nav>
  );
}
