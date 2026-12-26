# Kolkata evening walks · October and November 2026

On Android, open **Plan a journey → Try a practice journey → Route insights**. Use the gear to compare the fastest walk, a five-minute allowance and a ten-minute allowance. If you switch from Live to Practice, switch back in Settings before relying on real check-ins. A recorded walk simulates the position and alerts. Map tiles may still require a connection.

## Results for Esplanade to Victoria Memorial

These are **simulations**. Every distance to a place below is a straight-line distance to the nearest point in a limited sample. The mean weights longer route sections more heavily. Roads, crossings, gates, actual entrances, opening hours and staffing can change practical access.

| Extra time allowed | Selected walk | Recorded time | Distance | Mean police distance | Mean public place distance | Longest stretch over 350 m from a listed public place |
|---|---|---:|---:|---:|---:|---:|
| None | route-1 via Queensway | 37 min 35 s | 3.132 km | 839 m | 616 m | 3,132 m |
| 5 min | route-0 via Cathedral Road | 42 min 03 s | 3.505 km | 652 m | 391 m | 791 m |
| 10 min | route-2 via Camac Street | 47 min 13 s | 3.934 km | 520 m | 338 m | 791 m |

The five-minute choice adds 4 min 28 s. The ten-minute choice adds 9 min 38 s. Neither is a verified safest walk. A long gap can mean that the sample missed nearby venues. It does not show that the street is deserted or dangerous.

## What the files contain

- [Daily route table](../demo/kolkata_oct_nov_2026.csv) contains one simulated evening per route per day from 1 October through 30 November, 183 rows in total. The dates index a replay scenario. They do not date the original route recordings.
- [Section table](../demo/kolkata_sections.csv) contains 360 sampled edges of up to 50 m across the three walks. Shared stretches can occur on several walks. The zero-based edge index follows the bundled route geometry. Coordinates are midpoint longitude and latitude. The cell is a scenario seed. Locality type, houses and lamp counts are invented for practice.
- [Landmark table](../demo/kolkata_landmarks.json) links each place ID to a source. It includes three named police stations, eight hospital or healthcare locations and two metro points. Map coordinates come from the [3 October Kolkata extract](../evidence/kolkata/environment/manifest.json) and the OpenStreetMap points for [Maidan](https://mapcarta.com/N5421543288) and [Park Street](https://mapcarta.com/N5421528503) via Mapcarta. The same limited sample is used throughout both months. No historical availability is implied. Map data © [OpenStreetMap contributors, ODbL 1.0](https://www.openstreetmap.org/copyright). Walking geometry is recorded OpenRouteService foot-walking output.
- [Two dated news references](../evidence/kolkata/road_context_oct_nov_2026.csv) are separate from the simulation, crime evidence, route scores and alerts. The 3 October [Salt Lake report](https://timesofindia.indiatimes.com/city/kolkata/bmc-races-to-complete-salt-lake-road-repairs-before-mahalaya-deadline/articleshow/134646393.cms) described unfinished road repairs. On 15 November [traffic police requested lighting and surface improvements](https://timesofindia.indiatimes.com/city/kolkata/majerhat-death-cops-write-to-port-for-repairs/amp_articleshow/135841288.cms) in the Majerhat–Tartala area. Neither supplies dated observations for the demo route.

For station-to-place lookup, join the section columns `station` and `station_nearest_place` to the landmark IDs. Within this sample the nearest listed venue to Park Street Police Station is Royd Nursing Home (279 m), to Maidan Police Station it is Sambhunath Pandit Hospital (392 m), and to New Market Police Station it is GD Hospital and Diabetes Institute (836 m). These are approximate distances between map points. Do not use them to predict response times.

## How the comparison works

The [rehearsal engine](../api/src/rehearsal.js) samples each edge midpoint and assigns a hypothetical block type and counts from its coordinates. A deterministic outage pattern varies lamp operation by cell and day. A block represents approximately 0.001° of latitude and longitude. The daily working-lamp percentage and mean houses per cell are weighted by distance walked. Do not sum overlapping house counts across edges.

For each metre the illustrative weights are 30% lamp outage fraction, 25% distance to the nearest sampled hospital or metro point (capped at 500 m), 20% station distance (capped at 1,200 m), 15% scarcity of houses (up to 15 per cell) and 10% locality type (mixed use 0, park edge 0.5, open space 1). Add 0.2 times the longest uninterrupted gap over 350 m from those public places. The lowest mean daily total within the exact time limit wins. Walking time breaks ties. These assumptions are uncalibrated. The total has no interpretation as a probability. Fictional incident segments still drive the separate practice check-in exercise.

Regenerate both CSV files and the bundled Android plan with `node scripts/build_rehearsal.mjs` from the repository root. The API runs the same comparison only on the recorded Kolkata rehearsal. Do not load the CSV files as live incident or observation data.

## Limits of live data

The bundled Kolkata snapshot has 9,146 roads, 647 accepted places and 1,143 areas. Road geometry covers the Salt Lake pilot. Only 114 road objects have lighting tags (110 yes, 4 no). This is a count of mapped objects, not a percentage of street kilometres. The [OSM lighting key](https://wiki.openstreetmap.org/wiki/Lit) describes mapped lighting. It cannot confirm a working lamp tonight. The broader police and hospital inventory includes facilities other than public stations. The ten news records are area context with zero admitted street incidents and zero current observations.

I found no complete public, date-matched streetlight uptime, dwelling-count and public-access history for the two months. [KMC lighting services](https://www.kmcgov.in/KMCPortal/jsp/KMCStreetLight.jsp) provide a reporting channel. [Kolkata Police](https://kolkatapolice.gov.in/know-police-station/) publishes station and jurisdiction information. To support a real comparison, request dated pole outages and repairs from the relevant municipal authority, aggregate residential building counts without household identifiers, verified public entrances, opening hours and route connections. Field-check a sample of both well-mapped and poorly mapped streets. Keep missing data unknown and expire old observations.
