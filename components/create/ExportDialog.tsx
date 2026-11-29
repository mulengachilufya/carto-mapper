"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";

export function ExportDialog({ mapId, returningFromPayment, children, onClose }: {
  mapId: string;
  returningFromPayment?: boolean;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<"checking" | "paid" | "unpaid" | "waiting" | "error">("checking");
  const [checkout, setCheckout] = useState<{ url: string; reference: string } | null>(null);
  const [checkoutAvailable, setCheckoutAvailable] = useState(false);
  const [receiptMode, setReceiptMode] = useState(false);
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const downloaded = useRef(false);
  const download = `/api/maps/${mapId}/export`;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const poll = async (remaining: number) => {
      try {
        const response = await fetch(`/api/maps/${mapId}/payment${returningFromPayment || attempt ? "?verify=1" : ""}`, { cache: "no-store" });
        if (!active) return;
        if (!response.ok) {
          if (remaining) timer = window.setTimeout(() => void poll(remaining - 1), 1500);
          else setStatus("error");
          return;
        }
        const result = await response.json() as { isPaid: boolean; checkoutAvailable: boolean; receiptMode: boolean };
        if (!active) return;
        setCheckoutAvailable(result.checkoutAvailable);
        setReceiptMode(result.receiptMode);
        if (result.isPaid) {
          setStatus("paid");
          if (returningFromPayment && !downloaded.current) {
            downloaded.current = true;
            const url = new URL(window.location.href);
            url.searchParams.delete("payment");
            window.history.replaceState(null, "", url);
            const anchor = document.createElement("a");
            anchor.href = download;
            anchor.click();
          }
        } else if (remaining) {
          timer = window.setTimeout(() => void poll(remaining - 1), 1500);
        } else setStatus(returningFromPayment || attempt ? "waiting" : "unpaid");
      } catch {
        if (!active) return;
        if (remaining) timer = window.setTimeout(() => void poll(remaining - 1), 1500);
        else setStatus("error");
      }
    };
    void poll(returningFromPayment || attempt ? 12 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [attempt, download, mapId, returningFromPayment]);

  function rememberCheckout() {
    try { sessionStorage.setItem("cartomapper:checkout", mapId); } catch { /* My maps remains available. */ }
  }

  async function prepareCheckout() {
    setStarting(true);
    try {
      const response = await fetch(`/api/maps/${mapId}/payment`, { method: "POST" });
      if (!response.ok) throw new Error("Could not start checkout");
      const result = await response.json();
      if (result.isPaid) window.location.assign(download);
      else if (result.receiptEmail) {
        rememberCheckout();
        window.location.assign(result.url);
      } else setCheckout({ url: result.url, reference: result.reference });
    } catch {
      setStatus("error");
    } finally {
      setStarting(false);
    }
  }

  return (
    <dialog ref={dialog} onCancel={onClose} onClose={onClose} aria-labelledby="map-export-title"
      className="m-auto max-h-[90dvh] w-[min(94vw,720px)] overflow-auto rounded-xl border border-line bg-paper p-5 text-ink backdrop:bg-black/40 sm:p-7">
      <div className="flex items-center justify-between gap-3">
        <h2 id="map-export-title" className="display text-2xl font-semibold">Preview / Export</h2>
        <Button variant="ghost" onClick={onClose}>Close</Button>
      </div>
      <div className="my-4 overflow-hidden rounded-lg border border-line">{children}</div>
      <p className="text-sm text-muted">Includes unlimited edits &amp; re-downloads for this map.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {status === "paid" ? <Button href={download}>Download PDF &amp; SVG</Button> : (
          <Button onClick={prepareCheckout} disabled={!checkoutAvailable || status !== "unpaid" || starting || Boolean(checkout)}>
            {starting ? "Opening checkout…" : "Download High-Res Vector (PDF & SVG) — $2"}
          </Button>
        )}
        {(status === "waiting" || status === "error" || (status === "unpaid" && checkoutAvailable)) && (
          <Button variant="secondary" onClick={() => { setStatus("checking"); setAttempt((value) => value + 1); }}>{status === "unpaid" ? "I’ve already paid" : "Check payment again"}</Button>
        )}
      </div>
      {checkout && (
        <div className="mt-4 space-y-3 rounded-lg border border-line p-4">
          <p className="text-sm">Enter this reference in the CartoMapper Reference field at Selar checkout.</p>
          <p className="break-all select-all text-sm font-semibold">{checkout.reference}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => navigator.clipboard.writeText(checkout.reference).then(() => setCopied(true)).catch(() => {})}>
              {copied ? "Copied" : "Copy reference"}
            </Button>
            <Button onClick={() => {
              rememberCheckout();
              window.location.assign(checkout.url);
            }}>Continue to Selar</Button>
          </div>
        </div>
      )}
      {status !== "paid" && <p role="status" className="mt-3 text-sm text-muted">
        {status === "checking" ? (returningFromPayment ? "Verifying your payment…" : "Checking export access…")
          : status === "waiting" ? "Your payment is still waiting for verification. You can check again without paying a second time."
            : status === "error" ? "Payment status is temporarily unavailable." : checkoutAvailable ? receiptMode ? "Keep the prefilled receipt address at Selar checkout so we can match this purchase to your map." : "One purchase unlocks this map." : "Checkout is currently unavailable."}
      </p>}
    </dialog>
  );
}
