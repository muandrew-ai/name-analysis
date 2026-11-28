# Name Atlas

A static explorer for national U.S. baby name counts published by the Social Security Administration. The rankings default to the latest ten published years. The same spelling is grouped across years and, with All genders selected, across both SSA sex categories. Spelling variants have separate entries. Frequency is the sum of published occurrences.

## Run locally

Open `dist/index.html` directly in a modern browser. Keep the other files in `dist/` beside it. You can also serve the same directory over HTTP.

```sh
python3 -m http.server 8765 --directory dist
```

With the server running, open [the local site](http://localhost:8765/). Select a ranked name to see its annual counts. Use **Full history** to extend the chart beyond the ranking period. The list opens in paginated view and also supports continuous scrolling.

## Data

Download the [official SSA national ZIP](https://www.ssa.gov/oact/babynames/names.zip), then select **Choose SSA ZIP** and open the archive from your device. The site ships without a dataset. The browser processes the selected file locally, and the latest ten years in that file become the default ranking period.

SSA suppresses counts below five for each year, name, and sex. Chart gaps mark years without a published count for the current selection.
