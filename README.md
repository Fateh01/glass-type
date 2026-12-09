# Volumetric Glass Typography

Real 3D glass lettering for a web page. It's built on three.js: the text is cut
from a real font file into 3D letters and rendered with a physical glass material
that has refraction, absorption, clearcoat and chromatic dispersion. None of it
is faked with CSS.

![The word Glass rendered by the component](preview.png)

**[Open the live demo](https://fateh01.github.io/glass-type/)**. Press
**Parameters** in the bottom right to tune it, then **Copy code** to take it
with you. It needs a browser with WebGL2.

It doesn't spin, float or ask to be dragged. It sits where you put it, like any
other element on the page.

It's free and open source. I built it alongside
[Frame Bench](https://github.com/Fateh01/frame-bench), and every
performance number I publish about it comes from that bench.

## Try it

```
git clone https://github.com/Fateh01/glass-type.git
cd glass-type
npx serve
```

Open the address it prints and go to `glass-r1.html`. It needs a local server.
Browsers block font downloads from a page opened by double clicking. If you
don't have Node, `python3 -m http.server` works too.

Press **Parameters** in the bottom right to tune it. When you like it, press
**Copy code**. That gives you one standalone HTML file with your settings built
in and a comment at the top explaining every part of it.

You need a browser with WebGL2.

## What's in here

| File | What it is |
|---|---|
| `glass-r1.html` | the component, with the tuning panel and the Copy code button |
| `glass.html` | the version before I optimised it. Kept so anyone can re-run the before and after. Don't build on it |
| `tools/vendor.mjs` | downloads three.js and the fonts so it runs without a CDN |
| `tools/export-check.mjs` | checks that Copy code still produces a valid file |
| `tools/vendor-test.mjs` | tests `vendor.mjs` against a fake internet |

The `.mjs` files are programs you run with Node. The page never loads them.

## Putting it in your own site

The exported file is a full page, but you only need three things from it.

**1. An element to hold it.**

```html
<div id="glass-stage" style="width:100%;height:340px"></div>
```

Any element works. The canvas fills it and refits when it changes size, so you
size and place it with normal CSS. It needs a height. A bare `<div>` with no
height collapses and you'll see nothing.

**2. The import map**, in `<head>`, before the component script:

```html
<script type="importmap">
{"imports":{
  "three":"https://unpkg.com/three@0.169.0/build/three.module.js",
  "three/addons/":"https://unpkg.com/three@0.169.0/examples/jsm/"
}}
</script>
```

**3. The component script.** The whole `<script type="module">` block from the
export, anywhere in `<body>`. Its settings sit in one object at the top:

```js
window.GLASS_CONFIG = {
  mount: "#glass-stage",
  mode: "fidelity",
  text: "Glass",
  ...
};
```

Point `mount` at your element.

### If your site already loads three.js

This is the problem you're most likely to hit. The component is pinned to
three.js 0.169.0 and tested against that version only. three.js doesn't follow
semantic versioning and changes its API most months, so a different version can
break it.

Recent Chrome (133 and later) and Safari (18.4 and later) merge several import
maps into one, and when two maps name `three`, the first one wins. So if your
site already maps `three` to another version, the component will quietly run on
yours, with no error. Older browsers, and Firefox as far as I can find, allow
only one import map, and a second one is ignored.

Either way, if your site has its own import map, add these two lines to it
rather than adding a second map, and check which three.js version it ends up
loading.

## Settings

Everything in `GLASS_CONFIG` can also be changed while the page runs:

```js
Glass.setText("Hello");
Glass.setFont(url);          // cached after the first load
Glass.set("ior", 1.7);
Glass.setMode("performance");
Glass.previewDepth(20);      // cheap live preview while dragging
Glass.commitDepth(20);       // the exact rebuild, when the drag ends
Glass.retessellate();        // after a large size change
Glass.prefetch([urls]);      // download fonts ahead of time
Glass.refresh();
Glass.report();              // what the component actually decided
Glass.dispose();             // release everything
```

`Glass.report()` is the one to run in the console if something looks wrong.
It tells you the device tier it picked, the mode, how many glyphs are cached,
and whether the geometry filter ran and how much it kept.

| Key | What it does |
|---|---|
| `text` | The string. 1 to 12 characters looks best. |
| `fontUrl` | One URL or a list. A list is tried in order and the first that loads wins. |
| `fontSize` | Cap height in pixels, before it's fitted to the element. |
| `fitWidth`, `fitHeight` | How much of the element the word may fill. Lower either for more room around it. |
| `letterSpacing` | Gap between letters. Negative tightens. |
| `mode` | `"fidelity"` or `"performance"`. See below. |
| `ior` | Index of refraction. 1.33 water, 1.5 window glass, 1.9 flint, 2.42 diamond. |
| `thickness` | How much glass the light travels through. |
| `attenuationDistance` | How far light gets before the tint takes over. Lower is deeper colour. |
| `attenuationColor` | What the glass absorbs toward. This sets the body colour more than `color` does. |
| `envMapIntensity` | Reflection strength. The demo uses 0.02. At exactly 0 the reflection environment isn't built at all, which saves a short stall at load and some memory. |
| `roughness` | Keep it near zero. Past about 0.15 the glass frosts. |
| `depth` | How deep the letters are. |
| `round` | Bevel as a fraction of `depth`. At 0.49 the flat front face disappears and the letters become tubes. |
| `backfaceCull` | On by default. Turn it off if you rotate the word. More on this below. |
| `bdFrom`, `bdTo` | The background the glass bends. Read the next section. |

### `bdFrom` and `bdTo`

This catches people, so it gets its own section.

The canvas is transparent, so your page background shows through it normally.
But glass has to bend the light from something behind it, and WebGL can't see
the rest of your page. So the component draws its own copy of your background
from these two colours, and refracts that.

Set them to match your real background. If your page runs from `#120c33` to
`#4423f5`, put those two in. For a solid colour, use the same value twice. If
they don't match, the glass bends colours that aren't there and it stops
looking like glass.

## The two modes

Both modes use one WebGL context. Switching changes the settings in place
instead of rebuilding, because browsers only allow around 8 to 16 live
contexts and tearing one down causes a stall and a visible flash.

**Fidelity** has the studio reflection environment, three lights, finer
geometry and chromatic dispersion. It's meant for a hero section.

**Performance** has a simpler generated environment, no lights, no dispersion,
coarser geometry and a lower pixel budget. The glass settings themselves are
identical in both. What changes the look is the lighting, the environment and
dispersion. I haven't published a measured cost difference between the two modes
yet, so I'm not giving you a number here.

The mode table also lists `txScale`, which is meant to render the glass at half
resolution in performance mode. three.js 0.169.0 doesn't have the setting it
needs, so in this version it does nothing. I left it in the table so you know
it's there and know it isn't working.

### Device tiers, and where they're wrong

The component guesses a tier (`low`, `mid` or `high`) from what the browser
reports: number of cores, memory and whether the screen is touch. On `low`,
both modes use fewer pixels, simpler bevels and a smaller cache.

That guess is often wrong. Every iPhone reports 4 cores and no memory figure,
so every iPhone lands in `low`, including a current Pro. A cheap Android that
reports 8 cores lands in `mid`. Replacing the guess with a measurement of how
fast the device actually draws is the next thing I'm working on. Until then,
force a mode yourself if you know your audience.

## How it saves work

**It only draws when something changes.** Most WebGL effects redraw the whole
scene every frame, forever. This one renders a frame when a setting, the size
or the text changes, and at no other time. It also stops when it's scrolled out
of view or the tab is hidden. You can check this yourself: the tuning panel has
a frame counter, and it stops moving when you stop touching things.

**Curves are split by how they look on screen.** three.js's own text splits
every curve in a letter into the same number of pieces, so a tiny joint costs
as much as a long sweep. This version keeps splitting a curve only until it's
within a fraction of a pixel of the true shape, based on how big the letter
actually is on your screen. Small text costs less than large text.

**The back of each letter is dropped.** The camera looks straight at the word,
so the back face, back bevel and sides can never be seen. They're removed
before anything reaches the GPU. That keeps about 48% of the triangles. The
exact share depends only on the number of bevel segments, and `Glass.report()`
shows you the figure for your own text. If you
rotate the word, set `backfaceCull` to `false` or the letters will look hollow.

**Rebuilds are cut into slices.** Building new letters happens in slices of
about 8ms, so the page can still respond while it works. The total time isn't
shorter, but you don't get one long freeze. Each stage of building a single
letter still runs in one piece, so a very complex glyph on a slow phone can
still stall.

Glyphs are cached by shape, so repeated letters are built once. The cache has
a size limit in bytes, not a count. Fonts are cached too.

## What I've measured, and what I haven't

The numbers I stand behind today:

- The geometry filter keeps about 48% of triangles (25 of every 52 at the
  default bevel). You can check it with `Glass.report()`.
- While nothing changes, it draws no frames. Left untouched for 10 seconds
  after loading, it drew none on any of the four bench profiles.
- Committing a depth change is the most expensive thing it does, because every
  glyph is rebuilt. This is what the optimisation changed, measured with Frame
  Budget Bench on 2026-12-09, median of 5 runs per row:

| profile | longest gap, before | longest gap, now | main thread blocked, before | main thread blocked, now |
|---|---|---|---|---|
| mid (CPU slowed 4x) | 133ms | 50ms | 156ms | 12ms |
| low (CPU slowed 6x) | 118ms | 50ms | 131ms | 10ms |

  "Before" is `glass.html`, kept in this repo so you can re-run it. Both ran on
  an M3 Pro MacBook Pro at 60Hz with a visible browser window. The profiles
  slow the processor, not the graphics chip, so this is about rebuild cost, not
  about how the glass shader runs on a phone.
- Dragging the depth slider passed on every profile with 0% dropped frames,
  before and after.

What I haven't measured yet is frame rate on a phone's graphics chip. This
component's cost is mostly in the glass shader, and that runs on the GPU, so a
phone is where I expect it to struggle. When I have those numbers from Frame
Budget Bench and a real phone, they'll go here, good or bad.

## Running it without a CDN

By default three.js comes from unpkg and the fonts from jsDelivr. To host
everything yourself:

```
node tools/vendor.mjs
node tools/export-check.mjs dist/glass-r1.html
```

The first command downloads three.js 0.169.0, the addons it actually uses and
the nine fonts, and writes a new copy into `dist/` with every link pointing at
the local files. Your original isn't touched. If anything fails to download,
it ends with a PROBLEMS list naming what failed and what needed it.

The second command checks that the offline copy still exports correctly. Then
serve `dist/` and open it with your wifi off.

## Fonts

The nine faces in the dropdown are Baloo 2, Quicksand, Varela Round, Sniglet,
Titan One, Fredoka, M PLUS Rounded 1c, Nunito and Dancing Script. They're all
under the SIL Open Font License, so commercial use is fine. They come from
Fontsource on jsDelivr:

```
https://cdn.jsdelivr.net/fontsource/fonts/ID@latest/latin-WEIGHT-normal.ttf
```

Browse IDs and weights at fontsource.org. A weight a font doesn't have returns
a 404, and the list moves on to the next font, so check the console if you get
a face you didn't expect.

To use your own, put the `.ttf` next to your HTML and use `"./MyFont.ttf"`.
Most paid foundries don't allow their files to be loaded from another site, and
most don't allow you to redistribute them, so check the licence first.

**Pick heavy, rounded faces.** This matters more than any other setting. Thin
or sharp faces don't have enough body for the refraction to show, and they come
out looking like coloured outlines.

## When something goes wrong

**Nothing appears and the console mentions CORS.** You opened the file by
double clicking. Run `npx serve` in the folder and use the address it prints.

**Nothing appears and there are no errors.** The element has no height.

**The text is clipped.** It's being asked to be bigger than its box. Lower
`fitHeight` or `fontSize`, or give the element more room.

**The glass bends the wrong colours.** `bdFrom` and `bdTo` don't match your
background.

**It looks flat.** Raise `envMapIntensity`, lower `attenuationDistance`, check
you're in fidelity mode, and use a heavier font.

**The edges look faceted.** Raise `round`. Below about 0.2 there isn't enough
bevel to catch a highlight.

**The letters look hollow.** You've rotated the word. Set `backfaceCull` to
`false`.

**It works here but not on my site.** Look for another import map, and read
"If your site already loads three.js" above.

**Something else.** Run `Glass.report()` in the console and include the result
when you open an issue.

## Cleaning up

Call `Glass.dispose()` before you remove the element. It stops any build in
progress, disconnects the observers and listeners, and releases the geometry,
textures and the WebGL context. In a single-page app, call it when the
component unmounts. If you skip it, the observers keep the whole scene in
memory.

## Checks

GitHub runs `tools/export-check.mjs` and `tools/vendor-test.mjs` on every push.
Neither needs a browser. They catch a broken Copy code export and a broken
download tool. They say nothing about frame rate. That's the bench's job.

## Licence

MIT, see `LICENSE`. three.js is MIT too. The fonts are under the SIL Open Font
License, and `vendor.mjs` downloads them from Fontsource rather than this repo
shipping them.

## AI disclosure

`Claude` was used to optimize some aspects of this project.
