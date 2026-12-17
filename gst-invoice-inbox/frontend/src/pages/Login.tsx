import { useState, type MouseEvent } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { User, login } from "../api";
import {
  AvatarFanOut,
  BrandLogo,
  ThemeWipeButton,
  type FanOutAvatarItem,
  type ThemeMode,
} from "../components/ui";

interface LoginProps {
  onLoggedIn: (user: User) => void;
  onBackToHome: () => void;
  theme: ThemeMode;
  onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void;
}

const STAFF_ROLE_AVATARS: FanOutAvatarItem[] = [
  {
    id: "admin",
    initials: "AD",
    label: "Firm Admin",
    shortLabel: "Admin",
    sublabel: "5 tabs",
    color: "#C6CBF9",
  },
  {
    id: "reviewer",
    initials: "RV",
    label: "GST Reviewer",
    shortLabel: "Reviewer",
    sublabel: "5 tabs",
    color: "#B8F2C2",
  },
  {
    id: "uploader",
    initials: "UP",
    label: "Document Uploader",
    shortLabel: "Uploader",
    sublabel: "2 tabs",
    color: "#FEF3C7",
  },
];

const DEV_ACCOUNTS: Array<{ role: "admin" | "reviewer" | "uploader"; email: string; pass: string }> = [
  { role: "admin", email: "admin@cafirm.local", pass: "Admin@123" },
  { role: "reviewer", email: "reviewer@cafirm.local", pass: "Reviewer@123" },
  { role: "uploader", email: "uploader@cafirm.local", pass: "Uploader@123" },
];

export function Login({ onLoggedIn, onBackToHome, theme, onToggleTheme }: LoginProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [selectedRole, setSelectedRole] = useState<string>("admin");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRoleSelect = (roleId: string) => {
    setSelectedRole(roleId);
    setError(null);
    if (import.meta.env.DEV) {
      const acct = DEV_ACCOUNTS.find((a) => a.role === roleId);
      if (acct) {
        setEmail(acct.email);
        setPassword(acct.pass);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const user = await login(email, password);
      onLoggedIn(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setLoading(false);
    }
  };

  const activeMeta =
    STAFF_ROLE_AVATARS.find((r) => r.id === selectedRole) ?? STAFF_ROLE_AVATARS[0];

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[#ECECF3] p-4 sm:p-8">
      <div className="grid w-full max-w-[980px] overflow-hidden rounded-[30px] border border-[#EAEAF4] bg-white shadow-[0_24px_70px_rgba(20,19,26,0.09)] md:grid-cols-12">
        {/* Left Obsidian Brand & Staff Role Panel */}
        <aside className="keep-obsidian flex flex-col justify-between bg-[#14131A] p-8 text-white sm:p-10 md:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-3">
              <BrandLogo variant="dark" showSubtitle />
              <ThemeWipeButton theme={theme} onToggle={onToggleTheme} />
            </div>

            <div className="mt-7 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-[#B8F2C2]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>CA Practice Workspace</span>
            </div>

            <h1 className="mt-4 text-3xl font-extrabold leading-[1.12] tracking-tight text-white">
              GST Purchase Register, Verified.
            </h1>
            <p className="mt-3 text-xs leading-relaxed text-[#A0A0AF]">
              Sign in with your practice staff account to ingest supplier PDFs, validate Indian
              GST rules, and export TallyPrime XML registers.
            </p>
          </div>

          <div className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-3.5 text-[11px] leading-relaxed text-[#A0A0AF]">
            Staff access is managed by your firm administrator using HttpOnly session cookies.
          </div>
        </aside>

        {/* Right Crisp White Form Panel */}
        <div className="flex flex-col justify-center bg-white p-8 sm:p-10 md:col-span-7 lg:p-12">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6C6C82] transition hover:text-[#14131A] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Home</span>
            </button>
            <span className="rounded-full bg-[#DCE0FF]/55 px-3 py-1 text-[11px] font-bold text-[#272B7A]">
              RBAC Active
            </span>
          </div>

          <div className="mt-6">
            <h2 className="text-2xl font-extrabold tracking-tight text-[#14131A]">
              Sign in to Workspace
            </h2>
            <p className="mt-1 text-xs text-[#6C6C82]">
              Currently selected:{" "}
              <strong className="font-bold text-[#14131A]">{activeMeta.label}</strong> (
              {activeMeta.sublabel})
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="block text-xs font-bold text-[#14131A]">
                Staff Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="staff@cafirm.local"
                className="w-full rounded-full border border-[#EAEAF4] bg-[#F7F7FC] px-4 py-3 text-sm font-medium text-[#14131A] transition focus:border-[#5F66F2] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-xs font-bold text-[#14131A]">
                Password
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-full border border-[#EAEAF4] bg-[#F7F7FC] py-3 pr-11 pl-4 text-sm font-medium text-[#14131A] transition focus:border-[#5F66F2] focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute top-1/2 right-3.5 -translate-y-1/2 rounded-full p-1 text-[#6C6C82] hover:text-[#14131A] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-[#DC4C4C]/30 bg-[#FEE2E2] px-4 py-2.5 text-xs font-semibold text-[#C93737]"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#14131A] py-3.5 text-sm font-bold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              <span>{loading ? "Signing in..." : "Sign In"}</span>
              {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          {/* Practice Staff Role Fan-Out */}
          <div className="mt-6 rounded-2xl border border-[#EAEAF4] bg-[#F7F7FC] p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#6C6C82]">
                Practice Staff Role
              </span>
              <span className="rounded-full bg-[#DCE0FF]/55 px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#272B7A]">
                {selectedRole}
              </span>
            </div>
            <AvatarFanOut
              items={STAFF_ROLE_AVATARS}
              activeId={selectedRole}
              onSelect={handleRoleSelect}
              size={40}
              alwaysOpen
              hintText={
                import.meta.env.DEV
                  ? "Dev mode: click role avatar to quick-fill"
                  : "Enter staff password above to authenticate"
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
