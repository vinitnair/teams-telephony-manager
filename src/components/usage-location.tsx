import { Globe2, Loader2 } from 'lucide-react';
import { useUserUsageLocation } from '@/data/hooks';
import { describeUsageLocation } from '@/lib/usage-location';

interface UserUsageLocationProps {
  userId: string | undefined;
}

/** The user's Entra usage location, shown under a user in the assign, edit and unassign dialogs. */
export function UserUsageLocation({ userId }: UserUsageLocationProps) {
  const { data, isLoading, isError } = useUserUsageLocation(userId);
  if (!userId) return null;

  let content: React.ReactNode;
  if (isLoading) {
    content = <Loader2 className="h-3 w-3 animate-spin" aria-label="Loading usage location" />;
  } else if (isError) {
    content = <span>Unavailable</span>;
  } else {
    content = <span className="font-medium text-foreground">{describeUsageLocation(data) ?? 'Not set'}</span>;
  }

  return (
    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="usage-location">
      <Globe2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>Usage location:</span>
      {content}
    </p>
  );
}
