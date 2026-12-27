# B4 Store Map · Japan

[Open the map](https://cremedebacuri.github.io/beyblade-b4-stores-map/) · [Official B4 directory](https://beyblade.takaratomy.co.jp/beyblade-x/event/shop.html)

An unofficial BEYBLADE X shop finder for Japan, in Japanese, English and Brazilian Portuguese. Shop names and addresses stay in Japanese so you can match them to the storefront.

## Using the map

- Start with a region. The number is the shop count. The red and blue segments show specialty shops and chain stores. Zoom in for prefectures, then individual locations. When pins overlap at street level, select the group to choose a shop from a short list.
- Search by store, address, phone, prefecture or common romanized place and brand names. Use the trophy to filter for S1. Use the bookmark to save a shop on this device.
- Enable **Map area** to follow the visible map as you pan. On mobile, tap **List** to see nearby results alongside the map, then expand the sheet for filters.
- Location is opt-in and distances are approximate, in a straight line. Coordinates are used locally. The street map requests the visible tiles from GSI Japan. Google Maps opens only when you follow a directions link.
- Use the link button to share a store. [Example in Akihabara](https://cremedebacuri.github.io/beyblade-b4-stores-map/#store=1087).

## Run locally

This is a static site. There is no build step, server-side API, map key or client secret. Serve the root directory over HTTP.

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Open [localhost](http://127.0.0.1:8000). Run `npm test` with Node.js 22.14 or later. No npm packages are required. GitHub Pages serves the root of `main`. All site assets use relative paths.

## Directory snapshot

The [Takara Tomy store search](https://beyblade.takaratomy.co.jp/beyblade-x/event/shop.html) listed 497 entries across 47 prefectures on 2026-12-27. The 460 matching IDs retain coordinates and classifications from the previous map. The 37 additional listings belong to retail chains. Their approximate positions come from the [Geospatial Information Authority of Japan](https://maps.gsi.go.jp/), using the listed addresses. The three coarser results are flagged in the interface. Positions are for orientation and may refer to the mall or address block.

The two shop types are editorial categories inherited from this project. They describe the type of retailer. No floor area is reported. S1 support follows the directory memo. Missing status stays unknown and extra notes are preserved, including future start dates. Confirm participation, hours and inventory before traveling.

To check for future changes, run `node tests/audit-directory.js`. This makes one request to the public directory and reports differences without writing files. Review added and moved addresses before updating `data/stores.json`. Keep the numeric ID stable for bookmarks and links. Prefecture numbers follow JIS order. Set `approx` on coarse pins. Update the snapshot date in the language file and this README after checking the changes.

## Map and credits

- The overview uses a local vector atlas derived from [Natural Earth](https://www.naturalearthdata.com/) public-domain 1:10m land, admin-1, roads, rivers and lakes. Paths in `data/atlas.json` are simplified SVG geometry, in thousandths of a degree in Web Mercator, centered at longitude 135 and projected latitude 38. The coastal bands are decorative.
- Street-level map © [国土地理院 · 地理院タイル](https://maps.gsi.go.jp/development/ichiran.html). The pale map is loaded on demand with a display adjustment to contrast and saturation. The overview, directory and shop cards can still work when the street tile provider is unavailable.
- [Leaflet 1.9.4](https://leafletjs.com/) is included locally under its [BSD license](vendor/leaflet/LICENSE). The marker grouping and collision handling are specific to this project.
- [Barlow and Barlow Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, Latin subsets under [SIL OFL 1.1](assets/Barlow-OFL.txt). The storefront symbols are illustrative.
- BEYBLADE X and B4 belong to their respective owners. This independent directory is not affiliated with Takara Tomy.
