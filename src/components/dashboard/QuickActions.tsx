import { FileSearch, Send, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNavigate } from "react-router-dom";

interface QuickActionsProps {
  onCustomize?: () => void;
}

export function QuickActions({ onCustomize }: QuickActionsProps) {
  const navigate = useNavigate();

  const actions = [
    { icon: FileSearch, label: "Track container", variant: "default" as const, run: () => navigate("/tracking") },
    { icon: Send, label: "Send RFQ", variant: "outline" as const, run: () => navigate("/procurement") },
    { icon: SlidersHorizontal, label: "Customize view", variant: "outline" as const, run: () => onCustomize?.() },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2 xl:justify-end">
      {actions.map((action, index) => (
        <Button
          key={action.label}
          variant={action.variant}
          size="sm"
          className={`gap-2 animate-fade-in ${
            action.variant === "default"
              ? "bg-primary text-primary-foreground hover:bg-primary/90"
              : ""
          }`}
          style={{ animationDelay: `${index * 0.05}s` }}
          onClick={action.run}
        >
          <action.icon className="h-4 w-4" />
          {action.label}
        </Button>
      ))}
    </div>
  );
}
