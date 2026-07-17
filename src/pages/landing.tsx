import { Link } from 'react-router';
import {
  Headset,
  ArrowRight,
  Phone,
  ShieldCheck,
  Globe2,
  Sparkles,
} from 'lucide-react';
import { useUser, useUserPhoto } from '@/hooks/use-user';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { getAvatarDataUri, getInitials } from '@/lib/avatar';
import appLogo from '@/assets/app-logo-white.svg';
import heroBg from '@/assets/hero-bg.svg';

const features = [
  {
    icon: Phone,
    title: 'Number Lifecycle',
    description: 'Assign, reassign, and release phone numbers across your tenant in a few clicks.',
  },
  {
    icon: ShieldCheck,
    title: 'Policy Governance',
    description: 'Apply calling, dial plan, and voice routing policies with full audit history.',
  },
  {
    icon: Globe2,
    title: 'Global Coverage',
    description: 'Monitor inventory by country and location with real-time utilization insights.',
  },
];

export default function LandingPage() {
  const { data: user } = useUser();
  const { data: photoUrl } = useUserPhoto();

  const firstName = user?.fullName?.trim().split(/\s+/)[0] ?? '';

  return (
    <div className="h-screen relative overflow-hidden">
      {/* Full-screen Background Image */}
      <div
        className="absolute inset-0 bg-cover bg-center bg-no-repeat scale-105"
        style={{
          backgroundImage: `url('${heroBg}')`,
        }}
      />
      {/* Branded gradient overlay for depth + readability */}
      <div className="absolute inset-0 bg-gradient-to-br from-[#2b0b3f]/92 via-[#5b1a8f]/72 to-[#c026d3]/50" />
      <div className="absolute inset-0 bg-black/30" />

      {/* Content */}
      <div className="relative z-10 h-full flex flex-col">
        {/* Header */}
        <header className="px-6 sm:px-10 py-4 [@media(min-height:800px)]:py-6">
          <div className="max-w-[88rem] mx-auto flex items-center justify-between gap-4">
            {/* Brand - Top Left */}
            <div className="flex items-center gap-3">
              <img
                src={appLogo}
                alt="Contoso"
                className="h-9 sm:h-11 w-auto"
              />
              <div className="hidden sm:block h-8 w-px bg-white/25" />
              <div className="hidden sm:flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#c084fc] to-[#7c3aed] shadow-md ring-1 ring-white/10">
                  <Headset className="h-4 w-4 text-white" />
                </span>
                <span className="text-base font-bold text-white tracking-tight">
                  Telephony<span className="text-[#e879f9]">Manager</span>
                </span>
              </div>
            </div>
            {/* User Profile - Top Right */}
            {user && (
              <div className="flex items-center gap-3">
                <span className="text-sm text-white/90 font-medium hidden sm:block">{user.fullName}</span>
                <Avatar className="h-10 w-10 border-2 border-white/30">
                  <AvatarImage src={photoUrl || getAvatarDataUri(user.fullName)} alt={user.fullName} />
                  <AvatarFallback className="bg-primary/80 text-primary-foreground text-sm font-semibold">
                    {getInitials(user.fullName)}
                  </AvatarFallback>
                </Avatar>
              </div>
            )}
          </div>
        </header>

        {/* Hero Content */}
        <main className="flex-1 min-h-0 flex flex-col justify-center px-6 sm:px-10 py-4 [@media(min-height:800px)]:py-8 overflow-y-auto">
          <div className="max-w-[88rem] mx-auto w-full">
            <div className="max-w-3xl">
              {/* Eyebrow */}
              <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-medium text-white/90 backdrop-blur-sm">
                <Sparkles className="h-3.5 w-3.5 text-[#f0abfc]" />
                Microsoft Teams · Telephony Operations
              </div>

              {firstName && (
                <p className="mt-4 text-base sm:text-lg font-medium text-[#f0abfc]">
                  Welcome back, {firstName}
                </p>
              )}

              <h1 className="mt-2 text-[clamp(1.875rem,4.5vw,3.75rem)] font-bold leading-[1.05] tracking-tight text-white">
                Telephony management,
                <br />
                <span className="bg-gradient-to-r from-[#f5d0fe] to-[#d8b4fe] bg-clip-text text-transparent">
                  simplified and unified.
                </span>
              </h1>

              <p className="mt-4 [@media(min-height:800px)]:mt-6 text-base sm:text-lg text-white/75 leading-relaxed max-w-xl">
                Manage phone number assignments, deploy calling policies, and monitor
                your Microsoft Teams voice estate, all from one streamlined console.
              </p>

              <div className="mt-6 [@media(min-height:800px)]:mt-9 flex flex-wrap items-center gap-3">
                <Link
                  to="/dashboard"
                  className="group inline-flex items-center gap-2 px-7 py-3 [@media(min-height:800px)]:py-3.5 rounded-full bg-primary text-primary-foreground font-semibold text-base shadow-lg shadow-primary/25 hover:bg-primary/90 transition-all"
                >
                  Open Dashboard
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
                <Link
                  to="/users"
                  className="inline-flex items-center gap-2 px-7 py-3 [@media(min-height:800px)]:py-3.5 rounded-full border border-white/25 bg-white/5 text-white font-semibold text-base backdrop-blur-sm hover:bg-white/10 transition-colors"
                >
                  Manage Numbers
                </Link>
              </div>
            </div>

            {/* Feature highlights */}
            <div className="mt-8 [@media(min-height:800px)]:mt-12 [@media(min-height:1000px)]:mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 max-w-5xl">
              {features.map((feature) => {
                const Icon = feature.icon;
                return (
                  <div
                    key={feature.title}
                    className="rounded-2xl border border-white/15 bg-white/8 p-4 [@media(min-height:800px)]:p-5 backdrop-blur-md transition-colors hover:bg-white/12"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#c084fc] to-[#7c3aed] shadow-md ring-1 ring-white/10">
                      <Icon className="h-5 w-5 text-white" />
                    </span>
                    <h3 className="mt-4 text-base font-semibold text-white">{feature.title}</h3>
                    <p className="mt-1.5 text-sm text-white/65 leading-relaxed">{feature.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </main>

        {/* Footer */}
        <footer className="px-6 sm:px-10 py-3 [@media(min-height:800px)]:py-5">
          <div className="max-w-[88rem] mx-auto flex items-center justify-between text-xs text-white/50">
            <span>© {new Date().getFullYear()} Contoso. Community sample.</span>
            <span className="font-mono">v{__APP_VERSION__}</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

