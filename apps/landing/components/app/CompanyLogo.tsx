"use client";

import { useMemo, useState } from "react";

const domainOf = (url: string) => /\/domain\/([a-z0-9.-]+\.[a-z]{2,24})\//i.exec(url)?.[1]?.toLowerCase() ?? null;

/** Where to look, in order: the company's icon, its symbol, then the icon of its website. */
function sources(url: string | null | undefined): { src: string; favicon?: true }[] {
  if (!url) return [];
  const domain = domainOf(url);
  return [
    { src: url },
    ...(url.includes("/type/icon") ? [{ src: url.replace("/type/icon", "/type/symbol") }] : []),
    ...(domain ? [{ src: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`, favicon: true as const }] : []),
  ];
}

/** Five quiet colors for the letter tiles, all dark enough for white. The same company always has the same one. */
const TINTS = ["#35472a", "#a84740", "#86540a", "#4f6b5a", "#6b5b7b"];
const tint = (name: string) => TINTS[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];

/**
 * A company's logo, or its first letter. The letter is there from the start and the logo covers it once it has loaded,
 * so nothing moves and a missing or broken logo is never an empty box. `box` sets the size.
 */
export function CompanyLogo({ name, url, box }: { name: string; url: string | null | undefined; box: string }) {
  const list = useMemo(() => sources(url), [url]);
  const [at, setAt] = useState({ url, i: 0, ready: false });
  if (at.url !== url) setAt({ url, i: 0, ready: false });
  const next = () => setAt((s) => ({ ...s, i: s.i + 1, ready: false }));
  const current = list[at.i];
  const letter = (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
  return (
    <span aria-hidden="true" className={`${box} relative grid flex-none place-items-center overflow-hidden font-semibold select-none ${at.ready && current ? "logo-tile" : "text-[#fff]"}`} style={at.ready && current ? undefined : { background: tint(name) }}>
      {letter}
      {current && (
        // eslint-disable-next-line @next/next/no-img-element -- Brandfetch's terms allow only a plain <img> of their CDN
        <img
          key={current.src}
          src={current.src}
          alt=""
          width={40}
          height={40}
          loading="lazy"
          decoding="async"
          onError={next}
          // Google answers with a 16 px globe when it knows nothing: the letter says more.
          onLoad={(e) => (current.favicon && e.currentTarget.naturalWidth < 32 ? next() : setAt((s) => ({ ...s, ready: true })))}
          className={`absolute inset-0 size-full object-contain p-1.5 ${at.ready ? "" : "opacity-0"}`}
        />
      )}
    </span>
  );
}
