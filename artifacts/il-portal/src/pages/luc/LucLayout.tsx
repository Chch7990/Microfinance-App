import { useEffect, useState } from "react";
import { useLocation, Link } from "wouter";
import { Logo } from "../../components/Logo";
import { clearSession, type SessionUser } from "../../lib/session";

const adminMenu = [
  { path: "/luc", label: "Dashboard", icon: "📊", section: "MAIN" },
  { path: "/luc/all-data", label: "All LUC Data", icon: "📋", section: "MAIN" },
  { path: "/luc/add-client", label: "Add Client", icon: "➕", section: "CLIENTS" },
  { path: "/luc/bulk-upload", label: "Bulk Upload", icon: "📤", section: "CLIENTS" },
  { path: "/luc/pending", label: "Pending LUC", icon: "⏳", section: "CLIENTS" },
  { path: "/luc/completed", label: "Completed LUC", icon: "✅", section: "CLIENTS" },
  { path: "/luc/approvals", label: "LUC Approvals", icon: "🔍", section: "ADMIN" },
];

export default function LucLayout({
  session,
  children,
}: {
  session: SessionUser;
  children: React.ReactNode;
}) {
  const [loc, navigate] = useLocation();
  const isAdmin = session.role === "admin";
  const baseLoc = loc === "/" ? "/luc" : `/luc${loc}`;
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
    setDrawerOpen(false);
  }, [loc]);

  function logout() {
    clearSession();
    navigate("/login", { replace: true });
  }

  if (!isAdmin) {
    // user view — just a topbar with a logout button; no sidebar
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-slate-100 font-sans">
        <header className="bg-gradient-to-r from-[#1a3c5e] to-[#2c5d8f] text-white sticky top-0 z-40">
          <div className="px-3 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-2">
            <Link href="/">
              <a className="flex items-center gap-2 sm:gap-3 min-w-0">
                <Logo size={32} />
                <div className="min-w-0">
                  <div className="font-extrabold text-xs sm:text-sm leading-tight truncate">
                    📋 LUC Field Entry
                  </div>
                  <div className="text-[10px] sm:text-[11px] opacity-90 truncate">
                    Loan Use Check
                  </div>
                </div>
              </a>
            </Link>
            <div className="hidden sm:flex items-center gap-2 lg:gap-3 text-xs">
              <span className="opacity-90 hidden md:inline">
                Welcome, <strong>{session.name}</strong>
              </span>
              <Link href="/">
                <a className="bg-white/20 hover:bg-white/30 rounded px-2.5 py-1.5 font-bold">
                  Hub
                </a>
              </Link>
              <button
                onClick={logout}
                className="bg-white/20 hover:bg-rose-500 rounded px-2.5 py-1.5 font-bold transition"
              >
                Logout
              </button>
            </div>
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="sm:hidden p-1.5 rounded hover:bg-white/15"
              aria-label="Account menu"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="12" cy="5" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="12" cy="19" r="2" />
              </svg>
            </button>
          </div>
          {menuOpen && (
            <div className="sm:hidden px-4 pb-3 pt-1 border-t border-white/10 bg-[#1a3c5e]/95">
              <div className="text-[11px] opacity-90 pb-2">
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
        <div className="max-w-2xl mx-auto px-3 sm:px-4 py-4 sm:py-6">{children}</div>
      </div>
    );
  }

  // admin layout
  const grouped = new Map<string, typeof adminMenu>();
  for (const item of adminMenu) {
    if (!grouped.has(item.section)) grouped.set(item.section, []);
    grouped.get(item.section)!.push(item);
  }

  const sidebarContent = (
    <>
      {Array.from(grouped.entries()).map(([sec, items]) => (
        <div key={sec}>
          <div className="px-4 pt-4 pb-1 text-[10px] font-bold uppercase opacity-50 tracking-widest">
            {sec}
          </div>
          {items.map((it) => {
            const active = baseLoc === it.path;
            return (
              <Link
                key={it.path}
                href={it.path === "/luc" ? "/" : it.path.replace(/^\/luc/, "")}
              >
                <a
                  className={`flex items-center gap-2 px-4 py-2.5 text-sm border-l-[3px] ${
                    active
                      ? "bg-white/10 border-sky-400 text-sky-200"
                      : "border-transparent hover:bg-white/5"
                  }`}
                >
                  <span className="w-5 text-center">{it.icon}</span>
                  {it.label}
                </a>
              </Link>
            );
          })}
        </div>
      ))}
    </>
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 font-sans">
      <header className="bg-gradient-to-r from-[#1a3c5e] to-[#2c5d8f] text-white sticky top-0 z-40">
        <div className="px-3 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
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
            <Logo size={32} />
            <div className="min-w-0">
              <div className="font-extrabold text-xs sm:text-sm leading-tight truncate">
                📋 LUC Admin Console
              </div>
              <div className="text-[10px] sm:text-[11px] opacity-90 truncate hidden sm:block">
                Loan Use Check Field Collection
              </div>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2 lg:gap-3 text-xs">
            <span className="bg-white/20 rounded px-2 py-0.5 font-bold uppercase tracking-wider">
              Admin
            </span>
            <span className="opacity-90 hidden lg:inline">
              Welcome, <strong>{session.name}</strong>
            </span>
            <Link href="/">
              <a className="bg-white/20 hover:bg-white/30 rounded px-2.5 py-1.5 font-bold">
                Hub
              </a>
            </Link>
            <button
              onClick={logout}
              className="bg-white/20 hover:bg-rose-500 rounded px-2.5 py-1.5 font-bold transition"
            >
              Logout
            </button>
          </div>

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

        {menuOpen && (
          <div className="md:hidden px-4 pb-3 pt-1 border-t border-white/10 bg-[#1a3c5e]/95">
            <div className="text-[11px] opacity-90 pb-2">
              <span className="bg-white/20 rounded px-2 py-0.5 font-bold uppercase tracking-wider mr-2">
                Admin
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
        <aside className="hidden lg:block w-[210px] bg-[#0f2540] text-white/90 overflow-y-auto">
          {sidebarContent}
        </aside>

        {drawerOpen && (
          <div
            className="lg:hidden fixed inset-0 z-50 bg-black/50"
            onClick={() => setDrawerOpen(false)}
          >
            <aside
              className="absolute left-0 top-0 bottom-0 w-[260px] max-w-[80%] bg-[#0f2540] text-white/90 overflow-y-auto shadow-2xl"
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
              {sidebarContent}
            </aside>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-3 sm:p-5 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
