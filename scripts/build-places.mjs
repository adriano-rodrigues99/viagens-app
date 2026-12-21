// Gera src/lib/places.json a partir do airports.csv do OurAirports (domínio público).
import { writeFileSync } from "node:fs";

const CSV_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const csv = await (await fetch(CSV_URL)).text();

// shortcut: parser CSV mínimo com aspas; suficiente para este arquivo.
function parse(text) {
  const rows = [];
  let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

const [head, ...rows] = parse(csv);
const ix = Object.fromEntries(head.map((h, i) => [h, i]));
const places = rows
  .filter((r) => r[ix.scheduled_service] === "yes" && r[ix.iata_code])
  .map((r) => ({
    code: r[ix.iata_code],
    name: r[ix.name],
    city: r[ix.municipality],
    country: r[ix.iso_country],
    kind: "airport",
  }));

const cities = [
  { code: "RIO", name: "Rio de Janeiro", city: "Rio de Janeiro", country: "BR", kind: "city" },
  { code: "SAO", name: "São Paulo", city: "São Paulo", country: "BR", kind: "city" },
  { code: "BUE", name: "Buenos Aires", city: "Buenos Aires", country: "AR", kind: "city" },
];

writeFileSync(new URL("../src/lib/places.json", import.meta.url), JSON.stringify([...cities, ...places]));
console.log(`${places.length} aeroportos + ${cities.length} cidades`);
