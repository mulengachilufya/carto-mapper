"use client";

import { useEffect } from "react";

export default function CheckoutReturn() {
  useEffect(() => {
    try {
      const id = sessionStorage.getItem("cartomapper:checkout");
      if (id && /^[0-9a-f-]{36}$/i.test(id)) window.location.replace(`/editor/${id}?payment=success`);
    } catch {
      // The account list is still available if session storage has been cleared.
    }
  }, []);
  return <main className="mx-auto max-w-xl p-8">
    <h1 className="display text-2xl font-semibold">Return to your map</h1>
    <p className="mt-3">If your editor does not open, find the map in <a className="underline" href="/account">My maps</a>.</p>
  </main>;
}
