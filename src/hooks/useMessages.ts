import { useCallback, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useLaneWatch } from '@/hooks/useLaneWatch';
import {
  planAlertSync, sortThreads, unreadTotal, type MessageThread, type ThreadMessage,
} from '@/lib/messages/alertSync';

async function rows<T>(table: string): Promise<T[]> {
  const { data, error } = await supabase.from(table).select('*');
  if (error) throw error;
  return (data ?? []) as T[];
}

const THREADS_KEY = ['message-threads'];
const MESSAGES_KEY = ['messages'];

export function useMessageData() {
  const threads = useQuery({ queryKey: THREADS_KEY, queryFn: () => rows<MessageThread>('message_threads') });
  const messages = useQuery({ queryKey: MESSAGES_KEY, queryFn: () => rows<ThreadMessage>('messages') });
  return { threads: threads.data, messages: messages.data, ready: !!threads.data && !!messages.data };
}

// Alerts already copied into a thread during this session, so two screens never copy one twice.
const mirrored = new Set<string>();

/**
 * Copies customer alerts LaneWatch has already sent into that customer's
 * thread. It mirrors what the dispatcher recorded and sends nothing itself.
 */
export function useAlertThreadSync() {
  const qc = useQueryClient();
  const { messages: alerts, shipments, recipients } = useLaneWatch();
  const { threads, messages, ready } = useMessageData();

  useEffect(() => {
    if (!ready || !threads || !messages) return;
    const plan = planAlertSync({ alerts, shipments, recipients, threads, messages });
    const fresh = plan.messages.filter((m) => !mirrored.has(m.id));
    if (fresh.length === 0) return;
    fresh.forEach((m) => mirrored.add(m.id));
    (async () => {
      if (plan.threads.length) await supabase.from('message_threads').insert(plan.threads);
      await supabase.from('messages').insert(fresh);
      for (const threadId of new Set(fresh.map((m) => m.threadId))) {
        const last = fresh.filter((m) => m.threadId === threadId).map((m) => m.createdAt).sort().pop();
        await supabase.from('message_threads').update({ updatedAt: last }).eq('id', threadId);
      }
      qc.invalidateQueries({ queryKey: THREADS_KEY });
      qc.invalidateQueries({ queryKey: MESSAGES_KEY });
    })();
  }, [ready, threads, messages, alerts, shipments, recipients, qc]);
}

/** Unread count for the sidebar. Also keeps LaneWatch alerts mirrored on every screen. */
export function useUnreadMessages(): number {
  useAlertThreadSync();
  const { threads } = useMessageData();
  return useMemo(() => unreadTotal(threads ?? []), [threads]);
}

/** Post a message into a thread, creating the thread when it does not exist yet. */
export function usePostMessage() {
  const qc = useQueryClient();
  return useCallback(async (thread: MessageThread | string, text: string) => {
    const body = text.trim();
    if (!body) return false;
    const now = new Date().toISOString();
    let threadId = typeof thread === 'string' ? thread : thread.id;
    if (typeof thread !== 'string') {
      const { data: existing } = await supabase.from('message_threads').select('*').eq('id', thread.id).maybeSingle();
      if (!existing) {
        const { data: sameRecord } = await supabase.from('message_threads').select('*');
        const match = ((sameRecord ?? []) as MessageThread[]).find(
          (t) => t.kind === thread.kind && t.linked.type === thread.linked.type && t.linked.ref === thread.linked.ref,
        );
        if (match) threadId = match.id;
        else await supabase.from('message_threads').insert({ ...thread, updatedAt: now });
      }
    }
    await supabase.from('messages').insert({ threadId, from: 'us', text: body, createdAt: now, auto: false });
    await supabase.from('message_threads').update({ updatedAt: now, unread: 0 }).eq('id', threadId);
    qc.invalidateQueries({ queryKey: THREADS_KEY });
    qc.invalidateQueries({ queryKey: MESSAGES_KEY });
    return true;
  }, [qc]);
}

export function useMessages() {
  const qc = useQueryClient();
  const { threads, messages, ready } = useMessageData();
  const post = usePostMessage();

  const sorted = useMemo(() => sortThreads(threads ?? []), [threads]);
  const byThread = useMemo(() => {
    const m = new Map<string, ThreadMessage[]>();
    for (const msg of [...(messages ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      m.set(msg.threadId, [...(m.get(msg.threadId) ?? []), msg]);
    }
    return m;
  }, [messages]);

  const markRead = useCallback(async (threadId: string) => {
    await supabase.from('message_threads').update({ unread: 0 }).eq('id', threadId);
    qc.invalidateQueries({ queryKey: THREADS_KEY });
  }, [qc]);

  return { threads: sorted, messagesFor: (id: string) => byThread.get(id) ?? [], send: post, markRead, ready };
}
