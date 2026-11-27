# IgnisTalks brand guide (for AI agents)

Version 1.0 · November 2026. This file is the source of truth for any agent producing IgnisTalks materials: web pages, slides, documents, social graphics, emails or code. Follow the rules marked **MUST** exactly. Treat the **Voice** section as a draft.

---

## 1. Brand summary

- **Name:** IgnisTalks. Write it as one word with a capital I and T in running text. The logo uses lowercase `ignistalks`.
- **Meaning:** *ignis* is Latin for fire.
- **Audience:** B2B, corporate clients.
- **Mark:** a flame made of five vertical bars that also read as a sound meter (fire + voice).
- **Personality:** precise, confident, warm, energetic but restrained.
- **Mission, tagline, products:** not defined yet. Do NOT invent them. Use a placeholder such as `[TAGLINE]` instead.

---

## 2. Logo

### 2.1 Versions and files

Files come from the `ignistalks-logo` package.

| Use | File |
|---|---|
| Default, light background | `svg/ignistalks-horizontal-on-light.svg` |
| Default, dark background | `svg/ignistalks-horizontal-on-dark.svg` |
| Square spaces | `svg/ignistalks-stacked-on-light.svg`, `svg/ignistalks-stacked-on-dark.svg` |
| Mark only | `svg/ignistalks-mark-on-light.svg`, `svg/ignistalks-mark-on-dark.svg` |
| One colour | `*-black.svg`, `*-white.svg`, `svg/ignistalks-mark-ember.svg` |
| App / avatar | `png/app-icon/ignistalks-app-icon-{light\|dark}-{256\|512\|1024}.png` |
| Print | `pdf/*.pdf` |
| Website favicon | `favicon/*` (paste `favicon/head-snippet.html` into `<head>`) |

- "on-light" files go on light backgrounds (Paper, white). "on-dark" files go on dark backgrounds (Ink).
- Prefer SVG. Use PNG only where SVG isn't supported.
- **MUST** use the supplied files. Never retype the wordmark in a font, because the official files have the letters converted to exact shapes.

### 2.2 Mark geometry (for drawing it in code)

When a file can't be referenced, draw the mark from this SVG. Never approximate it.

```svg
<!-- Tonal, for light backgrounds. viewBox crops tight to the mark. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="6 2 36 43.75" role="img" aria-label="IgnisTalks">
  <path fill="#B8300E" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"/>
  <path fill="#DC3F17" d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"/>
  <path fill="#F0461A" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"/>
  <path fill="#FF6A2B" d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"/>
  <path fill="#FF8F4A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"/>
</svg>
```

For dark backgrounds, use the same paths with fills `#C8380F, #E8481B, #FF5A26, #FF7A3A, #FFA05A`, in that order from left to right.

**Fixed traits. MUST NOT change:**
- exactly 5 bars
- every top cut rises to the right
- the centre (3rd) bar is the tallest
- the 4th bar steps down
- colour runs from deep (left) to bright (right)

### 2.3 Clear space and minimum size

- **Clear space:** keep space equal to the width of one bar on every side, about 1/7 of the mark's height. No text, edges or other graphics inside it.

| Version | Digital min | Print min |
|---|---|---|
| Horizontal logo | 120 px wide | 30 mm wide |
| Stacked logo | 64 px wide | 18 mm wide |
| Mark, tonal | 24 px tall | 6 mm tall |
| Mark, solid Ember | 16 px tall | 4 mm tall |

Below 24 px, **MUST** use the solid Ember mark (`#F0461A`, all bars).

### 2.4 Never

1. Stretch, squash or rotate the logo.
2. Flip or mirror it (the cuts must rise to the right).
3. Recolour individual bars, or use colours outside this guide.
4. Reverse the heat order (the deepest colour is always on the left).
5. Add shadows, glows, bevels, gradients, outlines or 3D effects.
6. Draw the mark as an outline.
7. Place it on busy photos or patterns without a solid Paper or Ink area behind it.
8. Change the bar count, cut directions or bar heights.
9. Recreate the wordmark in a font, or change its letter-spacing.

---

## 3. Colour

### 3.1 Tokens

```css
:root {
  /* Core */
  --it-ember:        #F0461A; /* main accent */
  --it-ember-bright: #FF5A26; /* accent on dark backgrounds */
  --it-ink:          #0E0E0D; /* text, dark surfaces */
  --it-ink-deep:     #0B0B0A; /* full-page dark background */
  --it-paper:        #F6F6F3; /* light background */
  --it-white:        #FFFFFF;
  --it-graphite:     #5E5C57; /* secondary text on light */
  --it-ash:          #9C9991; /* secondary text on dark */
  --it-line-light:   #DAD8D2; /* borders on light */
  --it-line-dark:    #2A2926; /* borders on dark */

  /* Tonal heat: logo and large brand moments only */
  --it-heat-1: #B8300E; --it-heat-2: #DC3F17; --it-heat-3: #F0461A; --it-heat-4: #FF6A2B; --it-heat-5: #FF8F4A;
  --it-heat-dark-1: #C8380F; --it-heat-dark-2: #E8481B; --it-heat-dark-3: #FF5A26; --it-heat-dark-4: #FF7A3A; --it-heat-dark-5: #FFA05A;
}
```

### 3.2 Light and dark mode

| Role | Light mode | Dark mode |
|---|---|---|
| Page background | `#F6F6F3` Paper (or `#FFFFFF`) | `#0B0B0A` |
| Surface / card | `#FFFFFF` | `#161614` |
| Primary text | `#0E0E0D` | `#F4F3EF` |
| Secondary text | `#5E5C57` | `#9C9991` |
| Accent | `#F0461A` | `#FF5A26` |
| Border | `#DAD8D2` | `#2A2926` |
| Logo file | `*-on-light` | `*-on-dark` |

### 3.3 Proportion

About 60% Paper or white, 30% Ink, and **at most 10% Ember**. Use Ember for primary buttons, key highlights and important numbers. Never use it for large background areas behind body text.

Tonal heat colours **MUST** be used only in the logo and large decorative brand moments. Never use them for text, links, charts' status colours or interface states.

### 3.4 Contrast (WCAG 2.1)

| Text on background | Ratio | Allowed for |
|---|---|---|
| Ink on Paper | 17.8:1 | Body text |
| Graphite on Paper | 6.2:1 | Body text |
| Paper on Ink | 17.8:1 | Body text |
| Ash on Ink | 6.8:1 | Body text |
| Ink on Ember | 5.1:1 | Body text |
| Ember Bright on Ink | 6.2:1 | Body text |
| White on Ember | 3.8:1 | Large text only: 24 px, or 19 px bold |
| Ember on Paper | 3.5:1 | Large text only: 24 px, or 19 px bold |

**MUST:**
- Body text reaches at least 4.5:1.
- Small links and small text are never Ember on a light background. Use Ink with an Ember underline instead.
- A button with Ember fill uses white text at 19 px bold or larger, or Ink text at any size.

---

## 4. Typography

- **Family:** Space Grotesk (Google Fonts, free). Fallback: `"Space Grotesk", system-ui, sans-serif`.
- **Weights:** 400 Regular, 500 Medium, 600 SemiBold, 700 Bold. No other families.

```css
@import url("https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap");
```

| Style | Size / line height | Weight | Letter-spacing |
|---|---|---|---|
| Display | 64 px / 1.05 | 700 | -0.04em |
| Heading 1 | 40 px / 1.1 | 700 | -0.03em |
| Heading 2 | 28 px / 1.2 | 600 | -0.02em |
| Heading 3 | 20 px / 1.3 | 600 | -0.01em |
| Body | 16 px / 1.5 | 400 | 0 |
| Small | 14 px / 1.5 | 400 | 0 |
| Caption / label | 12 px / 1.4, UPPERCASE | 600 | 0.08em |

Rules:
- Use sentence case for headings.
- Left-align text. Centre only short headlines on covers.
- Keep body lines to 60–80 characters.

---

## 5. Layout and shapes

- **Spacing scale:** 4, 8, 12, 16, 24, 32, 48, 64, 96 px.
- **Corner radius:**
  - 8 px for buttons and inputs
  - 12–16 px for cards and images
  - 22% of the side for app icons
- **Look:**
  - flat colour, thin 1 px borders, generous white space
  - no gradients, glass effects or drop shadows (a subtle shadow on floating menus is the only exception)
- **Icons:** stroke icons, 1.5–2 px stroke, rounded joins, in Ink or Graphite. Ember only for an active state.
- **Slides and documents:** Paper or white pages with Ink text. Dark Ink pages are for covers and section breaks, using the on-dark logo.

---

## 6. Voice (draft, to be confirmed)

| Principle | Do | Don't |
|---|---|---|
| Clear over clever | Lead with the useful point; short sentences; concrete nouns | Jargon, puns, filler intros |
| Confident, not loud | State what we do and why it matters | Hype words ("revolutionary", "game-changing"), exclamation marks |
| Expert and human | Write like a senior peer: informed, direct, warm | Stiff corporate passive voice, or overly casual slang |
| Energy with purpose | Active verbs; end with a clear next step | Vague calls to action |

- Never invent facts, client names, statistics, testimonials or prices. Use `[PLACEHOLDER]` instead.
- Write in the reader's language. Portuguese and English are both expected.

---

## 7. Agent checklist

Before delivering anything, confirm:

- [ ] The correct logo file is used for the background (on-light vs on-dark), with clear space respected and above minimum size.
- [ ] The logo is not altered: 5 bars, cuts rising right, deep-to-bright left to right, no effects.
- [ ] Only palette colours are used, and Ember is at or below about 10% of the area.
- [ ] All text meets the contrast table; there is no small Ember text on light backgrounds.
- [ ] Space Grotesk is the only typeface, with weights and spacing from the type scale.
- [ ] Both light and dark modes use the mapping in 3.2 where the medium supports it.
- [ ] No invented taglines, facts or figures.
