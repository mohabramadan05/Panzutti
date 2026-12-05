/* eslint-disable @next/next/no-img-element -- admin-uploaded artwork of unknown size */
"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, Tag, X } from "lucide-react";
import type { Dictionary, Locale } from "@/lib/i18n";
import type { PromoPopup as Promo } from "@/lib/data";
import { egp } from "@/lib/format";
import { MASCOTS } from "@/lib/brand";
import { cn } from "@/lib/utils";

const DELAY_MS = 1500;
const SEEN_KEY = "panzutti-promo-popup-seen-v1"; // { [promo id]: last shown (ms) }
const AGAIN_AFTER_MS = 24 * 60 * 60 * 1000; // the same code pops up at most once a day
/** Read by the checkout form to pre-fill its promo box. */
export const PROMO_PREFILL_KEY = "panzutti-promo-code-v1";
export const PROMO_PREFILL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Fired by the welcome pop-up when it closes, so the two never stack. */
export const WELCOME_CLOSED_EVENT = "panzutti:welcome-closed";

function readSeen(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** Remember the code so checkout can fill it in. */
function rememberCode(code: string) {
  try {
    localStorage.setItem(PROMO_PREFILL_KEY, JSON.stringify({ code, at: Date.now() }));
  } catch {}
}

/**
 * Home-page pop-up for a promo code the admin flagged "Show as pop-up" (get_promo_popups, v10).
 * Shows the first code not shown in the last 24 h, after the welcome pop-up (if any) is closed.
 */
export function PromoPopup({ locale, promos, t }: { locale: Locale; promos: Promo[]; t: Dictionary["promoPopup"] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [promo, setPromo] = useState<Promo | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!promos.length) return;
    const seen = readSeen();
    const next = promos.find((p) => !seen[p.id] || Date.now() - seen[p.id] > AGAIN_AFTER_MS);
    if (!next) return;

    let timer: number | undefined;
    const show = () => {
      setPromo(next);
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(), [next.id]: Date.now() }));
      } catch {}
    };
    const onWelcomeClosed = () => {
      timer = window.setTimeout(show, 500);
    };
    const first = window.setTimeout(() => {
      // another dialog (the welcome) is open: wait for it to close
      if (document.querySelector("dialog[open]")) window.addEventListener(WELCOME_CLOSED_EVENT, onWelcomeClosed, { once: true });
      else show();
    }, DELAY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(timer);
      window.removeEventListener(WELCOME_CLOSED_EVENT, onWelcomeClosed);
    };
  }, [promos]);

  useEffect(() => {
    const d = ref.current;
    if (promo && d && !d.open) d.showModal();
  }, [promo]);

  const close = () => {
    ref.current?.close();
    setPromo(null);
  };

  const copy = async () => {
    if (!promo) return;
    rememberCode(promo.code);
    try {
      await navigator.clipboard.writeText(promo.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked: the code is on screen and saved for checkout anyway
    }
  };

  if (!promo) return null;

  const ar = locale === "ar";
  const title = (ar ? promo.title_ar || promo.title_en : promo.title_en) || offerLine(promo, locale, t);
  const text = ar ? promo.text_ar || promo.text_en : promo.text_en;
  const image = promo.image_url || MASCOTS.welcome.src;
  const details = [
    offerLine(promo, locale, t),
    promo.min_order_total > 0 && t.minOrder.replace("{amount}", egp(promo.min_order_total, locale)),
    promo.order_type === "delivery" ? t.deliveryOnly : promo.order_type === "pickup" ? t.pickupOnly : null,
    promo.ends_at &&
      t.until.replace(
        "{date}",
        new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "long" }).format(new Date(promo.ends_at)),
      ),
  ].filter(Boolean) as string[];

  return (
    <dialog
      ref={ref}
      onClose={close}
      onClick={(e) => e.target === e.currentTarget && close()}
      aria-labelledby="promo-title"
      className="m-auto w-[min(94vw,760px)] overflow-visible bg-transparent p-0 backdrop:bg-foreground/60 backdrop:backdrop-blur-sm"
    >
      <div className="relative grid max-h-[92dvh] animate-pop-in overflow-y-auto rounded-[2rem] bg-brand-cream shadow-2xl md:grid-cols-[1fr_1.25fr] md:overflow-hidden">
        {/* artwork on a red panel with the yellow sun behind it */}
        <div className="relative flex h-56 items-end justify-center overflow-hidden bg-brand-red md:h-auto md:min-h-[440px]">
          <div aria-hidden className="absolute -bottom-16 h-56 w-56 rounded-full bg-brand-yellow md:bottom-6 md:h-64 md:w-64" />
          <img
            src={image}
            alt=""
            aria-hidden
            draggable={false}
            className="relative h-[92%] w-auto max-w-[90%] animate-slide-in select-none object-contain drop-shadow-xl md:h-auto md:max-h-[400px] md:py-6"
          />
        </div>

        <div className="relative p-6 md:p-9">
          <p className="inline-flex items-center gap-2 rounded-full bg-card px-3 py-1.5 text-xs font-bold uppercase tracking-[0.18em] text-brand-red ring-1 ring-border">
            <Tag className="h-3.5 w-3.5" aria-hidden /> {t.kicker}
          </p>
          <h2 id="promo-title" className="mt-3 text-3xl text-primary md:text-4xl">
            {title}
          </h2>
          {text && <p className="mt-3 whitespace-pre-line text-foreground/80">{text}</p>}

          <ul className="mt-4 flex flex-wrap gap-2 text-xs font-bold text-primary">
            {details.map((d) => (
              <li key={d} className="rounded-full bg-primary/10 px-3 py-1">
                {d}
              </li>
            ))}
          </ul>

          {/* the code, as a ticket */}
          <p className="mt-5 text-sm font-bold text-foreground/70">{t.useCode}</p>
          <div className="mt-1.5 flex items-stretch gap-2">
            <span dir="ltr" className="flex flex-1 items-center justify-center rounded-2xl border-2 border-dashed border-brand-red bg-card px-4 py-3 font-sans text-2xl font-extrabold tracking-[0.2em] text-brand-red">
              {promo.code}
            </span>
            <button
              type="button"
              onClick={copy}
              aria-label={copied ? t.copied : t.copy}
              className={cn(
                "inline-flex items-center gap-2 rounded-2xl px-4 font-extrabold transition",
                copied ? "bg-primary text-primary-foreground" : "bg-card text-primary ring-1 ring-border hover:bg-primary hover:text-primary-foreground",
              )}
            >
              {copied ? <Check className="h-5 w-5" aria-hidden /> : <Copy className="h-5 w-5" aria-hidden />}
              <span className="hidden sm:inline">{copied ? t.copied : t.copy}</span>
            </button>
          </div>
          <p className="mt-2 text-xs text-foreground/60">{t.savedHint}</p>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href={`/${locale}/menu`}
              onClick={() => {
                rememberCode(promo.code);
                close();
              }}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-brand-red px-6 py-3.5 font-extrabold text-brand-cream shadow-lg shadow-brand-red/25 transition hover:-translate-y-0.5 hover:brightness-110"
            >
              {t.orderNow}
            </Link>
            <button type="button" onClick={close} className="text-sm font-bold text-foreground/60 underline-offset-4 hover:text-primary hover:underline">
              {t.later}
            </button>
          </div>
        </div>

        <button
          type="button"
          autoFocus
          onClick={close}
          aria-label={t.close}
          className="absolute end-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-card text-primary shadow ring-1 ring-border transition hover:bg-brand-red hover:text-brand-cream"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
    </dialog>
  );
}

/** "25% off, up to EGP 150 + free delivery" */
function offerLine(p: Promo, locale: Locale, t: Dictionary["promoPopup"]) {
  const off = !p.discount_value
    ? ""
    : p.discount_type === "percent"
      ? t.percentOff.replace("{n}", p.discount_value.toLocaleString(locale === "ar" ? "ar-EG" : "en-EG")) +
        (p.max_discount ? ` (${t.upTo.replace("{amount}", egp(p.max_discount, locale))})` : "")
      : t.amountOff.replace("{amount}", egp(p.discount_value, locale));
  const parts = [off, p.free_delivery ? t.freeDelivery : ""].filter(Boolean);
  const line = parts.join(" + ");
  return line ? line[0].toLocaleUpperCase() + line.slice(1) : t.kicker;
}
