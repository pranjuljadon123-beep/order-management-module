import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopilotPanel, useCopilotChat } from "@/components/ai/AiAssistant";
import { AiGlobalBridge } from "@/components/ai/AiGlobalBridge";
import { useAuth } from "@/hooks/useAuth";
import { useRateBaseline } from "@/hooks/useProcurementInsights";
import { parseBookingEmail } from "@/lib/procurement/emailIntake";
import { senderAddress } from "@/lib/procurement/intakeAddress";
import { draftEmailReply, pastRatesText } from "@/lib/copilot/emailRfq";
import { COPILOT_EMBED_ALLOWED_ORIGINS, readEmbedEmail, type EmbedEmail } from "@/lib/copilot/embed";
import { defaultCopilotTab, type CopilotTab } from "@/lib/copilot/brief";

/**
 * The Copilot on its own, full height, with no app chrome and no launcher.
 * Our browser extension and email add-in show this page beside the open email
 * and pass that email in with window.postMessage.
 */
const CopilotEmbed = () => {
  const { user, loading } = useAuth();
  const [tab, setTab] = useState<CopilotTab>(defaultCopilotTab);
  const [email, setEmail] = useState<EmbedEmail | null>(null);
  const { baseline } = useRateBaseline();
  // The panel is narrow and sits inside another site: app pages open in a new tab.
  const openPath = useCallback((path: string) => { window.open(path, "_blank", "noopener,noreferrer"); }, []);
  const chat = useCopilotChat(openPath);

  useEffect(() => {
    // Messages are only read from the email clients we embed in, or from this app itself.
    const allowed = [...COPILOT_EMBED_ALLOWED_ORIGINS, window.location.origin];
    const onMessage = (event: MessageEvent) => {
      const next = readEmbedEmail(event.origin, event.data, allowed);
      if (next) { setEmail(next); setTab("chat"); }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const parsed = useMemo(() => (email ? parseBookingEmail(email) : null), [email]);
  const { pushAssistant } = chat;

  const chips = email && parsed ? [
    {
      label: "Create RFQ from this email",
      run: () => pushAssistant("Create RFQ from this email", {
        content: "Here is the RFQ I read from this email. Check it, then create it when you are ready.",
        actions: [],
        emailRfq: { email: { from: senderAddress(email.from), subject: email.subject, body: email.body }, vendorTag: null },
      }),
    },
    {
      label: "Draft a reply",
      run: () => pushAssistant("Draft a reply", {
        content: `Here is a draft reply. Copy it into your email; I have not sent anything.\n\n${draftEmailReply({ from: senderAddress(email.from), subject: email.subject, body: email.body }, parsed)}`,
        actions: [],
      }),
    },
    {
      label: "Past rates for this lane",
      run: () => pushAssistant("Past rates for this lane", { content: pastRatesText(parsed, baseline), actions: [] }),
    },
  ] : [];

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-background p-6 text-center">
        <p className="text-base font-semibold text-foreground">Sign in to use Daistrix Copilot</p>
        <p className="text-sm text-muted-foreground">Your session is shared with the Daistrix app.</p>
        <Button asChild>
          <Link to="/auth" target="_blank" rel="noopener noreferrer">Sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <CopilotPanel
        chat={chat}
        tab={tab}
        onTabChange={setTab}
        variant="embed"
        openPath={openPath}
        banner={email && (
          <div className="border-b border-border bg-muted/30 px-5 py-3">
            <p className="flex items-center gap-1.5 text-xs text-foreground">
              <Mail className="h-3.5 w-3.5 text-primary" />
              <span className="font-medium">Reading this email</span>
              <span className="truncate text-muted-foreground">· from {senderAddress(email.from) || "unknown sender"}</span>
            </p>
            {email.subject && <p className="mt-0.5 truncate text-xs text-muted-foreground">{email.subject}</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {chips.map((c) => (
                <button
                  key={c.label}
                  onClick={() => { setTab("chat"); c.run(); }}
                  className="px-2.5 py-1 rounded-full text-xs border transition-colors bg-background border-border hover:border-accent hover:bg-accent/10"
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        )}
      />
      <AiGlobalBridge />
    </div>
  );
};

export default CopilotEmbed;
