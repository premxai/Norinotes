"use client";

import { useMemo, useState } from "react";

function extractBrandfetchDomain(url: string): string | null {
  const m = /\/domain\/([a-z0-9.-]+\.[a-z]{2,24})\//i.exec(url);
  return m?.[1]?.toLowerCase() ?? null;
}

function buildLogoCandidates(url: string | null | undefined): Array<{ src: string; isFavicon: boolean }> {
  if (!url) return [];
  const out: Array<{ src: string; isFavicon: boolean }> = [{ src: url, isFavicon: false }];
  if (url.includes("/type/icon")) {
    out.push({ src: url.replace("/type/icon", "/type/symbol"), isFavicon: false });
  }
  const domain = extractBrandfetchDomain(url);
  if (domain) {
    out.push({
      src: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
      isFavicon: true,
    });
  }
  return out;
}

/*
 * A company's logo with a 3-tier fallback chain (Brandfetch icon -> Brandfetch symbol -> high-res Google Favicon ->
 * crisp letter tile). `companyLogoUrl` is loaded directly in a plain <img> (no proxying, no copies). For the favicon
 * fallback, naturalWidth < 32 rejects Google's generic 16x16 globe placeholder so it drops cleanly to the letter tile.
 */
export function CompanyLogo({ name, url, round = false, box: sized }: { name: string; url: string | null | undefined; round?: boolean; box?: string }) {
  const candidates = useMemo(() => buildLogoCandidates(url), [url]);
  const [idx, setIdx] = useState(0);

  const [previousUrl, setPreviousUrl] = useState(url);
  if (previousUrl !== url) {
    setPreviousUrl(url);
    setIdx(0);
  }

  const box = sized ?? (round ? "size-11 rounded-full text-[1.0625rem] tablet:size-12" : "size-9 rounded-[10px] text-base tablet:size-10");
  const current = candidates[idx];

  if (current) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- Brandfetch's terms allow only a plain <img> of their CDN
      <img
        src={current.src}
        alt=""
        width={40}
        height={40}
        loading="lazy"
        decoding="async"
        onError={() => setIdx((n) => n + 1)}
        onLoad={(e) => {
          if (current.isFavicon && e.currentTarget.naturalWidth < 32) {
            setIdx((n) => n + 1);
          }
        }}
        // Logos are drawn for light backgrounds, so their tile stays light in both themes.
        className={`${box} flex-none border-[1.5px] border-line bg-[#fffdf8] object-contain ${round ? "p-2" : "p-1"}`}
      />
    );
  }
  const letter = (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
  return (
    <span aria-hidden="true" className={`${box} grid flex-none place-items-center bg-tint font-semibold text-ink select-none`}>
      {letter}
    </span>
  );
}
