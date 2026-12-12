# Design: "The Yard"

The look of the Sunrise app, so new screens match it.

## The one bold thing

Billets drawn as their square ends, piled the way they sit in the yard (`src/components/Yard.jsx`).

- **Made today**: they glow in the colours of steel at casting heat and sit on top of the pile.
- **Older stock**: cold, mill-scale grey.
- **Went out today**: empty outlines on top of the pile.
- Every pile is 12 squares wide, so its height shows how much is in stock. When stock is large, one square stands for several billets, and the key says how many.

The heat colours (cherry, orange, straw, white-hot) are used **only** for hot billets and for the strip on the open menu item. Don't use them for anything else, or they stop meaning "made today".

## Colour

| Token | Hex | Use |
|---|---|---|
| page | `#e6eaed` | Cold-rolled sheet: the page behind everything |
| card | `#ffffff` | Panels and forms |
| ink / navy | `#1f272b` | Mill scale: text, sidebar, the yard panel |
| ink-2 / ink-3 | `#4c585f` / `#5b676e` | Secondary text; both pass 4.5:1 on the page grey |
| accent | `#f39200` | Furnace orange from the logo. Primary buttons, with dark text |
| heat-* | `#a3241b` `#f37a00` `#ffc94a` `#fff3d1` | Hot billets and the active menu strip only |

## Type

There is one family, Archivo (variable, bundled, so it works with no internet). Its width does the work:

- **Body text:** normal width, 15 px.
- **Headings and big figures:** condensed (`h1`–`h3`, `.display`), weight 680.
- **Document numbers:** expanded (`.font-mono`), like a heat number stencilled on a billet.

Don't add a second typeface.

## Shape and words

- **Corners** follow importance: dialog 10 px, panel 6 px, control 4 px, tag 3 px. No drop shadows on panels.
- **Phones:** every button and field is at least 45 px tall. Use the bottom bar for Home, Billets, Stock and Purchases; everything else goes under More.
- **Motion:** only the hot billets cooling in, once. It is turned off when the device asks for reduced motion.
- **Words:** sentence case, no ALL-CAPS labels, and no " · " separators; use commas or full stops. Use the plant's words: "made today", "went out", "in the yard".
