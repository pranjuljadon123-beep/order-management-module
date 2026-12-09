import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SAMPLE_BOOKING_EMAIL } from "@/lib/procurement/emailIntake";
import { useEmailIntake, useProcurementSettings } from "@/hooks/useProcurementInsights";

interface SimulateEmailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SimulateEmailDialog({ open, onOpenChange }: SimulateEmailDialogProps) {
  const { intakeAddress } = useProcurementSettings();
  const { receive } = useEmailIntake();
  const [email, setEmail] = useState({ ...SAMPLE_BOOKING_EMAIL });
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      await receive(email);
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Simulate incoming email</DialogTitle>
          <DialogDescription>
            Stands in for a real email arriving at <span className="font-mono">{intakeAddress}</span>.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sim-from">From</Label>
            <Input id="sim-from" value={email.from} onChange={(e) => setEmail({ ...email, from: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sim-subject">Subject</Label>
            <Input id="sim-subject" value={email.subject} onChange={(e) => setEmail({ ...email, subject: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sim-body">Body</Label>
            <Textarea id="sim-body" rows={6} value={email.body} onChange={(e) => setEmail({ ...email, body: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setEmail({ ...SAMPLE_BOOKING_EMAIL })}>Reset sample</Button>
          <Button onClick={send} disabled={sending}>{sending ? "Receiving..." : "Receive email"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
