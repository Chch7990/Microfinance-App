import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { Logo } from "../../components/Logo";
import { clearSession, type SessionUser } from "../../lib/session";

export default function PdLayout({
  session,
  children,
  sidebar,
}: {
  session: SessionUser;
  children: React.ReactNode;
  sidebar?: React.ReactNode;
}) {
  const [, navigate] = useLocation();
  const [loc] = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Auto-close drawer/menu when route changes
  useEffect(() => {
    setMenuOpen(false);
    setDrawerOpen(false);
  }, [loc]);

  function logout() {
    clearSession();
    navigate("/login", { replace: true });
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 font-sans">
      {/* Header */}
      <header className="bg-gradient-to-r from-[#1a3c5e] to-[#2563a8] text-white sticky top-0 z-40">
        <div className="px-3 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Mobile hamburger for sidebar */}
            {sidebar && (
              <button
                onClick={() => setDrawerOpen(true)}
                className="lg:hidden -ml-1 p-1.5 rounded hover:bg-white/15"
                aria-label="Open menu"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
            )}
            <Logo size={32} />
            <div className="min-w-0">
              <div className="font-extrabold text-xs sm:text-sm leading-tight truncate">
                💼 IL Digital Portal
              </div>
              <div className="text-[10px] sm:text-[11px] opacity-90 truncate hidden sm:block">
                Personal Discussion · Eligibility · Application
              </div>
            </div>
          </div>

          {/* Desktop right cluster */}
          <div className="hidden md:flex items-center gap-2 lg:gap-3 text-xs">
            <span className="bg-white/20 rounded px-2 py-0.5 font-bold uppercase tracking-wider">
              {session.role}
            </span>
            <span className="opacity-90 hidden lg:inline">
              Welcome, <strong>{session.name}</strong>
            </span>
            <Link href="/">
              <a className="bg-white/20 hover:bg-white/30 rounded px-2.5 py-1.5 font-bold">Hub</a>
            </Link>
            <button
              onClick={logout}
              className="bg-white/20 hover:bg-rose-500 rounded px-2.5 py-1.5 font-bold transition"
            >
              Logout
            </button>
          </div>

          {/* Mobile right: kebab */}
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="md:hidden p-1.5 rounded hover:bg-white/15"
            aria-label="Account menu"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="5" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="12" cy="19" r="2" />
            </svg>
          </button>
        </div>

        {/* Mobile dropdown menu */}
        {menuOpen && (
          <div className="md:hidden px-4 pb-3 pt-1 border-t border-white/10 bg-[#1a3c5e]/95">
            <div className="text-[11px] opacity-80 pb-2">
              <span className="bg-white/20 rounded px-2 py-0.5 font-bold uppercase tracking-wider mr-2">
                {session.role}
              </span>
              Welcome, <strong>{session.name}</strong>
            </div>
            <div className="flex gap-2">
              <Link href="/">
                <a className="flex-1 text-center bg-white/15 hover:bg-white/25 rounded py-2 text-xs font-bold">
                  🏠 Hub
                </a>
              </Link>
              <button
                onClick={logout}
                className="flex-1 bg-white/15 hover:bg-rose-500 rounded py-2 text-xs font-bold"
              >
                ⎋ Logout
              </button>
            </div>
          </div>
        )}
      </header>

      <div className="flex-1 flex overflow-hidden relative">
        {/* Desktop sidebar */}
        {sidebar && (
          <aside className="hidden lg:block w-[230px] bg-[#0f2440] text-white/90 overflow-y-auto">
            {sidebar}
          </aside>
        )}

        {/* Mobile slide-out drawer */}
        {sidebar && drawerOpen && (
          <div
            className="lg:hidden fixed inset-0 z-50 bg-black/50"
            onClick={() => setDrawerOpen(false)}
          >
            <aside
              className="absolute left-0 top-0 bottom-0 w-[260px] max-w-[80%] bg-[#0f2440] text-white/90 overflow-y-auto shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                <span className="font-bold text-sm">Menu</span>
                <button
                  onClick={() => setDrawerOpen(false)}
                  className="text-white/70 hover:text-white text-xl leading-none"
                  aria-label="Close menu"
                >
                  ✕
                </button>
              </div>
              {sidebar}
            </aside>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-3 sm:p-5 lg:p-6">{children}</main>
      </div>
    </div>
  );
}

export function PdSidebarItem({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: string;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`w-full text-left flex items-center gap-2 px-4 py-2.5 text-sm border-l-[3px] ${
        active
          ? "bg-white/10 border-amber-400 text-amber-300"
          : "border-transparent hover:bg-white/5"
      }`}
    >
      <span className="w-5 text-center">{icon}</span>
      <span className="flex-1">{label}</span>
    </button>
  );
}

export function PdSidebarLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-4 pt-4 pb-1 text-[10px] font-bold uppercase opacity-50 tracking-widest">
      {children}
    </div>
  );
}
