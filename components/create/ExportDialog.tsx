"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { EXPORT_PRICE } from "@/lib/export/price";

type Status = "checking" | "unpaid" | "waiting" | "paid" | "error";
type Payment = { isPaid?: boolean; pending?: boolean; started?: boolean; enabled?: boolean; receiptMode?: boolean; url?: string };

export function ExportDialog({ mapId, returningFromPayment, children, onClose }: {
  mapId: string;
  returningFromPayment?: boolean;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<Status>("checking");
  const [started, setStarted] = useState(false);
  const [receiptMode, setReceiptMode] = useState(false);
  const [working, setWorking] = useState(false);
  const [dpi, setDpi] = useState("300");
  const [attempt, setAttempt] = useState(0);
  const downloaded = useRef(false);
  const returnSubmitted = useRef(false);
  const payment = `/api/maps/${mapId}/payment`;
  const download = `/api/maps/${mapId}/export`;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let pending = false;
    let automated = false;
    let lastVerify = 0;
    const poll = async () => {
      try {
        // Check Postgres quickly for manual approval. Check the receipt service less often.
        const verify = automated && Date.now() - lastVerify > 5000;
        if (verify) lastVerify = Date.now();
        const response = await fetch(payment + (verify ? "?verify=1" : ""), { cache: "no-store" });
        if (!response.ok) throw new Error();
        const result = await response.json() as Payment;
        if (!active) return;
        automated = Boolean(result.enabled);
        setReceiptMode(Boolean(result.receiptMode));
        setStarted(Boolean(result.started || result.pending));
        if (result.isPaid) {
          setStatus("paid");
          if ((returningFromPayment || pending || attempt > 0) && !downloaded.current) {
            downloaded.current = true;
            const url = new URL(window.location.href);
            url.searchParams.delete("payment");
            window.history.replaceState(null, "", url);
            const anchor = document.createElement("a");
            anchor.href = download;
            anchor.click();
          }
          return;
        }
        pending = Boolean(result.pending);
        if (returningFromPayment && result.started && !pending && !returnSubmitted.current) {
          returnSubmitted.current = true;
          const sent = await fetch(payment, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "request" }),
          });
          if (!sent.ok) {
            returnSubmitted.current = false;
            throw new Error();
          }
          pending = true;
        }
        if (!active) return;
        setStatus(pending ? "waiting" : "unpaid");
        if (pending) timer = window.setTimeout(() => void poll(), 1000);
      } catch {
        if (!active) return;
        if (pending) timer = window.setTimeout(() => void poll(), 2000);
        else setStatus("error");
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [attempt, download, payment, returningFromPayment]);

  async function act(action: "checkout" | "request") {
    setWorking(true);
    try {
      const response = await fetch(payment, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      if (!response.ok) throw new Error();
      const result = await response.json() as Payment;
      if (result.isPaid) window.location.assign(download);
      else if (result.url) {
        try { sessionStorage.setItem("cartomapper:checkout", mapId); } catch { /* My maps remains available. */ }
        window.location.assign(result.url);
      } else {
        setStatus("waiting");
        setAttempt((value) => value + 1);
      }
    } catch {
      setStatus("error");
    } finally {
      setWorking(false);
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
        {status === "paid" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button href={`${download}?format=pdf`}>PDF</Button>
              <Button variant="secondary" href={`${download}?format=svg`}>SVG</Button>
              <Button variant="ghost" href={download}>PDF &amp; SVG ZIP</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-sm text-muted">
                Image resolution
                <select value={dpi} onChange={(event) => setDpi(event.target.value)}
                  className="ml-2 rounded-md border border-line bg-paper px-2 py-2 text-ink">
                  <option value="300">300 DPI</option>
                  <option value="150">150 DPI</option>
                </select>
              </label>
              <Button variant="secondary" href={`${download}?format=png&dpi=${dpi}`}>PNG</Button>
              <Button variant="secondary" href={`${download}?format=jpeg&dpi=${dpi}`}>JPEG</Button>
            </div>
          </div>
        ) : status === "unpaid" && (
          <>
            <Button onClick={() => act("checkout")} disabled={working}>
              Unlock PDF, SVG, PNG &amp; JPEG for {EXPORT_PRICE}
            </Button>
            {started && <Button variant="secondary" onClick={() => act("request")} disabled={working}>I’ve paid</Button>}
          </>
        )}
        {status === "error" && (
          <Button variant="secondary" onClick={() => { setStatus("checking"); setAttempt((value) => value + 1); }}>Check again</Button>
        )}
      </div>
      {status !== "paid" && <p role="status" className="mt-3 text-sm text-muted">
        {status === "checking" ? (returningFromPayment ? "Verifying your payment…" : "Checking export access…")
          : status === "waiting" ? "Waiting for payment approval. Your download will start here when approved. You can also come back from My maps."
            : status === "error" ? "Payment status is temporarily unavailable."
              : receiptMode ? "Keep the prefilled receipt address at checkout so we can match the purchase to this map."
                : "Use your account email at Selar checkout. Return here and choose I’ve paid to request approval."}
      </p>}
    </dialog>
  );
}
