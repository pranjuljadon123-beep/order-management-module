import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { parseBaselineCsv, baselineSummary, formatMonth, type BaselineRow } from "@/lib/procurement/baseline";
import { formatUsd } from "@/lib/procurement/savings";
import { useRateBaseline } from "@/hooks/useProcurementInsights";

interface BaselineUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BaselineUploadDialog({ open, onOpenChange }: BaselineUploadDialogProps) {
  const { replace } = useRateBaseline();
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<{ rows: BaselineRow[]; errors: Array<{ row: number; message: string }> } | null>(null);
  const [saving, setSaving] = useState(false);

  const close = (next: boolean) => {
    if (!next) { setParsed(null); setFileName(""); }
    onOpenChange(next);
  };

  const onFile = async (file?: File) => {
    if (!file) return;
    setFileName(file.name);
    setParsed(parseBaselineCsv(await file.text()));
  };

  const save = async () => {
    if (!parsed || parsed.rows.length === 0) return;
    setSaving(true);
    try {
      await replace(parsed.rows);
      const summary = baselineSummary(parsed.rows);
      toast.success(`Baseline updated: ${summary.containers} containers across ${summary.lanes} lanes`);
      close(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Upload past shipments</DialogTitle>
          <DialogDescription>
            A CSV of what you paid before. Savings are measured against these rates and nothing else. Uploading replaces the current baseline.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" className="gap-2" onClick={() => inputRef.current?.click()}>
              <Upload className="h-4 w-4" />
              Choose CSV
            </Button>
            <span className="text-sm text-muted-foreground">{fileName || "No file chosen"}</span>
            <input ref={inputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            month, origin, destination, equipment, containers, rate_per_container, currency
          </p>

          {parsed && (
            <>
              <p className="text-sm text-foreground">
                {parsed.rows.length} row{parsed.rows.length === 1 ? "" : "s"} ready
                {parsed.errors.length > 0 && (
                  <span className="text-destructive"> · {parsed.errors.length} with errors, skipped</span>
                )}
              </p>

              {parsed.errors.length > 0 && (
                <ul className="max-h-24 space-y-1 overflow-auto rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                  {parsed.errors.map((e) => (
                    <li key={`${e.row}-${e.message}`}>Row {e.row}: {e.message}</li>
                  ))}
                </ul>
              )}

              {parsed.rows.length > 0 && (
                <div className="max-h-56 overflow-auto rounded-lg border bg-card">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Month</TableHead>
                        <TableHead>Lane</TableHead>
                        <TableHead>Equipment</TableHead>
                        <TableHead className="text-right">Containers</TableHead>
                        <TableHead className="text-right">Rate</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {parsed.rows.slice(0, 50).map((r, i) => (
                        <TableRow key={`${r.month}-${r.origin}-${r.destination}-${r.equipment}-${i}`}>
                          <TableCell className="whitespace-nowrap">{formatMonth(r.month)}</TableCell>
                          <TableCell>{r.origin} → {r.destination}</TableCell>
                          <TableCell>{r.equipment}</TableCell>
                          <TableCell className="text-right tabular-nums">{r.containers}</TableCell>
                          <TableCell className="text-right tabular-nums">{r.currency === "USD" ? formatUsd(r.rate_per_container) : `${r.currency} ${r.rate_per_container}`}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
          <Button onClick={save} disabled={!parsed || parsed.rows.length === 0 || saving}>
            {saving ? "Saving..." : "Replace baseline"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
