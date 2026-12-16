import { Link } from "@tanstack/react-router";
import { ChevronRight, type LucideIcon } from "lucide-react";

type Props = {
  icon: LucideIcon;
  title: string;
  text: string;
  to: string;
};

export function ManagementTile({ to, icon: Icon, title, text }: Props) {
  return (
    <Link to={to} className="snoop-settings-card">
      <span className="snoop-settings-icon">
        <Icon aria-hidden="true" />
      </span>
      <div>
        <div className="snoop-settings-title">{title}</div>
        <p className="snoop-settings-desc">{text}</p>
      </div>
      <ChevronRight className="snoop-settings-chevron" aria-hidden="true" />
    </Link>
  );
}
