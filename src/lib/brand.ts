/**
 * Brand images. Everything is self-hosted from /public — nothing loads from the old panzutti.com site.
 * Menu photos live in /public/menu/<slug>.webp (see `localMenuImage` in lib/data.ts).
 * The character drawings (2026-12 set: line art with a cream sticker border) had their white
 * background removed, were trimmed and converted to webp in /public/mascots.
 * `right` = he points/looks towards the viewer's right; used to mirror him towards the content.
 */
const ART = {
  present: { src: "/mascots/present.webp", w: 562, h: 900, right: true }, // hand on hip, open hand presenting
  present2: { src: "/mascots/present-2.webp", w: 564, h: 900, right: true }, // same pose, second drawing
  chair: { src: "/mascots/chair.webp", w: 831, h: 900, right: true }, // relaxing on a chair, eyes closed
  hungry: { src: "/mascots/hungry.webp", w: 721, h: 900, right: true }, // half body, fork, licking his lips
  panuozzoRun: { src: "/mascots/panuozzo-run.webp", w: 900, h: 886, right: false }, // giant panuozzo, arm reaching out
  thinking: { src: "/mascots/thinking.webp", w: 312, h: 900, right: true }, // green, hand on chin
  steps: { src: "/mascots/steps.webp", w: 900, h: 835, right: false }, // sitting on steps with a panuozzo
  panuozzoCarry: { src: "/mascots/panuozzo-carry.webp", w: 717, h: 900, right: true }, // walking with a giant panuozzo
  walk: { src: "/mascots/walk.webp", w: 506, h: 900, right: true }, // walking, hand in pocket
  badge: { src: "/mascots/badge.webp", w: 727, h: 900, right: true }, // red badge on the chain pattern, carrying a panuozzo
} as const;

/** Pose names used across the site → which drawing they show. */
export const MASCOTS = {
  classic: ART.present,
  presenting: ART.present,
  forkKnife: ART.hungry,
  panuozzoWalk: ART.panuozzoCarry,
  panuozzoLove: ART.badge,
  panuozzoExcited: ART.panuozzoRun,
  panuozzoGreeting: ART.panuozzoRun,
  panuozzoEnjoy: ART.steps,
  welcome: ART.present2,
  guide: ART.present2,
  confirm: ART.present2,
  engage: ART.steps,
  discover: ART.thinking,
  walking: ART.walk,
  sitting: ART.chair,
  welcoming: ART.present,
  hungry: ART.hungry,
  proud: ART.present2,
  curious: ART.thinking,
  thankYou: ART.chair,
  stickerHappy: ART.present,
  stickerHungry: ART.hungry,
  stickerCheeky: ART.thinking,
  stickerExcited: ART.hungry,
  stickerSatisfied: ART.chair,
  stickerLove: ART.badge,
  stickerEnjoy: ART.steps,
} as const;

export type MascotPose = keyof typeof MASCOTS;

/** Poses that point/look towards the viewer's right. Every other pose points left. Used to mirror him towards the content in EN and AR. */
export const FACES_RIGHT: ReadonlySet<MascotPose> = new Set(
  (Object.keys(MASCOTS) as MascotPose[]).filter((p) => MASCOTS[p].right),
);

export const brand = {
  mascot: MASCOTS.classic.src,
  photos: {
    hero: "/brand/hero-shrimp.webp", // shrimp panuozzo on a plate, wooden table
    signature: "/menu/philly-sausage.webp", // Philly Sausage, used in the menu page header
    story: "/menu/the-comfort.webp", // polaroid in the story section
  },
  socials: {
    instagram: "https://www.instagram.com/panzuttiegypt",
    tiktok: "https://www.tiktok.com/@panzuttiegypt",
    facebook: "https://www.facebook.com/panzuttiegypt",
  },
  email: "info@panzutti.com",
  mapsUrl: "https://www.google.com/maps/search/?api=1&query=Meraki+Complex+Air+Force+House+El+Golf+Salah+Salem+Cairo",
};
