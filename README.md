# B4 Store Map · Japan

[Open the map](https://cremedebacuri.github.io/beyblade-b4-stores-map/) · [Official B4 directory](https://beyblade.takaratomy.co.jp/beyblade-x/event/shop.html)

An unofficial BEYBLADE X shop finder for Japan. The interface opens in Japanese, with English and Brazilian Portuguese available in the language selector. Your choice is saved on this device. Shop names and addresses stay in Japanese so you can match them to the storefront.

## Using the map

- Start with a region. The number is the shop count. The red and blue segments show specialty shops and chain stores. Zoom in for prefectures, then individual locations. When pins overlap at street level, select the group to choose a shop from a short list.
- Search by store, address, phone, prefecture or common romanized place and brand names. Use the trophy to filter for S1. Use the bookmark to save a shop on this device.
- On an unfiltered map, zooming to city level enables **Map area**. The list shows the visible count and the total. Toggle it off to keep browsing the full list while panning. On a phone, tap **List** for the half-height sheet, drag its handle for filters or tap **Map** to collapse it. Tap the search field to go straight to the full list.
- Location is opt-in and distances are approximate, in a straight line. Coordinates are used locally. OpenFreeMap receives requests for vector tiles around the visible area and your destination, which can reveal the approximate area you are viewing. Google Maps opens only when you follow a directions link.
- Use the link button to share a store. [Example in Akihabara](https://cremedebacuri.github.io/beyblade-b4-stores-map/#store=1087).

## Run locally

This is a static site. There is no build step, server-side API, map key or client secret. Serve the root directory over HTTP.

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Open [localhost](http://127.0.0.1:8000). Run `npm test` with Node.js 22.14 or later. No npm packages are required. GitHub Pages serves the root of `main`. All site assets use relative paths.

## Navigation and rendering

- The camera keeps the wheel anchor under the pointer, and zooms out between distant stores. A new pointer gesture interrupts it. Reduced motion skips interpolation and crossfades. The adapter in `src/camera.js` uses private movement methods of the pinned Leaflet version. Check wheel, double-click, keyboard, pinch and drag before upgrading Leaflet.
- The canvas stays full size under the directory. The unobstructed map rectangle sets the target and the result bounds. One coarser layer is cached for pans. A worker decodes and paints street tiles, with a main-thread fallback for browsers without OffscreenCanvas. The page only needs its local assets and the OpenFreeMap tile host. No geolocation prompt is initiated on load.
- To check the motion, select Kanto, then a shop. Tap Back, start another trip, interrupt it with a drag and verify the earlier flight stays cancelled. On mobile, pause at the end of a pinch before lifting both fingers. Returning to the national view should restore all 497 results on an unfiltered map. Also test offline tile failure, retry and reduced motion.

## Directory snapshot

The [Takara Tomy store search](https://beyblade.takaratomy.co.jp/beyblade-x/event/shop.html) listed 497 entries across 47 prefectures on 2026-12-27. The 460 matching IDs retain coordinates and classifications from the previous map. The 37 additional listings belong to retail chains. Their approximate positions come from the [Geospatial Information Authority of Japan](https://maps.gsi.go.jp/), using the listed addresses. The three coarser results are flagged in the interface. Positions are for orientation and may refer to the mall or address block.

The two shop types are editorial categories inherited from this project. They describe the type of retailer. No floor area is reported. S1 support follows the directory memo. Missing status stays unknown and extra notes are preserved, including future start dates. Confirm participation, hours and inventory before traveling.

To check for future changes, run `node tests/audit-directory.js`. This makes one request to the public directory and reports differences without writing files. Review added and moved addresses before updating `data/stores.json`. Keep the numeric ID stable for bookmarks and links. Prefecture numbers follow JIS order. Set `approx` on coarse pins. Update the snapshot date in the language file and this README after checking the changes.

## Map and credits

- The overview uses a local vector atlas derived from [Natural Earth](https://www.naturalearthdata.com/) public-domain 1:10m land, admin-1, roads, rivers and lakes. Paths in `data/atlas.json` are simplified SVG geometry, in thousandths of a degree in Web Mercator, centered at longitude 135 and projected latitude 38. The startup image in `data/overview.webp` adds [Natural Earth shaded relief](https://www.naturalearthdata.com/downloads/50m-raster-data/50m-shaded-relief/). To regenerate it, decode the 1:50m relief raster to 8-bit grayscale and crop 2160 × 1500 samples from pixel (8520, 960) of the 10800 × 5400 image. Call `renderOverview(atlas, bytes).toDataURL('image/webp', 0.92)` from a browser with the parsed atlas and the north-up crop as a Uint8Array. Without WebP the same vector paths are drawn locally with flat fills.
- At street level, [OpenFreeMap](https://openfreemap.org/) serves vector tiles using the [© OpenMapTiles](https://openmaptiles.org/) schema with [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) data. The site loads the current tile URL on demand. Canvas draws roads, rail, parks and water. The map reserves room for shop markers before adding a limited set of station and area names. If tiles fail, the overview, directory and shop cards remain available.
- The local [decoder](vendor/vector/decoder.js) bundles @mapbox/vector-tile 2.0.4, @mapbox/point-geometry 1.1.0 and pbf 4.0.1. See [their licenses](vendor/vector/LICENSES.txt). To reproduce it, bundle the following entry with esbuild 0.25.12 and the flags `--bundle --format=esm --minify`.

```js
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
export const decode = bytes => new VectorTile(new Pbf(bytes)).layers;
```

- [Leaflet 1.9.4](https://leafletjs.com/) is included locally under its [BSD license](vendor/leaflet/LICENSE). The marker grouping and collision handling are specific to this project.
- The current UI uses system fonts. Legacy [Barlow and Barlow Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, Latin subsets under [SIL OFL 1.1](assets/Barlow-OFL.txt). The shop list mirrors the map markers, with a vermilion circle for a specialty shop and a blue square for a chain.
- BEYBLADE X and B4 belong to their respective owners. This independent directory is not affiliated with Takara Tomy.
