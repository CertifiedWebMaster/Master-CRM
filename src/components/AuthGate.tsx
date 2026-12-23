import { PhoneCall, MessageSquare, ShieldCheck, Users } from 'lucide-react';
import { OmniScene3D } from './OmniScene3D';

interface AuthGateProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export function AuthGate({ onSignIn, isSigningIn, notice }: AuthGateProps) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#020504] text-[#eefbf4] flex items-center justify-center p-6">
      <img
        src="/src/assets/images/omnireach_obsidian_grid_1798033642501.jpg"
        alt=""
        referrerPolicy="no-referrer"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#020504]/85 via-[#030a07]/75 to-[#020504]/92" />

      <div className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch omni-perspective">
        {/* Left: Futuristic 3D Brand Showcase */}
        <div className="lg:col-span-7 omni-surface-3d rounded-3xl p-8 md:p-10 flex flex-col justify-between overflow-hidden relative">
          <div className="relative z-10">
            <div className="text-sm font-medium text-[#00e887] tracking-wide">
              OmniReach Communications OS
            </div>
            <h1 className="mt-4 text-4xl md:text-5xl font-semibold tracking-tight text-[#eefbf4] leading-[1.08]">
              One customer. One conversation. Every channel.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-[#98b4a6]">
              Run your sales pipelines, three-line power dialer, mass SMS/MMS campaigns, internal Google Chat team spaces, and AI intelligence inside a single isolated workspace.
            </p>
          </div>

          <div className="relative my-6 h-56 w-full">
            <OmniScene3D mode="lattice" active />
          </div>

          <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-emerald-500/15 pt-5 text-xs text-[#98b4a6]">
            <div className="flex items-center gap-2">
              <PhoneCall className="h-4 w-4 text-[#00e887] shrink-0" />
              <span>3-Line Dialer</span>
            </div>
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#00e887] shrink-0" />
              <span>Unified SMS/MMS</span>
            </div>
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#00e887] shrink-0" />
              <span>Google Chat Teams</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#00e887] shrink-0" />
              <span>Tenant Isolated</span>
            </div>
          </div>
        </div>

        {/* Right: Official-Style Google Sign-In Gate */}
        <div className="lg:col-span-5 omni-surface-3d rounded-3xl p-8 md:p-10 flex flex-col justify-center">
          <h2 className="text-2xl font-semibold text-[#eefbf4]">Sign in to OmniReach</h2>
          <p className="mt-3 text-sm leading-relaxed text-[#98b4a6]">
            Connect your Google account to access your private CRM database in Cloud Firestore and link your team’s Google Chat spaces, messages, and memberships with your permission.
          </p>

          <button
            type="button"
            onClick={onSignIn}
            disabled={isSigningIn}
            className="mt-8 w-full flex items-center justify-center gap-3 rounded-xl bg-white px-5 py-3.5 text-sm font-semibold text-[#1f1f1f] shadow-[0_6px_0_#9ca3af,0_14px_30px_-10px_rgba(0,232,135,0.3)] hover:bg-neutral-100 active:translate-y-0.5 transition-all cursor-pointer disabled:opacity-60"
          >
            <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            <span>{isSigningIn ? 'Connecting Google Account...' : 'Sign in with Google'}</span>
          </button>

          {notice && (
            <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-200">
              {notice}
            </div>
          )}

          <div className="mt-8 border-t border-emerald-500/15 pt-5 space-y-2 text-xs text-[#79998a]">
            <p>OAuth access tokens stay strictly in memory for your active session.</p>
            <p>Google Chat features require a Business or Enterprise Google Workspace account.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
