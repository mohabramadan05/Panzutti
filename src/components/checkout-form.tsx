"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Banknote, Clock, Loader2, MapPin, Smartphone, Star, Tag, X } from "lucide-react";
import { OrderTypeToggle, TotalsRows, useCartSummary } from "./cart-view";
import { ReservationPicker } from "./reservation-picker";
import { PROMO_PREFILL_KEY, PROMO_PREFILL_MAX_AGE_MS } from "./promo-popup";
import { LocationPicker, geocodeAddress, mapsLink, type LatLng } from "./location-picker";
import type { Branch } from "@/lib/data";
import { openStatus } from "@/lib/data";
import type { Catalog } from "@/lib/catalog";
import type { Dictionary, Locale } from "@/lib/i18n";
import { isPickValid, slotToDate } from "@/lib/reservation";
import { toOrderItems } from "@/lib/cart";
import { saveLastOrder, type PlacedOrder } from "@/lib/last-order";
import { supabase } from "@/lib/supabase";
import { egp, normalizePhone, timeLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

const CUSTOMER_KEY = "panzutti-customer-v1"; // remembered details so returning guests don't retype them
type Customer = { name: string; phone: string; email: string; address: string; addressNotes: string };
type Field = keyof Customer;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * get_loyalty() (v7 SQL). Points belong to the phone number; redeem_value is piasters per redeem_points.
 * 1 point is earned for every earn_amount piasters of food after discounts.
 */
type Loyalty = { enabled: boolean; points: number; earn_amount?: number; redeem_points: number; redeem_value: number };

/** Same rule as place_order: whole blocks of redeem_points, never more than what is left to pay. */
function pointsToUse(l: Loyalty | null, left: number) {
  if (!l?.enabled || l.redeem_points <= 0) return { points: 0, value: 0 };
  let blocks = Math.floor(l.points / l.redeem_points);
  if (l.redeem_value > 0) blocks = Math.min(blocks, Math.ceil(left / l.redeem_value));
  const value = Math.min(blocks * l.redeem_value, left);
  return blocks > 0 && value > 0 ? { points: blocks * l.redeem_points, value } : { points: 0, value: 0 };
}

function Input({
  label,
  hint,
  error,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-bold">{label}</span>
      <input
        {...props}
        aria-invalid={!!error}
        className={cn(
          "h-12 w-full rounded-2xl bg-background px-4 ring-1 outline-none transition placeholder:text-muted-foreground focus:ring-2 focus:ring-primary",
          error ? "ring-2 ring-brand-red" : "ring-border",
        )}
      />
      {error ? <span className="mt-1 block text-sm font-bold text-brand-red">{error}</span> : hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function CheckoutForm({
  locale,
  t,
  tCart,
  tItem,
  branch,
  catalog,
}: {
  locale: Locale;
  t: Dictionary["checkout"];
  tCart: Dictionary["cart"];
  tItem: Pick<Dictionary["item"], "decrease" | "increase">;
  branch: Branch;
  catalog: Catalog | null;
}) {
  const router = useRouter();
  const [location, setLocation] = useState<LatLng | null>(null);
  const s = useCartSummary(catalog, branch, location);
  const [c, setC] = useState<Customer>({ name: "", phone: "", email: "", address: "", addressNotes: "" });
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field | "table" | "location", string>>>({});
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<{ code: string; discount: number; freeDelivery: boolean } | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState("");
  const [loyalty, setLoyalty] = useState<Loyalty | null>(null);
  const [usePoints, setUsePoints] = useState(false);
  const [method, setMethod] = useState<"cash" | "instapay">("cash");
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState("");
  const [open, setOpen] = useState(true);
  // Address: typed, pinned on the map, or both. The map only fills the field while it's empty
  // (or still holds an earlier map address); otherwise it offers its address as a suggestion.
  const [addressFromMap, setAddressFromMap] = useState(false);
  const [mapAddress, setMapAddress] = useState("");
  const [findingPin, setFindingPin] = useState(false);
  const [pinNotice, setPinNotice] = useState("");
  const pick = (en: string, ar: string | null) => (locale === "ar" ? ar || en : en);
  const instapayOn = branch.accepts_instapay && !!branch.instapay_address;
  const isReservation = s.type === "reservation";
  const dbType = isReservation ? "pickup" : s.type; // a reservation is a dine-in "pickup" order with p_reservation

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(CUSTOMER_KEY) ?? "null") as (Partial<Customer> & { location?: LatLng | null }) | null;
      if (saved) {
        const { location: savedLocation, ...rest } = saved;
        setC((cur) => ({ ...cur, ...rest }));
        if (savedLocation) setLocation(savedLocation);
      }
    } catch {
      // nothing saved / storage blocked
    }
    // A code picked in the home-page promo pop-up: fill the box (the customer still taps Apply)
    try {
      const picked = JSON.parse(window.localStorage.getItem(PROMO_PREFILL_KEY) ?? "null") as { code?: string; at?: number } | null;
      if (picked?.code && Date.now() - (picked.at ?? 0) < PROMO_PREFILL_MAX_AGE_MS) setPromoInput((cur) => cur || picked.code!);
    } catch {}
    setOpen(openStatus(branch).open);
  }, [branch]);

  // Nothing to check out: back to the cart
  useEffect(() => {
    if (s.ready && !s.lines.length && !submitting) router.replace(`/${locale}/cart`);
  }, [s.ready, s.lines.length, submitting, router, locale]);

  // A promo discount depends on order type and subtotal: drop it when they change
  useEffect(() => {
    setPromo(null);
    setPromoError("");
  }, [s.type, s.subtotal]);

  // Points balance for the typed phone (silently hidden until the v5 SQL is run or when switched off)
  useEffect(() => {
    const phone = normalizePhone(c.phone);
    if (!phone || !supabase) {
      setLoyalty(null);
      return;
    }
    const db = supabase;
    let stale = false;
    const id = window.setTimeout(async () => {
      const { data, error } = await db.rpc("get_loyalty", { p_phone: phone });
      if (!stale) setLoyalty(error ? null : (data as Loyalty));
    }, 400);
    return () => {
      stale = true;
      window.clearTimeout(id);
    };
  }, [c.phone]);

  const set = (f: Field) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setC((cur) => ({ ...cur, [f]: e.target.value }));
    setErrors((er) => ({ ...er, [f]: undefined }));
    if (f === "address") {
      setAddressFromMap(false);
      // the pin came from the old text: find it again on blur
      if (pinNotice) {
        setLocation(null);
        setPinNotice("");
      }
    }
  };

  const setPin = (p: LatLng | null) => {
    setLocation(p);
    setErrors((er) => ({ ...er, location: undefined, address: p ? undefined : er.address }));
    setPinNotice("");
    if (!p) setMapAddress("");
  };

  const fromMap = (a: string) => {
    const address = a.slice(0, 300);
    if (!c.address.trim() || addressFromMap) {
      setC((cur) => ({ ...cur, address }));
      setAddressFromMap(true);
      setMapAddress("");
      setErrors((er) => ({ ...er, address: undefined }));
    } else if (address !== c.address.trim()) setMapAddress(address);
  };

  /** Distance pricing needs a pin: place the typed address on the map when there isn't one yet. */
  const findPin = async () => {
    if (s.type !== "delivery" || !s.delivery.byDistance || location || !c.address.trim()) return null;
    setFindingPin(true);
    const p = await geocodeAddress(c.address, locale);
    setFindingPin(false);
    if (p) {
      setLocation(p);
      setErrors((er) => ({ ...er, location: undefined }));
      setPinNotice(t.addressFound);
    }
    return p;
  };

  const applyPromo = async () => {
    const code = promoInput.trim();
    if (!code || !supabase) return;
    setPromoBusy(true);
    setPromoError("");
    const { data, error } = await supabase.rpc("validate_promo_code", {
      p_code: code,
      p_branch_id: branch.id,
      p_type: dbType,
      p_subtotal: s.subtotal,
      p_phone: normalizePhone(c.phone),
    });
    setPromoBusy(false);
    const row = (data as { promo_code: string; discount_amount: number; free_delivery?: boolean }[] | null)?.[0];
    if (error || !row) return setPromoError(error?.message ?? t.generic);
    // free_delivery (v9): true only on delivery orders; the delivery fee becomes 0
    setPromo({ code: row.promo_code, discount: row.discount_amount, freeDelivery: !!row.free_delivery });
  };

  const validate = () => {
    const er: Partial<Record<Field | "table" | "location", string>> = {};
    if (isReservation && !isPickValid(s.reservation, branch)) er.table = t.pickTime;
    if (!c.name.trim()) er.name = t.required;
    if (!c.phone.trim()) er.phone = t.required;
    else if (!normalizePhone(c.phone)) er.phone = t.phoneInvalid;
    if (c.email.trim() && !EMAIL_RE.test(c.email.trim())) er.email = t.emailInvalid;
    if (s.type === "delivery" && !c.address.trim() && !location) er.address = t.addressOrPin;
    // with a typed address, submit() first tries to place it on the map
    if (s.type === "delivery" && s.delivery.needsPin && !c.address.trim()) er.location = t.pinRequired;
    setErrors(er);
    const first = Object.keys(er)[0];
    if (first) document.getElementById(`f-${first}`)?.[first === "table" || first === "location" ? "scrollIntoView" : "focus"]();
    return !first;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError("");
    if (!validate() || !supabase) return;
    if (s.type === "delivery" && s.delivery.needsPin) {
      // Found: stop so the customer sees the pin and the delivery fee before ordering
      if (!(await findPin())) setErrors((er) => ({ ...er, location: t.addressNotFound }));
      document.getElementById("f-location")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setSubmitting(true);
    const phone = normalizePhone(c.phone)!;
    const { data, error } = await supabase.rpc("place_order", {
      p_branch_id: branch.id,
      p_type: dbType,
      p_customer_name: c.name.trim(),
      p_customer_phone: phone,
      p_customer_email: c.email.trim() || null,
      p_items: toOrderItems(s.lines),
      // pin only: the driver uses the map link in the notes
      p_delivery_address: s.type === "delivery" ? c.address.trim() || t.pinnedAddress : null,
      // orders have no lat/lng columns: the pin travels as a Google Maps link in the driver notes
      p_delivery_notes:
        s.type === "delivery" ? [c.addressNotes.trim(), location && `📍 ${mapsLink(location)}`].filter(Boolean).join("\n") || null : null,
      p_note: note.trim() || null,
      p_promo_code: promo?.code ?? null,
      p_locale: locale,
      p_payment_method: method,
      // only sent once the branch has the v8 columns, so orders keep working before that SQL is applied
      ...(s.type === "delivery" && location && "latitude" in branch ? { p_delivery_lat: location.lat, p_delivery_lng: location.lng } : {}),
      // only sent when used, so orders keep working before the v5 SQL is applied
      ...(redeem.points > 0 ? { p_redeem_points: redeem.points } : {}),
      // only sent for reservations, so normal orders keep working before the v4 SQL is applied
      ...(isReservation && s.reservation
        ? {
            p_reservation: true,
            p_party_size: s.reservation.guests,
            p_scheduled_for: slotToDate(s.reservation.date, s.reservation.slot, branch.timezone).toISOString(),
          }
        : {}),
    });
    if (error || !data) {
      setSubmitting(false);
      setServerError(error?.message ?? t.generic);
      return;
    }
    try {
      window.localStorage.setItem(CUSTOMER_KEY, JSON.stringify({ ...c, location }));
    } catch {
      // not critical
    }
    const order = data as PlacedOrder;
    saveLastOrder({ ...order, phone, name: c.name.trim(), type: s.type, party_size: isReservation ? s.reservation?.guests : undefined });
    s.clear();
    if (isReservation) s.setReservation(null);
    router.push(`/${locale}/order?n=${order.order_number}`);
  };

  if (!s.ready || !s.lines.length) return <div className="h-64 animate-pulse rounded-3xl bg-muted" aria-busy />;

  const promoDiscount = promo?.discount ?? 0;
  const available = pointsToUse(loyalty, Math.max(s.subtotal - promoDiscount, 0));
  const redeem = usePoints ? available : { points: 0, value: 0 };
  const discount = promoDiscount + redeem.value;
  const freeDelivery = s.type === "delivery" && !!promo?.freeDelivery;
  const totals = s.totals(discount, freeDelivery);
  // same rule as the orders_loyalty trigger: food after discounts, rounded down
  const earn = loyalty?.earn_amount ? Math.floor(Math.max(s.subtotal - discount, 0) / loyalty.earn_amount) : 0;
  const total = totals.total;
  // A reservation is for later, so it can be booked while the branch is closed right now
  const tooFar = s.type === "delivery" && s.delivery.tooFar;
  const tooFarMessage = tooFar ? t.tooFar.replace("{km}", (s.delivery.km ?? 0).toFixed(1)).replace("{max}", String(Number(branch.delivery_max_km))) : "";
  const blocked = !catalog || s.hasUnavailable || s.belowMinimum || tooFar || (!open && !isReservation);

  return (
    <form onSubmit={submit} noValidate className="grid items-start gap-8 lg:grid-cols-[1.4fr_1fr]">
      <div className="space-y-8">
        {!open && !isReservation && (
          <p className="flex items-center gap-2 rounded-2xl bg-brand-red/10 px-4 py-3 font-bold text-brand-red">
            <Clock className="h-5 w-5 shrink-0" aria-hidden /> {t.closed.replace("{time}", timeLabel(branch.opens_at, locale))}
          </p>
        )}
        {!catalog && <p className="rounded-2xl bg-brand-red/10 px-4 py-3 font-bold text-brand-red">{t.offline}</p>}

        <section className="rounded-[2rem] bg-card p-6 ring-1 ring-border">
          <h2 className="text-2xl text-primary">{t.how}</h2>
          <div className="mt-4">
            <OrderTypeToggle value={s.type} onChange={s.setType} branch={branch} t={tCart} />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            {s.type === "pickup"
              ? t.pickupD.replace("{branch}", pick(branch.name_en, branch.name_ar))
              : isReservation
                ? t.reservationD.replace("{branch}", pick(branch.name_en, branch.name_ar))
                : (s.delivery.byDistance ? t.deliveryDistanceD : t.deliveryD).replace("{fee}", egp(branch.delivery_fee, locale))}
          </p>
        </section>

        {isReservation && (
          <section id="f-table" className="scroll-mt-24 rounded-[2rem] bg-card p-6 ring-1 ring-border">
            <h2 className="mb-4 text-2xl text-primary">{t.table}</h2>
            <ReservationPicker
              value={s.reservation}
              onChange={(r) => {
                s.setReservation(r);
                setErrors((er) => ({ ...er, table: undefined }));
              }}
              branch={branch}
              locale={locale}
              t={{ ...t, ...tItem }}
              error={errors.table}
            />
          </section>
        )}

        <section className="space-y-4 rounded-[2rem] bg-card p-6 ring-1 ring-border">
          <h2 className="text-2xl text-primary">{t.details}</h2>
          <Input id="f-name" label={t.name} value={c.name} onChange={set("name")} autoComplete="name" error={errors.name} maxLength={80} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input id="f-phone" label={t.phone} value={c.phone} onChange={set("phone")} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="01012345678" hint={t.phoneHint} error={errors.phone} />
            <Input id="f-email" label={t.email} value={c.email} onChange={set("email")} type="email" autoComplete="email" dir="ltr" hint={t.emailHint} error={errors.email} />
          </div>
          {s.type === "delivery" && (
            <>
              <div>
                <Input
                  id="f-address"
                  label={t.address}
                  value={c.address}
                  onChange={set("address")}
                  onBlur={() => void findPin()}
                  autoComplete="street-address"
                  placeholder={t.addressPlaceholder}
                  hint={t.addressOrMap}
                  error={errors.address}
                  maxLength={300}
                />
                {mapAddress && (
                  <button
                    type="button"
                    onClick={() => {
                      setC((cur) => ({ ...cur, address: mapAddress }));
                      setAddressFromMap(true);
                      setMapAddress("");
                    }}
                    className="mt-2 flex w-full items-start gap-2 rounded-2xl bg-primary/5 px-4 py-2.5 text-start text-sm ring-1 ring-primary/30 transition hover:bg-primary/10"
                  >
                    <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                    <span className="min-w-0">
                      <span className="font-bold text-primary">{t.useMapAddress}</span> <span className="wrap-break-word text-muted-foreground">{mapAddress}</span>
                    </span>
                  </button>
                )}
              </div>
              <div id="f-location" className="scroll-mt-24">
                <LocationPicker
                  locale={locale}
                  t={t}
                  value={location}
                  onChange={setPin}
                  onAddress={fromMap}
                  required={s.delivery.byDistance}
                  message={errors.location || tooFarMessage}
                />
                {findingPin ? (
                  <p className="mt-2 inline-flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" aria-hidden /> {t.findingAddress}
                  </p>
                ) : (
                  pinNotice && !errors.location && !tooFar && <p className="mt-2 text-sm font-bold text-primary">{pinNotice}</p>
                )}
              </div>
              <Input id="f-addressNotes" label={t.addressNotes} value={c.addressNotes} onChange={set("addressNotes")} maxLength={300} />
            </>
          )}
          <label className="block">
            <span className="mb-1.5 block text-sm font-bold">{t.note}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 300))}
              rows={2}
              className="w-full resize-none rounded-2xl bg-background px-4 py-3 ring-1 ring-border outline-none focus:ring-2 focus:ring-primary"
            />
          </label>
        </section>

        <section className="rounded-[2rem] bg-card p-6 ring-1 ring-border">
          <h2 className="text-2xl text-primary">{t.payment}</h2>
          <div role="radiogroup" className="mt-4 grid gap-3 sm:grid-cols-2">
            {[
              { v: "cash" as const, Icon: Banknote, label: t.cash, d: s.type === "delivery" ? t.cashDelivery : isReservation ? t.cashReservation : t.cashPickup, show: true },
              { v: "instapay" as const, Icon: Smartphone, label: t.instapay, d: t.instapayD, show: instapayOn },
            ]
              .filter((o) => o.show)
              .map(({ v, Icon, label, d }) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={method === v}
                  onClick={() => setMethod(v)}
                  className={cn(
                    "flex items-start gap-3 rounded-2xl p-4 text-start ring-1 transition",
                    method === v ? "bg-primary/5 ring-2 ring-primary" : "bg-background ring-border hover:ring-primary/50",
                  )}
                >
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                  <span>
                    <span className="block font-extrabold">{label}</span>
                    <span className="block text-sm text-muted-foreground">{d}</span>
                  </span>
                </button>
              ))}
          </div>
        </section>
      </div>

      <aside className="rounded-[2rem] bg-card p-6 ring-1 ring-border lg:sticky lg:top-24">
        <div className="flex items-baseline justify-between">
          <h2 className="text-2xl text-primary">{t.summary}</h2>
          <Link href={`/${locale}/cart`} className="text-sm font-bold text-primary underline-offset-4 hover:underline">{t.edit}</Link>
        </div>
        <ul className="mt-4 space-y-3 text-sm">
          {s.lines.map((l) => (
            <li key={l.key}>
              {/* item at its own price, then every add-on on its own row with its own price */}
              <div className="flex justify-between gap-3">
                <span className="min-w-0 font-bold">
                  {l.quantity}× {pick(l.item.name_en, l.item.name_ar)}
                </span>
                <span className="shrink-0 tabular-nums">{egp(l.item.price * l.quantity, locale)}</span>
              </div>
              {l.addons.length > 0 && (
                <ul className="mt-1 space-y-0.5 ps-4 text-muted-foreground">
                  {l.addons.map((a) => (
                    <li key={a.id} className="flex justify-between gap-3">
                      <span className="min-w-0">
                        + {a.quantity > 1 && `${a.quantity}× `}
                        {pick(a.name_en, a.name_ar)}
                      </span>
                      <span className="shrink-0 tabular-nums">{a.price > 0 ? `+${egp(a.price * a.quantity * l.quantity, locale)}` : t.addonFree}</span>
                    </li>
                  ))}
                </ul>
              )}
              {!l.available && <span className="block font-bold text-brand-red">{tCart.unavailable}</span>}
            </li>
          ))}
        </ul>

        {/* promo code */}
        <div className="mt-6 border-t border-dashed border-border pt-5">
          {promo ? (
            <p className="flex items-center justify-between gap-2 rounded-2xl bg-primary/10 px-4 py-2.5 text-sm font-bold text-primary">
              <span className="inline-flex items-center gap-2">
                <Tag className="h-4 w-4" aria-hidden /> {(promo.freeDelivery ? t.promoFreeDelivery : t.promoApplied).replace("{code}", promo.code)}
              </span>
              <button type="button" onClick={() => setPromo(null)} className="inline-flex items-center gap-1 hover:text-brand-red">
                <X className="h-4 w-4" aria-hidden /> {t.removePromo}
              </button>
            </p>
          ) : (
            <div className="flex gap-2">
              <label className="min-w-0 flex-1">
                <span className="sr-only">{t.promo}</span>
                <input
                  value={promoInput}
                  onChange={(e) => {
                    setPromoInput(e.target.value.toUpperCase());
                    setPromoError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyPromo();
                    }
                  }}
                  placeholder={t.promo}
                  dir="ltr"
                  className="h-11 w-full rounded-full bg-background px-4 text-sm uppercase ring-1 ring-border outline-none focus:ring-2 focus:ring-primary"
                />
              </label>
              <button type="button" onClick={applyPromo} disabled={!promoInput.trim() || promoBusy} className="rounded-full px-5 text-sm font-extrabold text-primary ring-2 ring-primary transition hover:bg-primary hover:text-primary-foreground disabled:opacity-40">
                {promoBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : t.apply}
              </button>
            </div>
          )}
          {promoError && <p className="mt-2 text-sm font-bold text-brand-red">{promoError}</p>}
        </div>

        {/* loyalty points, tied to the phone number */}
        {loyalty?.enabled && (
          <div className="mt-4 rounded-2xl bg-brand-yellow/25 px-4 py-3 text-sm ring-1 ring-brand-yellow/60">
            <p className="flex items-center justify-between gap-2 font-bold">
              <span className="inline-flex items-center gap-2 text-primary">
                <Star className="h-4 w-4 fill-brand-yellow text-primary" aria-hidden /> {t.pointsTitle}
              </span>
              <span className="tabular-nums">{t.pointsBalance.replace("{points}", String(loyalty.points))}</span>
            </p>
            {available.points > 0 ? (
              <label className="mt-2 flex cursor-pointer items-center gap-2 font-bold">
                <input type="checkbox" checked={usePoints} onChange={(e) => setUsePoints(e.target.checked)} className="h-4 w-4 accent-primary" />
                {t.pointsUse.replace("{points}", String(available.points)).replace("{amount}", egp(available.value, locale))}
              </label>
            ) : (
              loyalty.redeem_value > 0 && (
                <p className="mt-1 text-muted-foreground">
                  {t.pointsNeed.replace("{points}", String(loyalty.redeem_points)).replace("{amount}", egp(loyalty.redeem_value, locale))}
                </p>
              )
            )}
            {earn > 0 && <p className="mt-1 text-xs text-muted-foreground">{t.pointsEarn.replace("{points}", String(earn))}</p>}
          </div>
        )}

        <dl className="mt-5 space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{tCart.subtotal}</dt>
            <dd className="font-bold tabular-nums">{egp(s.subtotal, locale)}</dd>
          </div>
          {promoDiscount > 0 && (
            <div className="flex justify-between text-primary">
              <dt>{t.discount}</dt>
              <dd className="font-bold tabular-nums">−{egp(promoDiscount, locale)}</dd>
            </div>
          )}
          {redeem.value > 0 && (
            <div className="flex justify-between text-primary">
              <dt>{t.pointsDiscount.replace("{points}", String(redeem.points))}</dt>
              <dd className="font-bold tabular-nums">−{egp(redeem.value, locale)}</dd>
            </div>
          )}
          <TotalsRows totals={totals} type={s.type} delivery={s.delivery} freeDelivery={freeDelivery} locale={locale} t={tCart} />
        </dl>
        {s.belowMinimum && (
          <p className="mt-4 rounded-2xl bg-brand-red/10 px-4 py-3 text-sm font-bold text-brand-red">
            {tCart.minDelivery.replace("{amount}", egp(branch.min_delivery_order, locale))}
          </p>
        )}
        {tooFar && <p className="mt-4 rounded-2xl bg-brand-red/10 px-4 py-3 text-sm font-bold text-brand-red">{tooFarMessage}</p>}
        {serverError && (
          <p role="alert" className="mt-4 rounded-2xl bg-brand-red/10 px-4 py-3 text-sm font-bold text-brand-red">
            {serverError}
          </p>
        )}
        <button
          type="submit"
          disabled={blocked || submitting || findingPin}
          className="mt-6 flex w-full items-center justify-between gap-3 rounded-full bg-brand-red px-6 py-4 font-extrabold text-brand-cream shadow-lg shadow-brand-red/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-muted-foreground disabled:shadow-none"
        >
          <span className="inline-flex items-center gap-2">
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {submitting ? t.placing : isReservation ? t.placeReservation : t.place}
          </span>
          <span className="tabular-nums">{egp(total, locale)}</span>
        </button>
        <p className="mt-2 text-xs text-muted-foreground">{tCart.estimateNote}</p>
      </aside>
    </form>
  );
}
