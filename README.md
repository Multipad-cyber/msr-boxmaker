# msr-boxmaker

Design finger-jointed laser-cut boxes in 3D and export cut files. MIT licensed.

- **Box types:** open box, closed box, box with lift-off lid.
- **3D editor:** drag the arrows to resize, or click a size in the 3D view and type it; click panels to select them, explode the view to see the joints.
- **Dividers:** drag them into the box, then drag them in 3D to move them. Select one and its own arrow appears to set the height of **all** dividers - lower than the walls, or full height. Crossing dividers interlock (cross halving), and tabs pass through slots in the bottom and walls.
- **Per-panel thickness:** drag a material chip onto any panel (e.g. 6 mm bottom, 4 mm walls, 3 mm dividers).
- **Openings:** drag a shape - handle slot, oval, round or square - onto any wall to cut it out, then drag it into place and pull its corners to resize. Pairing cuts the same opening in the wall opposite, on the same line through the box. An opening never reaches a joint: it stops at the safe area of its wall.
- **Cut layout:** live 2D preview and export as SVG or LightBurn project (`.lbrn`), with kerf compensation.
- **Test cuts:** small sheets to cut on your own machine and wood; what you read off them sets the kerf and how bent walls are cut.
- **Engravings:** drop SVG artwork onto the box; drag it across faces and around edges, resize and rotate with handles. Loaded on demand.
- **Bend cuts:** worked out from the radius, board and wood, or set by hand: number and spacing of lines, cut length, gaps, and the sizes of each style.
- **AI assistants:** the page carries a guide (`apps/web/src/llms.md`, also served as `llms.txt`) that tells a language model how to build a box, by a plain JSON link or through `window.boxmaker`.
- **Autosave & sharing:** the design is kept in the browser; "Copy link" creates a link that opens it anywhere.

## try it here: https://makerspace-reinach.ch/boxmaker/

## Development

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # core geometry tests
npm run test:motion  # opens every moving lid over a grid of boxes, looks for collisions (~2 min)
npm run build      # static site in apps/web/dist
```

## Hosting

`npm run build` produces a plain static site in `apps/web/dist` (relative paths, no server needed).
Serve it from GitHub Pages, Cloudflare Pages, Netlify, or any web server.

## Structure

| Path | What |
|---|---|
| `packages/core` | Geometry engine, no UI. Runs in browser and Node. |
| `packages/core/src/assembly.ts` | Solver: panels are 3D slabs; each overlap is a joint whose cells are owned by one panel. Panels that only touch are not joined. |
| `packages/core/src/joints.ts` | Joint types (finger, cross halving, plain). Add new joint types here. |
| `packages/core/src/geometry.ts` | 2D booleans and kerf offsetting via Clipper2 (`clipper2-ts`, BSL-1.0). |
| `packages/core/src/box.ts` | The box family: lid styles, dividers and openings. |
| `packages/core/src/svg.ts` | Cut layout and SVG export. |
| `packages/core/src/lightburn.ts` | LightBurn project export (`.lbrn`). |
| `apps/web` | React + react-three-fiber editor. |

## Third-party code

The engine ships two libraries and the editor a handful more. All of them are
MIT except Clipper2. Dev-only tools (TypeScript, Vitest, Vite, happy-dom)
reach neither the built site nor the package.

| Package | Where it is used | License |
|---|---|---|
| `clipper2-ts` | `packages/core/src/geometry.ts` — every 2D boolean and offset | BSL-1.0 |
| `svgpath` | `packages/core/src/engrave/svgImport.ts` — SVG path data | MIT |
| `react`, `react-dom`, `three`, `@react-three/fiber`, `@react-three/drei`, `zustand` | `apps/web` — the editor | MIT |

**Clipper2** — 2D boolean operations (`booleanOpDWithPolyTree`) and offsetting
(`inflatePathsD`), which is where kerf compensation and the margin round a
pattern come from.
Copyright the Clipper2 authors (Angus Johnson, original C#; TypeScript port
by Jeremy Tribby, [countertype/clipper2-ts](https://github.com/countertype/clipper2-ts)),
Boost Software License 1.0. That license asks for one thing: its copyright
notice and license text travel with any copy of the code, whole or part,
changed or unchanged — which is what this section does. The license text
itself comes with the installed package, at
`node_modules/clipper2-ts/LICENSE`; keep it alongside any copy you distribute.
BSL-1.0 puts no restriction on this project's own MIT license, and the library
comes with no warranty. If you copy `geometry.ts` out of here, take the notice
with it.

**svgpath** — SVG path parsing and transforms. Copyright (c) 2013–2015
Vitaly Puzrin, MIT license.
