import { NavLink, Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import {
  LayoutDashboard,
  DollarSign,
  Globe,
  MessageSquare,
  Settings,
  ChevronLeft,
  ChevronRight,
  ShoppingCart,
} from "lucide-react";
import daistrixLogo from "@/assets/daistrix-logo.svg";
import { useUnreadMessages } from "@/hooks/useMessages";

const navItems = [
  { icon: LayoutDashboard, label: "Control Tower", path: "/" },
  { icon: Globe, label: "LaneWatch", path: "/tracking" },
  { icon: ShoppingCart, label: "Procurement", path: "/procurement" },
  { icon: DollarSign, label: "Invoices", path: "/invoices" },
  { icon: MessageSquare, label: "Messages", path: "/messages" },
];

interface SidebarProps {
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

export function Sidebar({ collapsed, onCollapsedChange }: SidebarProps) {
  const unreadMessages = useUnreadMessages();

  return (
    <aside
      className={cn(
        "fixed left-0 top-0 z-40 h-screen bg-sidebar transition-all duration-300",
        collapsed ? "w-20" : "w-64"
      )}
    >
      <div className="flex h-full flex-col">
        {/* Logo */}
        <div className="flex h-16 items-center justify-between border-b border-sidebar-border px-4">
          {!collapsed && (
            <Link to="/" aria-label="Go to Control Tower" className="flex items-center gap-2 rounded-md transition-opacity hover:opacity-80">
              <img src={daistrixLogo} alt="Daistrix" className="h-9 w-auto" />
              <span className="text-lg font-bold text-sidebar-accent-foreground">
                Daistrix
              </span>
            </Link>
          )}
          {collapsed && (
            <Link to="/" aria-label="Go to Control Tower" className="mx-auto transition-opacity hover:opacity-80">
              <img src={daistrixLogo} alt="Daistrix" className="h-9 w-auto" />
            </Link>
          )}
          <button
            onClick={() => onCollapsedChange(!collapsed)}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md text-sidebar-foreground transition-colors hover:bg-sidebar-accent",
              collapsed && "absolute -right-3 top-6 bg-sidebar border border-sidebar-border"
            )}
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                cn("nav-item", isActive && "active", collapsed && "justify-center px-2")
              }
            >
              <span className="relative shrink-0">
                <item.icon className="h-5 w-5" />
                {collapsed && item.path === "/messages" && unreadMessages > 0 && (
                  <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-destructive" />
                )}
              </span>
              {!collapsed && <span>{item.label}</span>}
              {!collapsed && item.path === "/messages" && unreadMessages > 0 && (
                <span
                  aria-label={`${unreadMessages} unread messages`}
                  className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[10px] font-medium text-destructive-foreground"
                >
                  {unreadMessages}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Settings */}
        <div className="border-t border-sidebar-border p-3">
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              cn("nav-item", isActive && "active", collapsed && "justify-center px-2")
            }
          >
            <Settings className="h-5 w-5 shrink-0" />
            {!collapsed && <span>Settings</span>}
          </NavLink>
        </div>
      </div>
    </aside>
  );
}
