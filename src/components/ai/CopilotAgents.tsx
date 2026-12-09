import { Switch } from "@/components/ui/switch";
import { useCopilot, useAgentSwitches } from "@/hooks/useCopilot";

export function CopilotAgents() {
  const { agents } = useCopilot();
  const { state, toggle } = useAgentSwitches();

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Agents watch and prepare. They never send, award or dispute anything without you.
      </p>
      {agents.map((a) => (
        <div key={a.id} className="flex items-start justify-between gap-4 rounded-lg border border-border bg-card p-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">{a.name}</p>
            <p className="text-xs text-muted-foreground">{a.does}</p>
            <p className="mt-2 text-xs text-foreground">
              <span className="text-muted-foreground">Last run: </span>
              {state[a.id] ? a.summary : "Paused"}
            </p>
          </div>
          <Switch
            checked={state[a.id]}
            onCheckedChange={(on) => toggle(a.id, on)}
            aria-label={a.name}
          />
        </div>
      ))}
    </div>
  );
}
