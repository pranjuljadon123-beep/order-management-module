import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { CT_LAYOUT_KEY, defaultLayout, readLayout, writeLayout, type CtCardId, type CtLayout } from '@/lib/controlTower';

const read = (userId: string): CtLayout => {
  try { return readLayout(localStorage.getItem(CT_LAYOUT_KEY), userId); } catch { return defaultLayout(); }
};

/** Which Control Tower cards this user wants to see. Saved per user. */
export function useControlTowerLayout() {
  const { user } = useAuth();
  const userId = user?.id ?? 'anonymous';
  const [layout, setLayout] = useState<CtLayout>(() => read(userId));

  useEffect(() => { setLayout(read(userId)); }, [userId]);

  const save = useCallback((next: CtLayout) => {
    setLayout(next);
    try { localStorage.setItem(CT_LAYOUT_KEY, writeLayout(localStorage.getItem(CT_LAYOUT_KEY), userId, next)); } catch { /* storage unavailable */ }
  }, [userId]);

  const toggle = useCallback((id: CtCardId, visible: boolean) => save({ ...layout, [id]: visible }), [layout, save]);
  const reset = useCallback(() => save(defaultLayout()), [save]);

  return { layout, toggle, reset };
}
