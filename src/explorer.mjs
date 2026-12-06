export function explorer(file, graph) {
  const input = JSON.stringify([file, graph]).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OntoVibe · Explorer</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f6f8;color:#192637;font:15px Arial,sans-serif}
header,main{max-width:1460px;margin:auto;padding:0 4%}header,.row,button{display:flex;align-items:center;justify-content:space-between}
header{height:72px;font-size:20px;letter-spacing:-.6px}header b{display:flex;gap:10px;align-items:center}header i{background:#113c38;border-radius:9px;padding:7px 10px;font: bold 18px monospace;color:#9ff4ca}
small,code,.label{font:13px monospace;letter-spacing:0;color:#596b7b}.label{font:bold 11px Arial;letter-spacing:1.5px;text-transform:uppercase}
h1{font-size:34px;letter-spacing:-1.3px;margin:10px 0 22px}h2{font-size:17px;letter-spacing:-.4px;margin:0}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 335px;gap:18px}
section,aside{background:white;border:1px solid #dce2e7;border-radius:15px;overflow:hidden;box-shadow:0 2px 3px #20304205}
section+section{margin-top:18px}.bar{padding:20px 22px;border-bottom:1px solid #e6e9ed}
#map{background:radial-gradient(#dce3e8 .85px, transparent 1px) 0 0/16px 16px}
svg{width:100%;display:block}g[role]{cursor:pointer;outline:none}g[role]:is(:hover,:focus) rect{stroke:#e18737;stroke-width:3}
aside{padding:24px}hr{border:0;border-top:1px solid #e6e9ed;margin:22px 0}
h3{font-size:25px;letter-spacing:-.8px;margin:9px 0 16px}
button{width:100%;background:#0a715d;color:white;border:0;border-radius:8px;margin:8px 0;padding:13px;font:bold 14px monospace;cursor:pointer}
button span{font:13px Arial}button:disabled{cursor:default;color:#768291;background:#f2f4f6;font-weight:400}
#reset{width:auto;color:#0a715d;background:#ebf6f1;margin:0;padding:8px 12px;font: bold 13px Arial}
#history{line-height:1.9;font:14px/1.9 monospace;color:#196455;overflow-wrap:anywhere}
#fields{line-height:1.9}.pill{background:#dcf5eb;color:#075848;border-radius:16px;padding:7px 12px;font:bold 13px monospace}
footer{padding:16px 0;color:#5d6d79;font-size:13px}#fields code{max-width:60%;overflow-wrap:anywhere}
@media(max-width:950px){.grid{grid-template-columns:1fr}h1{font-size:26px}.bar{flex-wrap:wrap;gap:10px}section{overflow:auto}svg{min-width:680px}}
</style>
<header><b><i>◇</i> OntoVibe</b><code id="file"></code></header>
<main><div class="row"><h1 id="title"></h1><small id="counts"></small></div>
<div class="grid"><div><section><div class="row bar"><h2>Object graph</h2><small>Select an object to inspect</small></div><div id="map"></div></section>
<section><div class="row bar"><h2 id="life"></h2><div class="row" style="gap:15px"><span class="pill" id="state"></span><button id="reset">↺ Reset</button></div></div><div id="flow"></div></section></div>
<aside><div class="label">Object inspector</div><h3 id="selected"></h3><div id="fields"></div><hr><div class="label">Simulate action</div><div id="actions"></div><hr><div class="label">Event trace</div><div id="history"></div></aside></div>
<footer>Simulation uses lifecycle edges. Business guards and storage run in Effect.</footer></main>
<script>(${browser.toString()})(...${input})</script></html>`;
}
function browser(file, graph) {
  const $ = (id) => document.getElementById(id);
  const of = (k) => graph.filter((x) => x.kind === k);
  const objects = of("object"),
    links = of("link");
  if (objects.length === 3) {
    const center = objects.findIndex(
      (o) =>
        links.filter((l) => l.source === o.name || l.target === o.name)
          .length === 2,
    );
    if (center >= 0) objects.splice(1, 0, objects.splice(center, 1)[0]);
  }
  const title = file.split("/").pop().split(".")[0];
  $("title").textContent =
    {
      ecommerce: "Order fulfillment",
      clinical: "Encounter & bed assignment",
      logistics: "Freight operations",
    }[title] ?? title;
  $("file").textContent = file;
  $("counts").textContent =
    objects.length +
    " objects  /  " +
    links.length +
    " links  /  " +
    of("action").length +
    " actions";
  const models = new Map();
  let current = objects.find((x) => x.lifecycle) ?? objects[0];
  function svg(id, h, body) {
    $(id).innerHTML =
      '<svg viewBox="0 0 900 ' +
      h +
      '"><defs><marker id="' +
      id +
      'arr" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#788f9e"/></marker></defs>' +
      body +
      "</svg>";
  }
  function text(
    x,
    y,
    s,
    color = "#223448",
    size = 14,
    anchor = "middle",
    weight = 500,
  ) {
    return (
      '<text x="' +
      x +
      '" y="' +
      y +
      '" text-anchor="' +
      anchor +
      '" fill="' +
      color +
      '" font-size="' +
      size +
      '" font-weight="' +
      weight +
      '">' +
      String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;") +
      "</text>"
    );
  }
  const box = (x, y, w, h, bg, stroke, r = 10) =>
    '<rect x="' +
    x +
    '" y="' +
    y +
    '" width="' +
    w +
    '" height="' +
    h +
    '" rx="' +
    r +
    '" fill="' +
    bg +
    '" stroke="' +
    stroke +
    '"/>';
  const line = (path, id) =>
    '<path d="' +
    path +
    '" stroke="#788f9e" stroke-width="1.7" fill="none" marker-end="url(#' +
    id +
    'arr)"/>';
  function render() {
    if (!current) {
      $("map").textContent = "No objects";
      return;
    }
    const m = of("lifecycle").find((x) => x.name === current.lifecycle);
    if (!models.has(current))
      models.set(current, { state: m?.initial, events: [] });
    const model = models.get(current),
      state = model.state;
    const pos = new Map();
    const cols = objects.length === 4 ? 2 : Math.min(3, objects.length);
    const h = Math.ceil(objects.length / cols) * 195 + 36;
    objects.forEach((o, i) =>
      pos.set(o.name, [
        (((i % cols) + 0.5) * 900) / cols,
        115 + 195 * Math.floor(i / cols),
      ]),
    );
    let nodes = "",
      edges = "";
    for (const l of links) {
      const [x, y] = pos.get(l.source),
        [u, v] = pos.get(l.target);
      const dx = Math.sign(u - x),
        dy = Math.sign(v - y);
      const a = x + dx * 102,
        b = y + dy * 56,
        c = u - dx * 105,
        d = v - dy * 59;
      const mid = (a + c) / 2 + (dx === 0 ? 57 : 0),
        base = (b + d) / 2 + (dx === 0 ? 6 : 0);
      edges +=
        line("M" + a + " " + b + "L" + c + " " + d, "map") +
        box(mid - 43, base - 32, 86, 20, "#f5f8fa", "none") +
        text(mid, base - 18, l.name, "#385468", 13, "middle", 600) +
        text(
          mid,
          base + 20,
          { oneToMany: "1 : N", oneToOne: "1 : 1", manyToMany: "N : N" }[
            l.cardinality
          ],
          "#526b7e",
          12,
        );
    }
    for (const o of objects) {
      const [x, y] = pos.get(o.name),
        active = o === current;
      nodes +=
        '<g tabindex="0" role="button" aria-label="' +
        o.name +
        '">' +
        box(
          x - 102,
          y - 56,
          204,
          112,
          active ? "#103f3b" : "white",
          active ? "#103f3b" : "#bacbd4",
        ) +
        text(
          x - 84,
          y - 26,
          o.name,
          active ? "#fff" : "#162b3c",
          17,
          "start",
          700,
        ) +
        text(
          x - 84,
          y + 1,
          "◇  " + o.id,
          active ? "#9df4ce" : "#167863",
          14,
          "start",
        ) +
        text(
          x - 84,
          y + 27,
          o.fields
            .slice(1, 3)
            .map((f) => f.name)
            .join("  ·  ")
            .slice(0, 25),
          active ? "#d7ece8" : "#5d6f80",
          13,
          "start",
        ) +
        "</g>";
    }
    svg("map", h, edges + nodes);
    document.querySelectorAll("#map g").forEach((g, i) => {
      g.onclick = () => {
        current = objects[i];
        render();
      };
      g.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") g.onclick();
      };
    });
    $("selected").textContent = current.name;
    $("fields").replaceChildren();
    for (const f of [
      ...current.fields,
      ...(current.variants.find((v) => v.name === state)?.fields ?? []),
    ]) {
      const row = document.createElement("div"),
        type = document.createElement("code");
      row.className = "row";
      type.textContent = f.type;
      row.append(f.name, type);
      $("fields").append(row);
    }
    $("life").textContent = m ? m.name + "  /  Lifecycle" : "No lifecycle";
    $("state").textContent = state ?? "Static object";
    $("reset").disabled = !m;
    $("reset").onclick = () => {
      models.delete(current);
      render();
    };
    $("actions").replaceChildren();
    $("history").textContent = model.events.join(" → ") || "No events yet";
    $("flow").replaceChildren();
    if (!m) return;
    const w = 900 / m.states.length,
      center = (s) => (m.states.indexOf(s) + 0.5) * w;
    let flow = "";
    for (const [i, [a, b]] of m.edges.entries()) {
      const x = center(a),
        y = center(b),
        direct = y - x === w;
      const level =
        15 +
        ((m.states.length -
          Math.abs(m.states.indexOf(a) - m.states.indexOf(b))) %
          3) *
          22;
      flow += line(
        direct
          ? "M" + (x + 59) + " 110H" + (y - 61)
          : "M" + x + " 87V" + level + "H" + y + "V85",
        "flow",
      );
    }
    for (const s of m.states) {
      const x = center(s),
        active = state === s;
      flow +=
        box(
          x - 58,
          88,
          116,
          44,
          active ? "#08735e" : "#f7f9fb",
          active ? "#08735e" : "#cad6de",
          22,
        ) + text(x, 115, s, active ? "white" : "#334759", 14, "middle", 600);
      if (active) flow += text(x, 158, "CURRENT", "#08735e", 10, "middle", 700);
    }
    svg("flow", 181, flow);
    for (const a of of("action").filter((a) => a.entity === current.name)) {
      const btn = document.createElement("button"),
        dest = document.createElement("span");
      dest.textContent = "→ " + a.to;
      btn.append(a.name, dest);
      btn.disabled = !a.from.includes(state);
      btn.onclick = () => {
        model.state = a.to;
        model.events.push(a.event);
        render();
      };
      $("actions").append(btn);
    }
  }
  render();
}
