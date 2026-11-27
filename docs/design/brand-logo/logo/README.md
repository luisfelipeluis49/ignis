# IgnisTalks logo package

## Which file to use

| Need | File |
|---|---|
| Website header, light theme | `svg/ignistalks-horizontal-on-light.svg` |
| Website header, dark theme | `svg/ignistalks-horizontal-on-dark.svg` |
| Square spaces (social posts, covers) | `svg/ignistalks-stacked-on-light.svg` / `-on-dark.svg` |
| Mark only | `svg/ignistalks-mark-on-light.svg` / `-on-dark.svg` |
| One colour (print, stamps, embossing) | `*-black.svg`, `*-white.svg`, `ignistalks-mark-ember.svg` |
| Social profile picture / app | `png/app-icon/` |
| Print and documents | `pdf/` (vector) |
| Website favicon | everything in `favicon/` (see `head-snippet.html`) |

"on-light" files are for light backgrounds and "on-dark" files are for dark backgrounds. Each uses its own set of flame tones.

SVG and PDF files have the lettering converted to shapes, so they display correctly without the font installed. PNGs have transparent backgrounds, except the app icons. Mark PNGs are named by height and lockup PNGs by width.

## Colours

| Name | Hex | Use |
|---|---|---|
| Ember Deep | #B8300E | Flame, outer bar (light backgrounds) |
| Ember | #F0461A | Main accent, one-colour mark |
| Ember Core | #FF8F4A | Flame, brightest bar (light backgrounds) |
| Ink | #0E0E0D | Text, dark backgrounds |
| Paper | #F6F6F3 | Light backgrounds |
| Graphite | #5E5C57 | "talks" on light backgrounds |

Full flame tones, left to right:
- On light: #B8300E, #DC3F17, #F0461A, #FF6A2B, #FF8F4A
- On dark: #C8380F, #E8481B, #FF5A26, #FF7A3A, #FFA05A

## Typeface

Space Grotesk: Bold for "ignis", Medium for "talks", letter-spacing -4.5%. It is free on Google Fonts.

## Basic rules

- Keep empty space around the logo at least equal to the width of one flame bar on every side.
- Don't stretch the logo, recolour individual bars, add shadows or set it on busy photos.
- Below 24 px, use the one-colour Ember mark (the 16 px favicon already does this).
