import Link from "next/link";
import { SectionHeading } from "./SectionHeading";

const INCLUDED = [
  ["Every style", "Editorial, night, dot-matrix, atlas, classic and minimal"],
  ["Every geography", "World, continents, countries, provinces, districts, points"],
  ["Print-ready files", "Vector PDF at A4 or Letter, SVG for designers. No watermark"],
  ["The AI cartographer", "Reads your data and reports, explains every design decision"],
  ["Changes in plain words", "“Make it green”, “use natural breaks”, “drop the north arrow”"],
  ["Your maps, kept", "Saved to your account to open and download any time"],
];

export function Free() {
  return (
    <section id="free" className="atlas-grain bg-atlas-paper py-24 lg:py-32">
      <div className="mx-auto grid max-w-7xl items-start gap-14 px-5 lg:grid-cols-[1.1fr_0.9fr] lg:px-8">
        <div>
          <SectionHeading
            eyebrow="Pricing"
            title={
              <>
                Create and edit for free.
              </>
            }
            sub="Maps should be for everyone who needs one: the analyst, the marketer, the health officer, the teacher, the student with a thesis due. Make a free account and you have the whole studio."
          />
          <dl className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {INCLUDED.map(([k, v]) => (
              <div key={k} className="border-t border-atlas-rule pt-4">
                <dt className="font-medium text-atlas-ink">{k}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-atlas-ink-2">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="plate lg:mt-6">
          <div className="p-8">
            <p className="font-medium text-atlas-leather">High-resolution exports</p>
            <p className="display mt-3 text-6xl font-semibold text-atlas-ink">$3.99
              <span className="ml-2 text-2xl font-normal text-atlas-ink-2">USD per map</span>
            </p>
            <p className="mt-6 leading-relaxed text-atlas-ink-2">
              Get watermark-free PDF, PNG, JPEG and SVG files for one map. Future edits and re-downloads for that map are included.
            </p>
            <Link
              href="/signup"
              className="mt-7 inline-flex h-12 w-full items-center justify-center rounded-full bg-atlas-forest text-[15px] font-semibold text-atlas-paper transition-colors hover:bg-atlas-moss"
            >
              Create your free account
            </Link>
            <p className="mt-3 text-center text-xs text-atlas-ink-2/80">Thirty seconds. No card, no trial.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
