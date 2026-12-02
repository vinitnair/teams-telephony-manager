import { useEffect } from 'react';
import { Outlet, Link, useLocation } from 'react-router';
import { motion } from 'motion/react';
import {
  LayoutDashboard,
  Phone,
  History,
  Headset,
  User,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Toaster } from '@/components/ui/sonner';
import { useUser, useUserPhoto } from '@/hooks/use-user';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { getAvatarDataUri, getInitials } from '@/lib/avatar';
import appLogo from '@/assets/app-logo.svg';

const APP_VERSION = __APP_VERSION__;

const navItems = [
  { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { path: '/users', label: 'Phone Number Management', icon: Phone },
  { path: '/history', label: 'Assignment History', icon: History },
];

export default function Layout() {
  const location = useLocation();
  const { data: user } = useUser();
  const { data: photoUrl } = useUserPhoto();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen bg-background">
      {/* Fixed Sidebar - Not Collapsible */}
      <aside className="fixed left-0 top-0 z-40 h-screen w-56 xl:w-64 border-r border-sidebar-border bg-sidebar flex flex-col">
        {/* Brand header */}
        <div className="px-5 pt-5 pb-4 border-b border-sidebar-border/70">
          <div className="flex items-center justify-center mb-5">
            <img
              src={appLogo}
              alt="Contoso"
              className="h-7 w-auto"
            />
          </div>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#c084fc] to-[#7c3aed] shadow-md ring-1 ring-white/10">
              <Headset className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-sidebar-foreground tracking-tight leading-tight truncate">
                Telephony<span className="text-[#0F6CBD]">Manager</span>
              </h1>
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-4 overflow-y-auto">
          <p className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/40">
            Main Menu
          </p>
          <div className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;

              return (
                <Link key={item.path} to={item.path}>
                  <motion.div
                    whileHover={{ x: 2 }}
                    whileTap={{ scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                    className={cn(
                      'sidebar-nav-item flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors relative group',
                      isActive
                        ? 'sidebar-nav-item-active bg-sidebar-accent text-sidebar-primary'
                        : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'
                    )}
                  >
                    {isActive && (
                      <motion.div
                        layoutId="activeNav"
                        className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-sidebar-primary rounded-r-full"
                        transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                      />
                    )}
                    <span
                      className={cn(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
                        isActive
                          ? 'bg-sidebar-primary/15 text-sidebar-primary'
                          : 'bg-sidebar-accent/40 text-sidebar-foreground/70 group-hover:text-sidebar-foreground'
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-medium leading-tight">
                      {item.label}
                    </span>
                  </motion.div>
                </Link>
              );
            })}
          </div>
        </nav>

        {/* User Profile & Version */}
        <div className="p-3 border-t border-sidebar-border/70 space-y-2">
          {/* User Profile */}
          <div className="flex items-center gap-3 p-2.5 rounded-xl bg-sidebar-accent/30 border border-sidebar-border/40">
            <Avatar className="h-9 w-9 border border-sidebar-border">
              {photoUrl || user?.fullName ? (
                <AvatarImage
                  src={photoUrl || getAvatarDataUri(user?.fullName)}
                  alt={user?.fullName || 'User'}
                />
              ) : null}
              <AvatarFallback className="bg-sidebar-primary text-sidebar-primary-foreground text-xs font-medium">
                {user ? getInitials(user.fullName) : <User className="h-4 w-4" />}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-sidebar-foreground truncate">
                {user?.fullName || 'Loading...'}
              </p>
              <p className="text-xs text-sidebar-foreground/55 truncate">
                {user?.userPrincipalName || ''}
              </p>
            </div>
          </div>

          {/* App Version */}
          <div className="flex items-center justify-between px-2.5 text-[11px] text-sidebar-foreground/45">
            <span>Version</span>
            <span className="font-mono">{APP_VERSION}</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 ml-56 xl:ml-64">
        <div className="gradient-mesh cap-pattern min-h-screen brand-shell">
          <div className="mx-auto w-full max-w-[1760px] 2xl:max-w-[2200px]">
            <Outlet />
          </div>
        </div>
      </main>

      <Toaster richColors />
    </div>
  );
}
