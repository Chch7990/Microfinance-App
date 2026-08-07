import { useState } from "react";
import { useLocation } from "wouter";
import { Logo, Shell } from "../components/Logo";
import { saveSession, type SessionUser } from "../lib/session";

type ManagedUser = { uid: string; name: string; email: string; branch: string };

export default function LoginPage() {
  const [, navigate] = useLocation();
  const [tab, setTab] = useState<"user" | "admin">("user");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [step, setStep] = useState<"login" | "change-password">("login");
  const [msg, setMsg] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingUser, setPendingUser] = useState<{
    user: ManagedUser;
    token?: string;
  } | null>(null);

  function resetFlow() {
    setStep("login");
    setPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setMsg(null);
    setPendingUser(null);
  }

  function switchTab(next: "user" | "admin") {
    if (next === tab) return;
    setTab(next);
    resetFlow();
  }

  function completeLogin(u: ManagedUser, token?: string) {
    const user: SessionUser = {
      uid: u.uid,
      name: u.name,
      email: u.email,
      branch: u.branch,
      role: tab,
      ...(token ? { token } : {}),
    };
    saveSession(user);
    navigate("/", { replace: true });
  }

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const em = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setMsg({ kind: "err", text: "Please enter a valid email address" });
      return;
    }
    if (!password) {
      setMsg({ kind: "err", text: "Please enter your password" });
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: em, password, role: tab }),
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        setMsg({ kind: "err", text: j.error || "Login failed" });
        return;
      }

      const u = j.user as ManagedUser;
      if (j.mustChangePassword) {
        setPendingUser({ user: u, token: j.token });
        setStep("change-password");
        setMsg({ kind: "info", text: "First-time login — please set a new password to continue." });
      } else {
        completeLogin(u, j.token);
      }
    } catch {
      setMsg({ kind: "err", text: "Network error. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (newPassword.length < 4) {
      setMsg({ kind: "err", text: "New password must be at least 4 characters" });
      return;
    }
    if (newPassword !== confirmPassword) {
      setMsg({ kind: "err", text: "Passwords do not match" });
      return;
    }
    if (!pendingUser) return;
    setBusy(true);
    try {
      const em = email.trim().toLowerCase();
      const r = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: em, currentPassword: password, newPassword, role: tab }),
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        setMsg({ kind: "err", text: j.error || "Failed to update password" });
        return;
      }
      completeLogin(pendingUser.user, pendingUser.token);
    } catch {
      setMsg({ kind: "err", text: "Network error. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-[440px] bg-white rounded-2xl shadow-2xl overflow-hidden">
          <div className="bg-gradient-to-br from-[#1a3c5e] to-[#2563a8] text-white px-7 py-7 text-center">
            <div className="flex justify-center mb-3">
              <Logo size={64} />
            </div>
            <h1 className="text-xl font-extrabold tracking-tight">IL Digital Portal</h1>
            <p className="text-xs opacity-85 mt-1">Unified access to PD &amp; LUC apps</p>
          </div>

          <div className="grid grid-cols-2 border-b border-slate-200">
            <button
              onClick={() => switchTab("user")}
              className={`py-3 text-sm font-bold transition ${
                tab === "user"
                  ? "bg-white text-[#1a3c5e] border-b-2 border-[#1a3c5e]"
                  : "bg-slate-50 text-slate-500 hover:bg-slate-100"
              }`}
            >
              👤 User Login
            </button>
            <button
              onClick={() => switchTab("admin")}
              className={`py-3 text-sm font-bold transition ${
                tab === "admin"
                  ? "bg-white text-[#1a3c5e] border-b-2 border-[#1a3c5e]"
                  : "bg-slate-50 text-slate-500 hover:bg-slate-100"
              }`}
            >
              ⚙️ Admin Login
            </button>
          </div>

          <div className="p-7">
            {step === "login" ? (
              <form onSubmit={login} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 tracking-wide mb-1.5">
                    {tab === "admin" ? "Admin Email" : "Your Registered Email"}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoFocus
                    placeholder={tab === "admin" ? "admin@example.com" : "you@example.com"}
                    className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563a8]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 tracking-wide mb-1.5">
                    Password
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563a8]"
                  />
                </div>
                {msg && <Msg msg={msg} />}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-lg bg-[#1a3c5e] text-white text-sm font-bold hover:bg-[#15324f] transition disabled:opacity-60"
                >
                  {busy ? "Signing in…" : "Sign In"}
                </button>
                <div className="text-[11px] text-slate-500 text-center pt-2 border-t border-slate-100">
                  {tab === "admin"
                    ? "First-time login? Use the default password given by IT."
                    : "Only accounts registered by an admin can sign in. First-time login uses the default password given by your admin."}
                </div>
              </form>
            ) : (
              <form onSubmit={changePassword} className="space-y-4">
                <div className="text-xs text-slate-600">
                  Signed in as <strong className="text-slate-800">{email}</strong>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 tracking-wide mb-1.5">
                    New Password
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoFocus
                    placeholder="New password"
                    className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563a8]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 tracking-wide mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                    className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563a8]"
                  />
                </div>
                {msg && <Msg msg={msg} />}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-lg bg-[#1a3c5e] text-white text-sm font-bold hover:bg-[#15324f] transition disabled:opacity-60"
                >
                  {busy ? "Updating…" : "Update Password & Continue"}
                </button>
                <button
                  type="button"
                  onClick={() => resetFlow()}
                  className="w-full text-xs text-slate-500 hover:text-slate-800 underline"
                >
                  ← Back to login
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}

function Msg({ msg }: { msg: { kind: "ok" | "err" | "info"; text: string } }) {
  return (
    <div
      className={`text-xs px-3 py-2 rounded-lg border ${
        msg.kind === "err"
          ? "bg-rose-50 border-rose-200 text-rose-700"
          : msg.kind === "ok"
          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
          : "bg-blue-50 border-blue-200 text-blue-800"
      }`}
    >
      {msg.text}
    </div>
  );
}
