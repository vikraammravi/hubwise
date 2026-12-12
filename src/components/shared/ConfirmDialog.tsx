"use client";

import { ReactNode, useId, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "./Spinner";

// Reusable "are you sure?" dialog. Wrap any trigger; supply an onConfirm.
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "danger",
  onConfirm,
  open:controlledOpen,
  onOpenChange,
  confirmText,
}: {
  trigger?: ReactNode;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
  /** Receives the typed confirmation text, when confirmText asks for one. */
  onConfirm: (typed: string) => Promise<void> | void;
  open?:boolean;
  onOpenChange?:(open:boolean)=>void;
  /** For actions that cannot be undone: the confirm button waits until this is typed (spacing and case ignored). */
  confirmText?: string;
}) {
  const [internalOpen,setInternalOpen]=useState(false);
  const descriptionId=useId();
  const typedId=useId();
  const [typed,setTyped]=useState("");
  const normal=(value:string)=>value.trim().replace(/\s+/g," ").toLowerCase();
  const typedOk=!confirmText||normal(typed)===normal(confirmText);
  const open=controlledOpen??internalOpen;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Closing clears what was typed and any earlier failure, so a reopened dialog starts fresh.
  function setOpen(value:boolean){if(controlledOpen===undefined)setInternalOpen(value);if(!value){setTyped("");setError(null);}onOpenChange?.(value);}

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(typed);
      setOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to complete this action.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={value=>{if(!busy)setOpen(value);}}>
      {trigger&&<DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent aria-describedby={description?descriptionId:undefined} showCloseButton={!busy} className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription id={descriptionId}>{description}</DialogDescription>}
        </DialogHeader>
        {confirmText && <div className="space-y-1.5">
          <label htmlFor={typedId} className="text-sm">Type <span className="font-semibold">{confirmText}</span> to confirm</label>
          <Input id={typedId} value={typed} onChange={event=>setTyped(event.target.value)} autoComplete="off" disabled={busy} />
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
            disabled={busy}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === "danger" ? "destructive" : "default"}
            onClick={handleConfirm}
            disabled={busy||!typedOk}
          >
            {busy && <Spinner size="xs" />}
            {busy ? "Working…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
