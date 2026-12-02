import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PageHeroProps {
  icon: LucideIcon;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Optional right-aligned content such as filters, badges or actions. */
  actions?: ReactNode;
  className?: string;
}

/**
 * Shared page banner. Gives every screen a consistent, branded header with a
 * gradient icon tile, soft decorative accents and an optional actions slot.
 */
export function PageHero({ icon: Icon, title, subtitle, actions, className }: PageHeroProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] as const }}
      className={cn('brand-hero relative overflow-hidden p-5 md:p-6', className)}
    >
      {/* Decorative theme accents */}
      <div className="pointer-events-none absolute inset-0 cap-pattern opacity-60" />
      <div className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-primary/10 blur-3xl" />
      <div className="pointer-events-none absolute right-28 top-4 h-24 w-24 rounded-full bg-chart-2/10 blur-3xl" />

      <div className="relative flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4 sm:flex-1 sm:basis-[32rem]">
          <span className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-chart-2 text-primary-foreground shadow-lg shadow-primary/25 ring-1 ring-white/25">
            <Icon className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-2xl sm:text-3xl font-bold tracking-tight leading-tight">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-1 text-sm text-muted-foreground truncate">{subtitle}</p>
            )}
          </div>
        </div>

        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>

      {/* Bottom brand accent line */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-gradient-to-r from-primary via-chart-2 to-transparent" />
    </motion.div>
  );
}
