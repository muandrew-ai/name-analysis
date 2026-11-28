# Name Atlas

A static explorer for national U.S. baby name counts published by the Social Security Administration. The rankings default to the latest ten published years. The same spelling is grouped across years and, with All genders selected, across both SSA sex categories. Spelling variants have separate entries. Frequency is the sum of published occurrences.

## Run locally

Open `dist/index.html` directly in a modern browser. Keep the other files in `dist/` beside it. You can also serve the same directory over HTTP.

```sh
python3 -m http.server 8765 --directory dist
```

With the server running, open [the local site](http://localhost:8765/). Select several ranked names to keep them in the **Selected names** column. Check each name you want on the shared chart. Each enabled name has its own color. Use the year slider to read the counts for all enabled names, or choose **Full history** to extend the chart beyond the ranking period. Selections carry across search, filters, and ranking pages until you remove them or load a different ZIP. The list opens in paginated view and also supports continuous scrolling. In **Settings**, set **Names per page** or enable **Show trend lines in paginated rankings**. The small charts show reported counts for the current year range. Both settings are saved in your browser.

## Data

Download the [official SSA national ZIP](https://www.ssa.gov/oact/babynames/names.zip), then select **Choose SSA ZIP** and open the archive from your device. The site ships without a dataset. The browser processes the selected file locally, and the latest ten years in that file become the default ranking period.

SSA suppresses counts below five for each year, name, and sex. Chart gaps mark years without a published count for the current selection.
