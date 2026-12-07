#!/usr/bin/env node
/*
 * Builds public/data/world-map.json for the Stats "Artist locations" map.
 *
 * Source: the countries layer of world_map.gpkg shipped with QGIS (Natural Earth based, public domain).
 * Prepare a coverage-simplified GeoJSON with GDAL 3.12+ (shared borders stay seamless), e.g.:
 *   ogr2ogr -f GPKG countries.gpkg "<QGIS>/resources/data/world_map.gpkg" countries -nln countries \
 *     -select iso_a2,NAME -where "iso_a2 <> 'AQ'" -nlt MULTIPOLYGON
 *   gdal vector simplify-coverage -i countries.gpkg -o countries.geojson -f GeoJSON \
 *     --lco COORDINATE_PRECISION=3 --tolerance 0.1
 * Then: node scripts/build-world-map.js countries.geojson
 *
 * Output: Equal Earth projection, SVG path strings in a fixed viewBox, keyed by ISO 3166-1 alpha-2.
 * Shapes without a valid code are kept as plain land. Tiny places also get a marker point so they
 * stay visible and clickable at page size.
 */
const fs = require('node:fs');
const path = require('node:path');

const input = process.argv[2];
if (!input) { console.error('Usage: node scripts/build-world-map.js <countries.geojson>'); process.exit(1); }
const output = path.join(__dirname, '../public/data/world-map.json');
const WIDTH = 1000;
const MARKER_BELOW = 6; // projected bounding-box size (viewBox units) under which a marker is added

const [A1, A2, A3, A4] = [1.340264, -0.081106, 0.000893, 0.003796];
const M = Math.sqrt(3) / 2;
function equalEarth(lon, lat) {
  const lambda = (lon * Math.PI) / 180;
  const theta = Math.asin(M * Math.sin((lat * Math.PI) / 180));
  const t2 = theta * theta, t6 = t2 * t2 * t2;
  return [
    (lambda * Math.cos(theta)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))),
    -theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2))
  ];
}
const scale = WIDTH / (2 * equalEarth(180, 0)[0]);

const features = JSON.parse(fs.readFileSync(input, 'utf8')).features.filter((f) => f.geometry);
const polygons = (geometry) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);
let top = Infinity, bottom = -Infinity;
const projected = features.map((feature) => {
  const rings = polygons(feature.geometry).flat().map((ring) => ring.map(([lon, lat]) => {
    const [x, y] = equalEarth(lon, lat);
    const point = [x * scale + WIDTH / 2, y * scale];
    top = Math.min(top, point[1]); bottom = Math.max(bottom, point[1]);
    return point;
  }));
  return { code: feature.properties.iso_a2, name: feature.properties.NAME, rings };
});

const round = (value) => Math.round(value * 10) / 10;
const pad = 4;
const height = round(bottom - top + pad * 2);
const shift = -top + pad;
// Relative commands with one decimal place keep the file small; rounding drift is avoided by
// computing each step from the rounded absolute positions.
const num = (value) => String(round(value)).replace(/^(-?)0./, '$1.');
function ringPath(ring) {
  const points = [];
  for (const [x, y] of ring) {
    const point = [Math.round(x * 10), Math.round((y + shift) * 10)];
    const last = points.at(-1);
    if (!last || last[0] !== point[0] || last[1] !== point[1]) points.push(point);
  }
  if (points.length > 1 && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1]) points.pop();
  if (points.length < 3) return '';
  let d = `M${num(points[0][0] / 10)} ${num(points[0][1] / 10)}l`;
  for (let i = 1; i < points.length; i++) {
    const dx = num((points[i][0] - points[i - 1][0]) / 10), dy = num((points[i][1] - points[i - 1][1]) / 10);
    d += `${i > 1 && !dx.startsWith('-') ? ' ' : ''}${dx}${dy.startsWith('-') ? '' : ' '}${dy}`;
  }
  return `${d}z`;
}

const countries = {};
const land = [];
for (const shape of projected) {
  const d = shape.rings.map(ringPath).join('');
  const valid = /^[A-Z]{2}$/.test(shape.code || '');
  if (!valid) { if (d) land.push(d); continue; }
  const xs = shape.rings.flat().map((p) => p[0]), ys = shape.rings.flat().map((p) => p[1] + shift);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const entry = countries[shape.code] || (countries[shape.code] = { name: shape.name || shape.code, d: '', box });
  entry.d += d;
  entry.box = [Math.min(entry.box[0], box[0]), Math.min(entry.box[1], box[1]), Math.max(entry.box[2], box[2]), Math.max(entry.box[3], box[3])];
}
for (const entry of Object.values(countries)) {
  const [x0, y0, x1, y1] = entry.box;
  if (Math.max(x1 - x0, y1 - y0) < MARKER_BELOW) entry.marker = [round((x0 + x1) / 2), round((y0 + y1) / 2)];
  delete entry.box;
}
const result = { source: 'QGIS world_map.gpkg (Natural Earth, public domain), coverage-simplified', projection: 'Equal Earth', width: WIDTH, height, land, countries };
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(result)}\n`);
console.log(`${Object.keys(countries).length} countries, ${land.length} unnamed shapes, ${Object.values(countries).filter((c) => c.marker).length} markers, ${fs.statSync(output).size} bytes → ${path.relative(process.cwd(), output)}`);
