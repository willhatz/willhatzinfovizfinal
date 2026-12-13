# Bang for the Buck: NBA Player Value vs. Salary

An interactive D3 (v7) visualization showing which NBA players produce the most
compared to what they are paid.

## How to run

D3 loads the CSV files with `fetch`, so the page must be served from a local web
server. Opening `index.html` directly (file://) will **not** work.

1. Open a terminal in this folder (the one containing `index.html`).
2. Start a server, using one of these:
   - Python 3: `python -m http.server 8000`
   - Node: `npx http-server -p 8000`
   - VS Code: right-click `index.html` and choose "Open with Live Server"
3. Open http://localhost:8000 in Chrome or Firefox.

An internet connection is needed the first time, to load D3 from `https://d3js.org`.

## How to use it

- **Scatterplot (left):** x = 2026-27 salary, y = the chosen production metric.
  Color = position, circle size = minutes played. The dashed line is the league
  "fair price" (least-squares fit of metric on salary). Players above it are
  bargains (green zone), players below it are overpaid (red zone). The five best
  bargains are labeled by name.
- **Ranked bars (right):** the top 15 players by value (distance above or below the
  line). Toggle **Best value** / **Worst value**.
- **Hover** a circle or bar to see a tooltip; the same player is highlighted in both views.
- **Click** a circle or bar for the full profile in the details panel, including a mini
  chart comparing the player with others paid within ±$3M. Click again, click empty
  space, or press `Esc` to clear.
- **Filters:** metric, position (also by clicking the legend), team, minimum minutes.
  **Search** highlights matching players without hiding the rest (accents are
  optional: "jokic" finds Jokić). **Reset all** restores the defaults.

## How "value" is computed

For the selected metric, a straight line is fit across every player above the
minutes threshold (the whole league, whatever the position or team filters):
`metric ≈ a + b · salary`. A player's value is `actual − predicted`. A ratio
(metric ÷ salary) was not used because minimum-contract players with tiny stats
would top that ranking.

Note: the stats are from 2025-26 and the salaries are from the 2026-27 contract year,
the first year in the salary table. Read the chart as "next year's price for this
year's production."

## Files

| Path | Purpose |
|---|---|
| `index.html` | Page layout, controls, and SVG containers |
| `css/style.css` | Styling |
| `js/main.js` | Data loading, value calculation, charts, interaction |
| `data/stats.csv` | 2025-26 NBA advanced stats |
| `data/salaries.csv` | NBA player contracts (2026-27 onward) |

## Data source

- Advanced stats: Basketball-Reference, https://www.basketball-reference.com/leagues/NBA_2026_advanced.html
- Salaries: Basketball-Reference, https://www.basketball-reference.com/contracts/players.html

The two files are joined on the Basketball-Reference player ID.
