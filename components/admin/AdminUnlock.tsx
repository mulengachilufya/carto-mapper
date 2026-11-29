"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";

export function AdminVerification() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function requestLink() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/validate", { method: "POST" });
      const result = await res.json();
      setMessage(res.ok ? "Open the verification link in your inbox in this browser." : result.error);
    } catch {
      setMessage("The verification email could not be sent.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="space-y-3">
    <p className="text-muted">Verify your inbox to access the account list and approve download requests.</p>
    <Button onClick={requestLink} disabled={busy}>{busy ? "Sending…" : "Email me an admin sign-in link"}</Button>
    {message && <p role="status" className="text-sm text-muted">{message}</p>}
  </div>;
}

export function ApproveExport({ mapId }: { mapId: string }) {
  const router = useRouter();
  const [order, setOrder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/exports/${mapId}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderReference: order }),
      });
      const result = await res.json();
      if (res.ok) router.refresh();
      else setError(result.error);
    } catch {
      setError("The approval could not be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return <form onSubmit={approve} className="space-y-2">
    <label className="block text-sm font-medium">
      Selar order or transaction ID
      <input value={order} onChange={(event) => setOrder(event.target.value)} required maxLength={200}
        className="mt-1 block w-full rounded-md border border-line bg-paper px-3 py-2" />
    </label>
    <Button type="submit" size="sm" disabled={busy || !order.trim()}>{busy ? "Approving…" : "Approve download"}</Button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </form>;
}

export function RefreshPending() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
