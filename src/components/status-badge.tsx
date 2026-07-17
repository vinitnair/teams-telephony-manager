import { Clock, CheckCircle2, XCircle, Loader2, UserCheck, CircleCheck, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type StatusPreset = { icon: LucideIcon; className: string; spin?: boolean };

const STATUS_PRESETS: Record<string, StatusPreset> = {
  initiated: { icon: Clock, className: 'bg-blue-500/15 text-blue-600 border-blue-500/30' },
  processing: { icon: Loader2, className: 'bg-amber-500/15 text-amber-600 border-amber-500/30', spin: true },
  completed: { icon: CheckCircle2, className: 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30' },
  assigned: { icon: UserCheck, className: 'bg-blue-500/15 text-blue-600 border-blue-500/30' },
  failed: { icon: XCircle, className: 'bg-red-500/15 text-red-600 border-red-500/30' },
  available: { icon: CircleCheck, className: 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30' },
};

const DEFAULT_PRESET: StatusPreset = {
  icon: Clock,
  className: 'bg-slate-500/15 text-slate-600 border-slate-500/30',
};

function toStatusLabel(status: string): string {
  const s = status.trim();
  if (!s) return 'Unknown';
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/**
 * Uniform status badge — same icon, text casing and width everywhere it is used.
 */
export function StatusBadge({ status, className }: { status?: string | null; className?: string }) {
  const key = (status ?? '').trim().toLowerCase();
  const preset = STATUS_PRESETS[key] ?? DEFAULT_PRESET;
  const Icon = preset.icon;
  return (
    <Badge className={cn('w-28 justify-center', preset.className, className)}>
      <Icon className={cn('h-3 w-3 mr-1 shrink-0', preset.spin && 'animate-spin')} />
      <span className="truncate">{toStatusLabel(status ?? '')}</span>
    </Badge>
  );
}
