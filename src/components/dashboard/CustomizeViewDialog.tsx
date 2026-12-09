import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CT_CARDS, type CtCardId, type CtLayout } from "@/lib/controlTower";

interface CustomizeViewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  layout: CtLayout;
  onToggle: (id: CtCardId, visible: boolean) => void;
  onReset: () => void;
}

export function CustomizeViewDialog({ open, onOpenChange, layout, onToggle, onReset }: CustomizeViewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Customize view</DialogTitle>
          <DialogDescription>
            Choose the cards you want on your Control Tower. Your choices are saved for you on this device.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          {CT_CARDS.map((card) => (
            <label key={card.id} className="flex cursor-pointer items-center gap-3 text-sm text-foreground">
              <Checkbox
                checked={layout[card.id]}
                onCheckedChange={(checked) => onToggle(card.id, checked === true)}
              />
              {card.label}
            </label>
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onReset}>
            Reset to default
          </Button>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
