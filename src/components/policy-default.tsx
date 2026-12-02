interface PolicyDefaultProps {
  /** True when the number is assigned and its policy details have finished loading. */
  show: boolean;
}

/** What Teams admin center calls "Global (Org-wide default)": no policy is set directly, so the default applies. */
export function PolicyDefault({ show }: PolicyDefaultProps) {
  if (!show) return <span className="text-muted-foreground text-xs">—</span>;
  return (
    <span
      className="text-muted-foreground text-xs italic"
      title="No policy is assigned directly, so the organisation-wide (Global) default applies. Teams admin center shows the same."
    >
      Global (default)
    </span>
  );
}
