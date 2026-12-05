-- =====================================================================
-- Panzutti v10: promo code pop-ups on the home page
-- Run after v9, whole file, in Supabase → SQL Editor. Safe to re-run.
--
--   promo_codes.popup_enabled   boolean  — show this code in a pop-up on the website home page
--   promo_codes.popup_image_url text     — mascot / artwork for the pop-up. Full URL (admin uploads
--                                          go to the public menu-images bucket under promos/) or a
--                                          path on the website such as /mascots/present.webp
--   promo_codes.popup_title_en / _ar     — headline (optional; the site falls back to the discount)
--   promo_codes.popup_text_en  / _ar     — description text (optional)
--
--   get_promo_popups() → the pop-up codes customers can use right now (active, started, not
--   expired, not used up). Public: promo_codes itself stays hidden from anon (RLS), this function
--   only returns codes the admin chose to advertise.
--
--   Section 4 adds a test Christmas code XMAS25 with a pop-up (skipped if the code exists).
-- =====================================================================

-- ---------------------------------------------------------------- 1. columns
ALTER TABLE public.promo_codes
  ADD COLUMN IF NOT EXISTS popup_enabled   boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS popup_image_url text,
  ADD COLUMN IF NOT EXISTS popup_title_en  text,
  ADD COLUMN IF NOT EXISTS popup_title_ar  text,
  ADD COLUMN IF NOT EXISTS popup_text_en   text,
  ADD COLUMN IF NOT EXISTS popup_text_ar   text;

ALTER TABLE public.promo_codes DROP CONSTRAINT IF EXISTS promo_codes_popup_lengths;
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_popup_lengths CHECK (
      coalesce(length(popup_title_en), 0) <= 120
  AND coalesce(length(popup_title_ar), 0) <= 120
  AND coalesce(length(popup_text_en), 0)  <= 600
  AND coalesce(length(popup_text_ar), 0)  <= 600
  AND coalesce(length(popup_image_url), 0) <= 1000
);

-- ---------------------------------------------------------------- 2. get_promo_popups
CREATE OR REPLACE FUNCTION public.get_promo_popups()
RETURNS TABLE (
  id               uuid,
  code             text,
  discount_type    public.discount_type,
  discount_value   integer,
  max_discount     integer,
  free_delivery    boolean,
  min_order_total  integer,
  order_type       public.order_type,
  ends_at          timestamptz,
  image_url        text,
  title_en         text,
  title_ar         text,
  text_en          text,
  text_ar          text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT pc.id, pc.code, pc.discount_type, pc.discount_value, pc.max_discount, pc.free_delivery,
         pc.min_order_total, pc.order_type, pc.ends_at,
         pc.popup_image_url, pc.popup_title_en, pc.popup_title_ar, pc.popup_text_en, pc.popup_text_ar
  FROM public.promo_codes pc
  WHERE pc.popup_enabled
    AND pc.is_active
    AND (pc.starts_at IS NULL OR pc.starts_at <= now())
    AND (pc.ends_at   IS NULL OR pc.ends_at   >  now())
    AND (pc.usage_limit IS NULL OR pc.usage_limit > (
          SELECT count(*) FROM public.orders o
          WHERE o.promo_code_id = pc.id AND o.status <> 'cancelled'))
  ORDER BY pc.ends_at NULLS LAST, pc.created_at DESC
  LIMIT 5;
$$;

REVOKE EXECUTE ON FUNCTION public.get_promo_popups() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_promo_popups() TO anon, authenticated;

-- ---------------------------------------------------------------- 3. (nothing for storage)
-- Pop-up images reuse the public menu-images bucket (admins may already write anywhere in it),
-- under the folder promos/.

-- ---------------------------------------------------------------- 4. test: Christmas code with a pop-up
-- 25% off (up to 150 EGP), once per customer, until the end of Coptic Christmas (7 Jan, Cairo time).
-- Swap the picture for the Christmas mascot in Panzutti-Admin → Promo codes → Edit XMAS25.
INSERT INTO public.promo_codes (
  code, description, discount_type, discount_value, max_discount, min_order_total,
  per_user_limit, starts_at, ends_at, is_active,
  popup_enabled, popup_image_url, popup_title_en, popup_title_ar, popup_text_en, popup_text_ar
) VALUES (
  'XMAS25', 'Christmas pop-up test (v10)', 'percent', 25, 15000, 0,
  1, NULL, '2027-01-07 23:59:00+02', true,
  true, '/mascots/present.webp',
  'Merry Christmas from Panzutti!',
  'كريسماس سعيد من بانزوتي!',
  'Our wood-fired oven is in a festive mood. Take 25% off your order (up to 150 EGP) with this code, on delivery, pickup or a table.',
  'فرن الحطب عندنا في مود العيد. خد خصم ٢٥٪ على طلبك (لحد ١٥٠ جنيه) بالكود ده، دليفري أو تيك أواي أو ترابيزة.'
)
ON CONFLICT ((upper(code))) DO NOTHING;
