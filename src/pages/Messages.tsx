import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Search, Send, Sparkles, Pencil, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { AppLayout } from "@/components/layout/AppLayout";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useMessages } from "@/hooks/useMessages";
import { useWorkspaceRecords } from "@/hooks/useWorkspaceRecords";
import { filterThreads, threadTime, type MessageThread, type ThreadKind } from "@/lib/messages/alertSync";
import { suggestReply, type ReplyActionKind } from "@/lib/messages/suggestReply";
import { displayHandle } from "@/lib/lanewatch/trackingBridge";
import { formatDate, formatWindow } from "@/lib/lanewatch/exposure";
import { formatUsd } from "@/lib/procurement/savings";

const KINDS: Array<{ value: "all" | ThreadKind; label: string }> = [
  { value: "all", label: "All" },
  { value: "vendor", label: "Vendors" },
  { value: "customer", label: "Customers" },
  { value: "team", label: "Team" },
];

const Messages = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { threads, messagesFor, send, markRead } = useMessages();
  const { containerContext, rfqContext, invoiceContext } = useWorkspaceRecords();
  const [composer, setComposer] = useState("");

  const kind = (KINDS.find((k) => k.value === params.get("kind"))?.value ?? "all") as "all" | ThreadKind;
  const query = params.get("q") ?? "";
  const setParam = (key: string, value: string | null) =>
    setParams((prev) => { if (value) prev.set(key, value); else prev.delete(key); return prev; }, { replace: true });

  const previews = useMemo(() => {
    const out: Record<string, string> = {};
    for (const t of threads) out[t.id] = messagesFor(t.id).slice(-1)[0]?.text.split("\n")[0] ?? "";
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, messagesFor]);

  const visible = useMemo(() => filterThreads(threads, kind, query, previews), [threads, kind, query, previews]);
  const active = threads.find((t) => t.id === params.get("thread")) ?? visible[0] ?? null;
  const activeId = active?.id;
  const activeUnread = active?.unread ?? 0;

  useEffect(() => {
    if (activeId && activeUnread > 0) markRead(activeId);
  }, [activeId, activeUnread, markRead]);

  // A draft belongs to the thread it was written in.
  useEffect(() => { setComposer(""); }, [activeId]);

  const thread = active;
  const messages = thread ? messagesFor(thread.id) : [];
  const context = useMemo(() => {
    if (!thread) return {};
    if (thread.linked.type === "container") return { container: containerContext(thread.linked.ref) };
    if (thread.linked.type === "rfq") return { rfq: rfqContext(thread.linked.ref) };
    return { invoice: invoiceContext(thread.linked.ref) };
  }, [thread, containerContext, rfqContext, invoiceContext]);
  const suggestion = useMemo(() => (thread ? suggestReply(thread, messages, context) : null), [thread, messages, context]);

  const recordPath = (t: MessageThread) => {
    if (t.linked.type === "container") return "/tracking?filter=lanewatch-risk";
    if (t.linked.type === "rfq") return `/procurement?rfq=${encodeURIComponent(context.rfq?.id ?? "")}`;
    return `/invoices?invoice=${encodeURIComponent(t.linked.ref)}`;
  };

  const runAction = (action: ReplyActionKind) => {
    if (!thread) return;
    if (action === "air_quote") navigate("/procurement?create=1");
    else navigate(recordPath(thread));
  };

  const sendText = async (text: string) => {
    if (!thread || !text.trim()) return;
    const ok = await send(thread.id, text);
    if (ok) {
      setComposer("");
      toast.success(`Message sent to ${thread.title}`);
    }
  };

  const status = context.container?.status ?? null;

  return (
    <AppLayout>
      <div className="-m-6 flex h-[calc(100vh-4rem)]">
        {/* Threads */}
        <div className="flex w-80 flex-shrink-0 flex-col border-r border-border bg-card">
          <div className="space-y-3 border-b border-border p-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setParam("q", e.target.value || null)}
                placeholder="Search messages"
                aria-label="Search messages"
                className="pl-9"
              />
            </div>
            <Tabs value={kind} onValueChange={(v) => setParam("kind", v === "all" ? null : v)}>
              <TabsList className="grid w-full grid-cols-4">
                {KINDS.map((k) => (
                  <TabsTrigger key={k.value} value={k.value} className="px-1 text-xs">{k.label}</TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
          <div className="flex-1 overflow-y-auto" role="list" aria-label="Conversations">
            {visible.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">No conversations match.</p>
            )}
            {visible.map((t) => {
              const isActive = t.id === thread?.id;
              const unread = t.unread > 0 && !isActive;
              return (
                <button
                  key={t.id}
                  role="listitem"
                  onClick={() => setParam("thread", t.id)}
                  className={cn(
                    "block w-full border-b border-l-2 border-b-border border-l-transparent px-4 py-3 text-left transition-colors hover:bg-muted/50",
                    isActive && "border-l-primary bg-primary/5",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("truncate text-sm text-foreground", unread ? "font-semibold" : "font-medium")}>{t.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{threadTime(t.updatedAt)}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <Badge variant="outline" className="shrink-0 text-[10px] font-medium">{t.linked.ref}</Badge>
                    <span className="truncate text-xs text-muted-foreground">{t.channel}</span>
                    {unread && <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                  </div>
                  <p className={cn("mt-1 truncate text-xs", unread ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {previews[t.id]}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Conversation */}
        <div className="flex min-w-0 flex-1 flex-col bg-muted/30">
          {!thread ? (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Select a conversation</div>
          ) : (
            <>
              <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-3">
                <div className="min-w-0">
                  <h1 className="truncate text-base font-semibold text-foreground">{thread.title}</h1>
                  <p className="text-xs text-muted-foreground">
                    {thread.channel}{thread.subject ? ` · ${thread.subject}` : ""}
                  </p>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="text-xs">{thread.linked.ref}</Badge>
                  {status === "ACT_NOW" && (
                    <Badge className="whitespace-nowrap bg-destructive text-xs font-bold uppercase text-destructive-foreground">Act now · Confirmed</Badge>
                  )}
                  {status === "WATCH" && (
                    <Badge className="whitespace-nowrap bg-warning text-xs font-bold uppercase text-warning-foreground">Watch · Unconfirmed</Badge>
                  )}
                </div>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {messages.map((m) => (
                  <div key={m.id} className={cn("flex", m.from === "us" ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[75%] rounded-lg px-3 py-2 text-sm",
                        m.from === "us" ? "bg-primary/10 text-foreground" : "border border-border bg-card text-foreground",
                      )}
                    >
                      {m.auto && (
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-primary">Automatic LaneWatch alert</p>
                      )}
                      <p className="whitespace-pre-line break-words">{m.text}</p>
                      <p className="mt-1 text-right text-[11px] text-muted-foreground">{threadTime(m.createdAt)}</p>
                    </div>
                  </div>
                ))}

                {suggestion && (
                  <div className="rounded-lg border border-dashed border-primary bg-card p-3">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                      <Sparkles className="h-3.5 w-3.5" />
                      Daistrix AI suggested reply
                    </p>
                    <p className="mt-2 whitespace-pre-line text-sm text-foreground">{suggestion.draft}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" className="gap-1.5" onClick={() => sendText(suggestion.draft)}>
                        <Send className="h-3.5 w-3.5" /> Send
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setComposer(suggestion.draft)}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => runAction(suggestion.action.kind)}>
                        {suggestion.action.label}
                      </Button>
                    </div>
                    <p className="mt-2 text-[11px] text-muted-foreground">Nothing is sent until you press Send.</p>
                  </div>
                )}
              </div>

              <form
                className="flex flex-shrink-0 items-center gap-2 border-t border-border bg-background p-3"
                onSubmit={(e) => { e.preventDefault(); sendText(composer); }}
              >
                <Input
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  placeholder={`Message ${thread.title}`}
                  aria-label="Write a message"
                />
                <Button type="submit" className="gap-1.5" disabled={!composer.trim()}>
                  <Send className="h-4 w-4" /> Send
                </Button>
              </form>
            </>
          )}
        </div>

        {/* Linked record */}
        {thread && (
          <div className="hidden w-72 flex-shrink-0 space-y-4 overflow-y-auto border-l border-border bg-card p-4 lg:block">
            <div className="rounded-lg border border-border p-4">
              <p className="text-xs text-muted-foreground">Linked to</p>
              <p className="text-sm font-semibold text-foreground">{thread.linked.ref}</p>
              <dl className="mt-3 space-y-2 text-xs">
                {thread.linked.type === "container" && (context.container ? (
                  <>
                    <Row label="Lane" value={`${context.container.origin} → ${context.container.destination}`} />
                    <Row
                      label="Revised ETA"
                      value={context.container.revisedFrom ? `${formatWindow(context.container.revisedFrom, context.container.revisedTo)} (est.)` : formatDate(context.container.plannedArrival)}
                      tone={context.container.status === "ACT_NOW" ? "text-destructive" : undefined}
                    />
                    <Row label="Cargo value" value={context.container.cargoValueText ?? "Not declared"} />
                    <Row label="POs" value={context.container.poNumbers.join(", ") || "Not linked"} />
                  </>
                ) : <Row label="Container" value="Not tracked in LaneWatch" />)}
                {thread.linked.type === "rfq" && (context.rfq ? (
                  <>
                    <Row label="Lane" value={`${context.rfq.lane} · ${context.rfq.containers} × ${context.rfq.equipment}`} />
                    <Row label="Bids" value={String(context.rfq.bids)} />
                    <Row label="Deadline" value={context.rfq.deadline ? formatDate(context.rfq.deadline) : "Not set"} />
                    {context.rfq.awardedTo && <Row label="Awarded to" value={`${context.rfq.awardedTo} · ${formatUsd(context.rfq.awardedRate ?? 0)}`} />}
                  </>
                ) : <Row label="RFQ" value="Not found" />)}
                {thread.linked.type === "invoice" && (context.invoice ? (
                  <>
                    <Row label="Vendor" value={context.invoice.vendor} />
                    <Row label="Amount" value={formatUsd(context.invoice.amount)} />
                    <Row
                      label="Difference"
                      value={context.invoice.difference > 0 ? `Overcharged by ${formatUsd(context.invoice.difference)}` : context.invoice.difference < 0 ? `Undercharged by ${formatUsd(-context.invoice.difference)}` : "No difference"}
                      tone={context.invoice.difference > 0 ? "text-destructive" : undefined}
                    />
                    <Row label="Checked against" value={context.invoice.basis} />
                  </>
                ) : <Row label="Invoice" value="Not found" />)}
              </dl>
              <Button asChild variant="outline" size="sm" className="mt-4 w-full gap-1.5">
                <Link to={recordPath(thread)}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  {thread.linked.type === "container" ? "Open in LaneWatch" : thread.linked.type === "rfq" ? "Open RFQ" : "Open invoice"}
                </Link>
              </Button>
            </div>

            <div className="rounded-lg border border-border p-4">
              <p className="text-sm font-semibold text-foreground">People</p>
              <ul className="mt-3 space-y-3">
                {thread.participants.map((p) => (
                  <li key={p.name} className="text-xs">
                    <p className="font-medium text-foreground">{p.name}</p>
                    {p.role && <p className="text-muted-foreground">{p.role}</p>}
                    {p.handle && <p className="font-mono text-muted-foreground">{displayHandle(p.handle)}</p>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
};

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("text-right font-medium text-foreground", tone)}>{value}</dd>
    </div>
  );
}

export default Messages;
