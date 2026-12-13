/* =====================================================================
 * NBA Player Value vs. Salary
 * CS 4460 Lab 6 Final Project
*/

// Chart sizes
const SCATTER = { width: 740, height: 580, margin: { top: 44, right: 20, bottom: 50, left: 60 } };
const BARS    = { width: 460, height: 420, margin: { top: 6, right: 100, bottom: 40, left: 160 } };

const TOP_N        = 15;  // how many players to show in the ranked bar chart
const N_LABELS     = 5;   // how many top bargains get a name label on the scatter
const PEER_RANGE_M = 3;   // details mini-chart: "peers" earn within ±$3M
const DURATION     = 600; // transition length (ms)

// metric dropdown
const METRIC_LABELS = {
  VORP: "Value Over Replacement Player",
  WS:   "Win Shares",
  BPM:  "Box Plus/Minus",
  PER:  "Player Efficiency Rating"
};

const POSITIONS = ["PG", "SG", "SF", "PF", "C"];
const POSITION_NAMES = {
  PG: "Point guard", SG: "Shooting guard", SF: "Small forward",
  PF: "Power forward", C: "Center"
};

// color per position
const positionColor = d3.scaleOrdinal()
  .domain(POSITIONS)
  .range(["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#D55E00"]);

// Everything the user can change lives here. update() reads from this.
const DEFAULT_STATE = {
  metric:     "VORP",
  position:   "All",
  team:       "All",
  minMinutes: 500,
  search:     "",
  sortOrder:  "best",   // "best" | "worst"
  selectedId: null      // player id clicked by the user
};
const state = { ...DEFAULT_STATE };

let allPlayers = [];    // joined + cleaned data, filled in by loadData()


// data cleaning

// strip $
function parseMoney(str) {
  if (!str) return NaN;
  return +str.replace(/[$,]/g, "");
}

// Lowercase and strip accents
function normalizeName(str) {
  return str.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

async function loadData() {
  // Salaries csv
  // drop that first line then parse normally.
  const salaryText = await d3.text("data/salaries.csv");
  const salaryRows = d3.csvParse(salaryText.split("\n").slice(1).join("\n"));

  // Some players appear twice with the same 2026-27 number keeping the first row per player id.
  const salaryById = new Map();
  salaryRows.forEach(r => {
    const id = r["-9999"];
    if (!id || salaryById.has(id)) return;
    salaryById.set(id, {
      salary:     parseMoney(r["2026-27"]),
      guaranteed: parseMoney(r["Guaranteed"]),
      salaryTeam: r["Tm"]
    });
  });

  // Advanced stats
  const statRows = await d3.csv("data/stats.csv");

  // Traded players have a "2TM"/"3TM" total row FIRST, then one row per team.
  // Keeping only the first row per id gives us their full-season totals.
  const seen = new Set();
  const players = [];
  statRows.forEach(r => {
    const id = r["Player-additional"];
    if (!id || id === "-9999" || seen.has(id)) return;
    seen.add(id);

    const pay = salaryById.get(id);
    if (!pay || isNaN(pay.salary)) return;   // no 2026-27 salary -> can't compute value

    players.push({
      id,
      name:   r.Player,
      searchName: normalizeName(r.Player),
      age:    +r.Age,
      team:   r.Team,
      salaryTeam: pay.salaryTeam,
      pos:    r.Pos,
      games:  +r.G,
      minutes:+r.MP,
      PER:    +r.PER,
      TS:     +r["TS%"],
      USG:    +r["USG%"],
      WS:     +r.WS,
      BPM:    +r.BPM,
      VORP:   +r.VORP,
      awards: r.Awards,
      salary: pay.salary,
      salaryM: pay.salary / 1e6, // salary in millions, nicer for axes
      guaranteed: pay.guaranteed
    });
  });

  console.log(`Loaded ${players.length} players with both stats and a 2026-27 salary`);
  return players;
}


/*
 * VALUE CALCULATION
 *
 * "Worth the most compared to cost" = how much MORE production a player
 * gives than a typical player at the same salary.
 *
 *   1. Fit a line:  metric ≈ a + b * salaryM   (least squares, on all
 *      players over the minutes threshold — see update())
 *   2. value = actual metric − predicted metric   (the residual)
 *      value > 0  -> underpaid / bargain    (above the trend line)
 *      value < 0  -> overpaid               (below the trend line)
 *
 * Cant just divide metric / salary bc min salary players with tiny stats get
 * huge ratios and dominate the ranking. The residual avoids that.
 */

function linearFit(data, xKey, yKey) {
  const xMean = d3.mean(data, d => d[xKey]);
  const yMean = d3.mean(data, d => d[yKey]);
  let num = 0, den = 0;
  data.forEach(d => {
    num += (d[xKey] - xMean) * (d[yKey] - yMean);
    den += (d[xKey] - xMean) ** 2;
  });
  const slope = den === 0 ? 0 : num / den;
  return { slope, intercept: yMean - slope * xMean };
}

// Adds .expected and .value to each player for the chosen metric.
function computeValue(players, metric) {
  // Clear old values first so players outside the fit never show stale numbers
  allPlayers.forEach(d => { d.expected = NaN; d.value = NaN; });

  const fit = linearFit(players, "salaryM", metric);
  players.forEach(d => {
    d.expected = fit.intercept + fit.slope * d.salaryM;
    d.value    = d[metric] - d.expected;
  });
  return fit;   // returned so the scatterplot can draw the trend line
}


// controls

function setupControls() {
  // Fill the team dropdown from the data (salary team = current team)
  const teams = Array.from(new Set(allPlayers.map(d => d.salaryTeam))).sort();
  d3.select("#team-select")
    .selectAll("option.team")
    .data(teams)
    .join("option")
      .attr("class", "team")
      .attr("value", d => d)
      .text(d => d);

  d3.select("#metric-select").on("change", e => { state.metric = e.target.value; update(); });
  d3.select("#position-select").on("change", e => { state.position = e.target.value; update(); });
  d3.select("#team-select").on("change", e => { state.team = e.target.value; update(); });

  d3.select("#minutes-slider").on("input", e => {
    state.minMinutes = +e.target.value;
    d3.select("#minutes-label").text(state.minMinutes);
    update();
  });

  d3.select("#player-search").on("input", e => {
    state.search = normalizeName(e.target.value.trim());
    update();
  });

  d3.selectAll("#sort-toggle button").on("click", function () {
    state.sortOrder = this.dataset.sort;
    update();
  });

  d3.select("#reset-button").on("click", () => {
    Object.assign(state, DEFAULT_STATE);
    update();
  });

  // Escape clears the selected player
  d3.select(window).on("keydown", e => {
    if (e.key === "Escape" && state.selectedId) { state.selectedId = null; update(); }
  });
}

// Keeps the HTML inputs in sync with state
function syncControls() {
  d3.select("#metric-select").property("value", state.metric);
  d3.select("#position-select").property("value", state.position);
  d3.select("#team-select").property("value", state.team);
  d3.select("#minutes-slider").property("value", state.minMinutes);
  d3.select("#minutes-label").text(state.minMinutes);
  if (state.search === "") d3.select("#player-search").property("value", "");
  d3.selectAll("#sort-toggle button")
    .classed("active", function () { return this.dataset.sort === state.sortOrder; });
  d3.select("#bar-title").text(state.sortOrder === "best" ? "Best Value Contracts" : "Worst Value Contracts");
}

// Applies the current filters to allPlayers
function getFilteredData() {
  return allPlayers.filter(d =>
    d.minutes >= state.minMinutes &&
    (state.position === "All" || d.pos === state.position) &&
    (state.team === "All" || d.salaryTeam === state.team)
  );
}

// True if the player matches the search box (or the search box is empty)
function matchesSearch(d) {
  return state.search === "" || d.searchName.includes(state.search);
}


//scatterplot

const scatterSvg = d3.select("#scatter")
  .attr("width", SCATTER.width)
  .attr("height", SCATTER.height);

const scatterInnerW = SCATTER.width  - SCATTER.margin.left - SCATTER.margin.right;
const scatterInnerH = SCATTER.height - SCATTER.margin.top  - SCATTER.margin.bottom;

const scatterG = scatterSvg.append("g")
  .attr("transform", `translate(${SCATTER.margin.left},${SCATTER.margin.top})`);

// Clip path so the shading / trend line never spill outside the plot area
scatterSvg.append("defs").append("clipPath").attr("id", "plot-clip")
  .append("rect").attr("width", scatterInnerW).attr("height", scatterInnerH);

const xScale = d3.scaleLinear().range([0, scatterInnerW]);
const yScale = d3.scaleLinear().range([scatterInnerH, 0]);
const rScale = d3.scaleSqrt().range([2, 9]);   // circle AREA ∝ minutes played

// Layer order
const backgroundRect = scatterG.append("rect")
  .attr("class", "plot-bg")
  .attr("width", scatterInnerW).attr("height", scatterInnerH)
  .on("click", () => { state.selectedId = null; update(); });  // click empty space = deselect

const shadeG   = scatterG.append("g").attr("clip-path", "url(#plot-clip)").attr("pointer-events", "none");
const shadeAbove = shadeG.append("path").attr("class", "shade-bargain");
const shadeBelow = shadeG.append("path").attr("class", "shade-overpaid");

const xGridG = scatterG.append("g").attr("class", "grid")
  .attr("transform", `translate(0,${scatterInnerH})`);
const yGridG = scatterG.append("g").attr("class", "grid");

const xAxisG = scatterG.append("g").attr("class", "axis")
  .attr("transform", `translate(0,${scatterInnerH})`);
const yAxisG = scatterG.append("g").attr("class", "axis");

scatterG.append("text").attr("class", "axis-label")
  .attr("x", scatterInnerW / 2).attr("y", scatterInnerH + 40)
  .attr("text-anchor", "middle")
  .text("2026-27 Salary ($ millions)");

const yLabel = scatterG.append("text").attr("class", "axis-label")
  .attr("transform", "rotate(-90)")
  .attr("x", -scatterInnerH / 2).attr("y", -45)
  .attr("text-anchor", "middle");

const trendLine   = scatterG.append("line").attr("class", "trend").attr("clip-path", "url(#plot-clip)");
const regionLabelG = scatterG.append("g").attr("pointer-events", "none");
const bargainText  = regionLabelG.append("text").attr("class", "region-label bargain").text("▲ Bargain: above the fair-price line");
const overpaidText = regionLabelG.append("text").attr("class", "region-label overpaid").text("▼ Overpaid: below the line");

const pointsG = scatterG.append("g").attr("class", "points");
const labelsG = scatterG.append("g").attr("class", "point-labels").attr("pointer-events", "none");
const emptyMsg = scatterG.append("text").attr("class", "empty-msg")
  .attr("x", scatterInnerW / 2).attr("y", scatterInnerH / 2).attr("text-anchor", "middle");

// Legend
const legendG = scatterSvg.append("g")
  .attr("class", "legend")
  .attr("transform", `translate(${SCATTER.margin.left}, 16)`);

function drawLegend() {
  legendG.append("text").attr("class", "legend-title").attr("y", 4).text("Position:");

  // Position filter
  const items = legendG.selectAll("g.legend-item")
    .data(POSITIONS)
    .join("g")
      .attr("class", "legend-item")
      .attr("transform", (d, i) => `translate(${62 + i * 46}, 0)`)
      .on("click", (e, pos) => {
        state.position = state.position === pos ? "All" : pos;
        update();
      });
  items.append("title").text(d => `${POSITION_NAMES[d]} — click to filter`);
  items.append("circle").attr("r", 6).attr("fill", d => positionColor(d));
  items.append("text").attr("x", 10).attr("y", 4).text(d => d);

  // Size legend
  const size = legendG.append("g").attr("transform", "translate(310, 0)");
  size.append("circle").attr("class", "size-key").attr("r", rScale.range()[0] + 1);
  size.append("circle").attr("class", "size-key").attr("cx", 16).attr("r", rScale.range()[1]);
  size.append("text").attr("x", 30).attr("y", 4).text("size = minutes played");

  // Trend line legend
  const tl = legendG.append("g").attr("transform", "translate(470, 0)");
  tl.append("line").attr("class", "trend").attr("x1", 0).attr("x2", 28);
  tl.append("text").attr("x", 34).attr("y", 4).text("fair price (league trend)");
}

function drawScatter(data, fit) {
  const metric = state.metric;

  // Scales + axes
  // x domain uses ALL players so the salary axis doesn't jump when filtering
  xScale.domain([0, d3.max(allPlayers, d => d.salaryM)]).nice();
  const yExtent = d3.extent(data, d => d[metric]);
  yScale.domain(yExtent[0] === undefined ? [0, 1] : yExtent).nice();
  rScale.domain([0, d3.max(allPlayers, d => d.minutes)]);

  xAxisG.transition().duration(DURATION).call(d3.axisBottom(xScale).tickFormat(d => `$${d}M`));
  yAxisG.transition().duration(DURATION).call(d3.axisLeft(yScale));
  xGridG.transition().duration(DURATION).call(d3.axisBottom(xScale).tickSize(-scatterInnerH).tickFormat(""));
  yGridG.transition().duration(DURATION).call(d3.axisLeft(yScale).tickSize(-scatterInnerW).tickFormat(""));
  yLabel.text(`${METRIC_LABELS[metric]} (${metric}), 2025-26`);

  emptyMsg.text(data.length ? "" : "No players match these filters.");

  // Trend ("fair price") line across the whole salary range
  const [x0, x1] = xScale.domain();
  const fitOk = isFinite(fit.intercept) && isFinite(fit.slope);
  const lineY = x => yScale(fit.intercept + fit.slope * x);

  trendLine.transition().duration(DURATION)
    .attr("opacity", fitOk ? 1 : 0)
    .attr("x1", xScale(x0)).attr("y1", fitOk ? lineY(x0) : 0)
    .attr("x2", xScale(x1)).attr("y2", fitOk ? lineY(x1) : 0);

  // Shade above the line (bargain) and below it (overpaid) clip path trims them.
  const BIG = 5000;
  const yA = fitOk ? lineY(x0) : 0, yB = fitOk ? lineY(x1) : 0;
  shadeAbove.transition().duration(DURATION)
    .attr("opacity", fitOk ? 1 : 0)
    .attr("d", `M0,${yA}L${scatterInnerW},${yB}L${scatterInnerW},${-BIG}L0,${-BIG}Z`);
  shadeBelow.transition().duration(DURATION)
    .attr("opacity", fitOk ? 1 : 0)
    .attr("d", `M0,${yA}L${scatterInnerW},${yB}L${scatterInnerW},${BIG}L0,${BIG}Z`);

  // Region labels sit just above / below the right end of the line
  const clampY = y => Math.max(14, Math.min(scatterInnerH - 6, y));
  bargainText.transition().duration(DURATION)
    .attr("opacity", fitOk ? 1 : 0)
    .attr("x", scatterInnerW - 6).attr("y", clampY(yB - 10));
  overpaidText.transition().duration(DURATION)
    .attr("opacity", fitOk ? 1 : 0)
    .attr("x", scatterInnerW - 6).attr("y", clampY(yB + 20));

  // Circles. Big (high-minute) circles first so small ones stay hoverable
  const sorted = data.slice().sort((a, b) => b.minutes - a.minutes);

  pointsG.selectAll("circle")
    .data(sorted, d => d.id)
    .join(
      enter => enter.append("circle")
        .attr("cx", d => xScale(d.salaryM))
        .attr("cy", d => yScale(d[metric]))
        .attr("r", 0)
        .call(e => e.transition().duration(DURATION).attr("r", d => rScale(d.minutes))),
      update => update.call(u => u.transition().duration(DURATION)
        .attr("cx", d => xScale(d.salaryM))
        .attr("cy", d => yScale(d[metric]))
        .attr("r", d => rScale(d.minutes))),
      exit => exit
        .attr("pointer-events", "none")
        .call(x => x.transition().duration(DURATION / 2).attr("r", 0).remove())
    )
      .attr("fill", d => positionColor(d.pos))
      // Interaction
      .on("mouseover", (event, d) => { showTooltip(event, d); setHover(d.id); })
      .on("mousemove", moveTooltip)
      .on("mouseout",  () => { hideTooltip(); setHover(null); })
      .on("click",     (event, d) => selectPlayer(d.id))
      // Search highlighting + selection
      .classed("dimmed",   d => !matchesSearch(d))
      .classed("selected", d => d.id === state.selectedId)
      .order();

  // Keep the selected player on top of everything else
  pointsG.selectAll("circle.selected").raise();

  // Name labels for the top bargains (+ the selected player)
  drawScatterLabels(data, metric);
}

// Labels the N best bargains (and the selected player) by name.
function drawScatterLabels(data, metric) {
  const labelled = data
    .filter(d => d.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, N_LABELS);
  const sel = data.find(d => d.id === state.selectedId);
  if (sel && !labelled.includes(sel)) labelled.push(sel);

  // Compute pixel positions
  const pos = labelled.map(d => {
    const cx = xScale(d.salaryM), cy = yScale(d[metric]), r = rScale(d.minutes);
    const right = cx < scatterInnerW - 150;       // put label left of dot near the right edge
    return { d, x: right ? cx + r + 4 : cx - r - 4, y: cy + 4, anchor: right ? "start" : "end" };
  }).sort((a, b) => a.y - b.y);

  // each label at least 13px below the previous one
  for (let i = 1; i < pos.length; i++) {
    if (pos[i].y - pos[i - 1].y < 13) pos[i].y = pos[i - 1].y + 13;
  }

  labelsG.selectAll("text")
    .data(pos, p => p.d.id)
    .join(
      enter => enter.append("text")
        .attr("x", p => p.x).attr("y", p => p.y)
        .attr("opacity", 0)
        .call(e => e.transition().duration(DURATION).attr("opacity", 1)),
      update => update.call(u => u.transition().duration(DURATION)
        .attr("x", p => p.x).attr("y", p => p.y).attr("opacity", 1)),
      exit => exit.remove()
    )
      .attr("text-anchor", p => p.anchor)
      .classed("selected-label", p => p.d.id === state.selectedId)
      .text(p => p.d.name);
}


// ranked bar chart

const barSvg = d3.select("#bars")
  .attr("width", BARS.width)
  .attr("height", BARS.height);

const barInnerW = BARS.width  - BARS.margin.left - BARS.margin.right;
const barInnerH = BARS.height - BARS.margin.top  - BARS.margin.bottom;

const barG = barSvg.append("g")
  .attr("transform", `translate(${BARS.margin.left},${BARS.margin.top})`);

const barXAxisG = barG.append("g").attr("class", "axis");
const barRectsG = barG.append("g");
const barNamesG = barG.append("g").attr("class", "bar-names");
const barValsG  = barG.append("g").attr("class", "bar-values").attr("pointer-events", "none");
const zeroLine  = barG.append("line").attr("class", "zero-line");
const barXLabel = barG.append("text").attr("class", "axis-label")
  .attr("text-anchor", "middle").attr("x", barInnerW / 2);
const barEmpty  = barG.append("text").attr("class", "empty-msg")
  .attr("x", barInnerW / 2).attr("y", 40).attr("text-anchor", "middle");

const xBar = d3.scaleLinear().range([0, barInnerW]);
const yBar = d3.scaleBand().padding(0.2);

function drawBars(data) {
  const metric = state.metric;
  const ranked = data.slice()
    .sort((a, b) => state.sortOrder === "best" ? b.value - a.value : a.value - b.value)
    .slice(0, TOP_N);

  // Overpaid players have NEGATIVE values -> bars go left of 0
  const rowH = 24;
  const plotH = Math.min(barInnerH, Math.max(1, ranked.length) * rowH);
  yBar.domain(ranked.map(d => d.id)).range([0, plotH]);
  xBar.domain([
    Math.min(0, d3.min(ranked, d => d.value) ?? 0),
    Math.max(0, d3.max(ranked, d => d.value) ?? 0)
  ]).nice();
  if (xBar.domain()[0] === xBar.domain()[1]) xBar.domain([0, 1]);

  barXAxisG.attr("transform", `translate(0,${plotH})`)
    .transition().duration(DURATION)
    .call(d3.axisBottom(xBar).ticks(5).tickFormat(d3.format("+.1~f")));
  barXLabel.attr("y", plotH + 32).text(`${metric} above what the salary predicts`);
  zeroLine.transition().duration(DURATION)
    .attr("x1", xBar(0)).attr("x2", xBar(0))
    .attr("y1", 0).attr("y2", plotH);
  barEmpty.text(ranked.length ? "" : "No players match these filters.");

  // Bars, keyed by player id, animated on sort / filter changes
  barRectsG.selectAll("rect")
    .data(ranked, d => d.id)
    .join(
      enter => enter.append("rect")
        .attr("class", "bar")
        .attr("x", xBar(0)).attr("width", 0)
        .attr("y", d => yBar(d.id)).attr("height", yBar.bandwidth()),
      update => update,
      exit => exit.transition().duration(DURATION / 2).attr("width", 0).attr("x", xBar(0)).remove()
    )
      .attr("fill", d => positionColor(d.pos))
      .classed("dimmed",   d => !matchesSearch(d))
      .classed("selected", d => d.id === state.selectedId)
      // Same handlers as the scatter -> linked views
      .on("mouseover", (event, d) => { showTooltip(event, d); setHover(d.id); })
      .on("mousemove", moveTooltip)
      .on("mouseout",  () => { hideTooltip(); setHover(null); })
      .on("click",     (event, d) => selectPlayer(d.id))
    .transition().duration(DURATION)
      .attr("x", d => xBar(Math.min(0, d.value)))
      .attr("width", d => Math.abs(xBar(d.value) - xBar(0)))
      .attr("y", d => yBar(d.id))
      .attr("height", yBar.bandwidth());

  // Player names on the left (also hoverable / clickable)
  barNamesG.selectAll("text")
    .data(ranked, d => d.id)
    .join(
      enter => enter.append("text")
        .attr("x", -6).attr("y", d => yBar(d.id) + yBar.bandwidth() / 2)
        .attr("dy", "0.35em").attr("text-anchor", "end"),
      update => update,
      exit => exit.remove()
    )
      .text((d, i) => `${i + 1}. ${d.name}`)
      .classed("dimmed",   d => !matchesSearch(d))
      .classed("selected-label", d => d.id === state.selectedId)
      .on("mouseover", (event, d) => { showTooltip(event, d); setHover(d.id); })
      .on("mousemove", moveTooltip)
      .on("mouseout",  () => { hideTooltip(); setHover(null); })
      .on("click",     (event, d) => selectPlayer(d.id))
    .transition().duration(DURATION)
      .attr("y", d => yBar(d.id) + yBar.bandwidth() / 2);

  // Value + salary at the end of each bar (e.g. "+3.1 · $2.1M")
  const valueFmt = d3.format("+.1f");
  barValsG.selectAll("text")
    .data(ranked, d => d.id)
    .join(
      enter => enter.append("text")
        .attr("x", xBar(0) + 4).attr("y", d => yBar(d.id) + yBar.bandwidth() / 2)
        .attr("dy", "0.35em"),
      update => update,
      exit => exit.remove()
    )
      .text(d => `${valueFmt(d.value)} · $${fmt1(d.salaryM)}M`)
    .transition().duration(DURATION)
      .attr("x", d => xBar(Math.max(0, d.value)) + 4)
      .attr("y", d => yBar(d.id) + yBar.bandwidth() / 2);
}


// Details

const tooltip  = d3.select("#tooltip");
const fmtMoney = d3.format("$,.0f");
const fmt1     = d3.format(".1f");
const fmtSign  = d3.format("+.1f");
const fmtPct   = d3.format(".1%");

function showTooltip(event, d) {
  const valueLine = isFinite(d.value)
    ? `<span class="${d.value >= 0 ? "pos" : "neg"}">${fmtSign(d.value)} vs. expected</span>`
    : "";
  tooltip.classed("hidden", false)
    .html(`
      <strong>${d.name}</strong> (${d.pos}, ${d.salaryTeam})<br>
      Salary: ${fmtMoney(d.salary)}<br>
      ${state.metric}: ${fmt1(d[state.metric])}
      (expected ${fmt1(d.expected)})<br>
      ${valueLine}<br>
      <span class="muted">${d3.format(",")(d.minutes)} min · click for details</span>
    `);
  moveTooltip(event);
}

function moveTooltip(event) {
  const node = tooltip.node();
  const flip = event.pageX + 16 + node.offsetWidth > window.scrollX + window.innerWidth;
  tooltip
    .style("left", (flip ? event.pageX - 12 - node.offsetWidth : event.pageX + 12) + "px")
    .style("top",  (event.pageY - 10) + "px");
}

function hideTooltip() {
  tooltip.classed("hidden", true);
}

// Linked hover — highlight the same player in BOTH views
function setHover(id) {
  pointsG.selectAll("circle").classed("hovered", d => d.id === id);
  if (id) pointsG.selectAll("circle.hovered").raise();
  barRectsG.selectAll("rect").classed("hovered", d => d.id === id);
  barNamesG.selectAll("text").classed("hovered", d => d.id === id);
}

// Clicking the selected player again deselects them
function selectPlayer(id) {
  state.selectedId = state.selectedId === id ? null : id;
  update();
}

function drawDetails(league, data) {
  const d = allPlayers.find(p => p.id === state.selectedId);
  const body = d3.select("#details-body");
  if (!d) {
    body.html(`<p class="muted">Click a circle or bar to see a player's full profile.
      Press <kbd>Esc</kbd> or click empty space to clear.</p>`);
    return;
  }

  const metric = state.metric;
  const inLeague = league.includes(d);
  const inView   = data.includes(d);

  // Value rank among the players currently shown, and league-wide
  const rankIn = (arr) => arr.slice().sort((a, b) => b.value - a.value).indexOf(d) + 1;

  let valueHtml;
  if (inLeague) {
    valueHtml = `
      <p class="big-value ${d.value >= 0 ? "pos" : "neg"}">
        ${fmtSign(d.value)} ${metric}
        <span>${d.value >= 0 ? "more" : "less"} than expected for their salary</span>
      </p>
      <p>Value rank: <strong>#${rankIn(league)}</strong> of ${league.length} in the league
        ${inView && data.length !== league.length ? ` · #${rankIn(data)} of ${data.length} in this view` : ""}
      </p>`;
  } else {
    valueHtml = `<p class="muted">Played fewer than ${state.minMinutes} minutes, so no value
      score is computed. Lower the minutes slider to include them.</p>`;
  }

  // Metric table: the active metric is highlighted
  const metricRows = ["VORP", "WS", "BPM", "PER"].map(m => `
    <tr class="${m === metric ? "active-metric" : ""}">
      <td>${METRIC_LABELS[m]}</td><td>${fmt1(d[m])}</td>
    </tr>`).join("");

  const awards = formatAwards(d.awards);
  const guaranteed = isNaN(d.guaranteed) ? "—" : fmtMoney(d.guaranteed);

  body.html(`
    <div class="details-head">
      <h3><span class="swatch" style="background:${positionColor(d.pos)}"></span>${d.name}</h3>
      <button id="clear-selection" title="Clear selection">×</button>
    </div>
    <p class="muted">${POSITION_NAMES[d.pos] || d.pos} · ${d.salaryTeam} · Age ${d.age}
      ${d.team !== d.salaryTeam ? ` · played 2025-26 for ${d.team}` : ""}</p>
    ${valueHtml}
    <div class="details-grid">
      <div>
        <table class="stat-table">
          <tr><td>2026-27 salary</td><td>${fmtMoney(d.salary)}</td></tr>
          <tr><td>Guaranteed (total)</td><td>${guaranteed}</td></tr>
          <tr><td>Games / minutes</td><td>${d.games} / ${d3.format(",")(d.minutes)}</td></tr>
          <tr><td>True shooting</td><td>${fmtPct(d.TS)}</td></tr>
          <tr><td>Usage rate</td><td>${fmt1(d.USG)}%</td></tr>
          <tr><td>Awards</td><td>${awards}</td></tr>
        </table>
      </div>
      <div>
        <table class="stat-table">${metricRows}</table>
      </div>
    </div>
    <div id="peer-chart"></div>
  `);

  d3.select("#clear-selection").on("click", () => { state.selectedId = null; update(); });

  if (inLeague) drawPeerChart(d, league, metric);
}

// Basketball-Reference awards together
// Split into tokens and spell them out: "MVP #3, DPOY #1, All-Star, ...".
function formatAwards(raw) {
  if (!raw) return "—";
  const ordinal = n => n + ({ 1: "st", 2: "nd", 3: "rd" }[n] || "th");
  const tokens = raw.match(/6MOY-\d+|(?:MVP|DPOY|CPOY|ROY|MIP)-\d+?(?=6MOY|[A-Z]|$)|AS|NBA\d|DEF\d/g) || [raw];
  return tokens.map(t => {
    if (t === "AS") return "All-Star";
    if (t.startsWith("NBA")) return `All-NBA ${ordinal(t.slice(3))}`;
    if (t.startsWith("DEF")) return `All-Defense ${ordinal(t.slice(3))}`;
    const [award, place] = t.split("-");
    return `${award} #${place}`;
  }).join(", ");
}

// Small bar chart — this player vs. the average player at a similar salary
function drawPeerChart(d, league, metric) {
  const peers = league.filter(p => p !== d && Math.abs(p.salaryM - d.salaryM) <= PEER_RANGE_M);
  const rows = [
    { label: d.name.split(" ").slice(-1)[0], value: d[metric], cls: "me" },
    { label: `Peers avg (n=${peers.length})`, value: peers.length ? d3.mean(peers, p => p[metric]) : NaN, cls: "peer" },
    { label: "Trend line", value: d.expected, cls: "expected" }
  ].filter(r => isFinite(r.value));

  const W = 380, rowH = 20, M = { top: 18, right: 44, bottom: 4, left: 120 };
  const H = M.top + rows.length * rowH + M.bottom;

  const svg = d3.select("#peer-chart").append("svg").attr("width", W).attr("height", H);
  svg.append("text").attr("class", "peer-title").attr("x", 0).attr("y", 11)
    .text(`${metric} compared with players paid within ±$${PEER_RANGE_M}M`);

  const x = d3.scaleLinear()
    .domain([Math.min(0, d3.min(rows, r => r.value)), Math.max(0, d3.max(rows, r => r.value))])
    .nice()
    .range([M.left, W - M.right]);
  const y = d3.scaleBand().domain(rows.map(r => r.label)).range([M.top, H - M.bottom]).padding(0.25);

  const g = svg.selectAll("g.row").data(rows).join("g").attr("class", r => `row ${r.cls}`);
  g.append("text").attr("x", M.left - 6).attr("y", r => y(r.label) + y.bandwidth() / 2)
    .attr("dy", "0.35em").attr("text-anchor", "end").text(r => r.label);
  g.append("rect")
    .attr("x", x(0)).attr("y", r => y(r.label)).attr("height", y.bandwidth())
    .attr("width", 0)
    .attr("fill", r => r.cls === "me" ? positionColor(d.pos) : "#bbb")
    .transition().duration(DURATION)
    .attr("x", r => x(Math.min(0, r.value)))
    .attr("width", r => Math.abs(x(r.value) - x(0)));
  g.append("text").attr("class", "peer-val")
    .attr("x", r => x(Math.max(0, r.value)) + 4).attr("y", r => y(r.label) + y.bandwidth() / 2)
    .attr("dy", "0.35em").text(r => fmt1(r.value));
  svg.append("line").attr("class", "zero-line")
    .attr("x1", x(0)).attr("x2", x(0)).attr("y1", M.top).attr("y2", H - M.bottom);
}


// Update

function update() {
  syncControls();

  // Fit the "fair price" line on the whole league (minutes filter only), so a
  // player's value means "vs. the league", not "vs. their own team/position".
  const league = allPlayers.filter(d => d.minutes >= state.minMinutes);
  const fit    = computeValue(league, state.metric);

  const data = getFilteredData();
  drawScatter(data, fit);
  drawBars(data);
  drawDetails(league, data);

  // Legend reflects the position filter
  legendG.selectAll("g.legend-item")
    .classed("inactive", d => state.position !== "All" && state.position !== d);

  // Summary line under the scatter title
  d3.select("#view-summary").text(
    `${data.length} players shown · line fit on ${league.length} players with ≥ ${state.minMinutes} min · ` +
    `fair price: +${d3.format(".2f")(fit.slope)} ${state.metric} per extra $1M of salary`
  );
}


// Start
loadData().then(players => {
  allPlayers = players;
  setupControls();
  drawLegend();
  update();
});
