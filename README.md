# Name Atlas

A static explorer for national U.S. baby name counts published by the Social Security Administration. The rankings default to the latest ten published years. The same spelling is grouped across years and, with All genders selected, across both SSA sex categories. Spelling variants have separate entries. Frequency is the sum of published occurrences.

## Run locally

Open `dist/index.html` directly in a modern browser. Keep the other files in `dist/` beside it. You can also serve the same directory over HTTP.

```sh
python3 scripts/catalog-data.py
python3 -m http.server 8085 --bind 127.0.0.1 --directory dist
```

With the server running, open [the local site](http://localhost:8085/). Set **Min yearly frequency** to require a published count at or above the limit in every selected year; years without a published count are treated as zero. Set **Max yearly frequency** to exclude names that exceed the limit in any selected year for the chosen gender category. The ranking still shows and sorts by totals across the selected years. Select several ranked names to keep them in the **Selected names** column. Check each name you want on the shared chart. Each enabled name has its own color. Use the year slider to read the counts for all enabled names, or choose **Full history** to extend the chart beyond the ranking period. Selections carry across search, filters, and ranking pages until you remove them or load a different ZIP. The list opens in paginated view and also supports continuous scrolling. In **Settings**, set **Names per page** or enable **Show trend lines in paginated rankings**. The small charts show reported counts for the current year range. Both settings are saved in your browser.

Use **Save view** to store the current filters, chart year mode, and selected names in this browser. After loading a dataset again, select **Restore view** to bring them back, including which names were enabled on the chart. Saving again replaces the previous saved view.

## Data

Download the [official SSA national ZIP](https://www.ssa.gov/oact/babynames/names.zip), then select **Choose SSA ZIP** and open the archive from your device. When the site is served over HTTP, you can also choose an archive from **Available datasets** and select **Load dataset**. Either way, the browser processes the archive, and the latest ten years in that file become the default ranking period.

To make an archive available on the server, run `python3 scripts/catalog-data.py /path/to/names.zip`. The script reads the years from the archive, copies it to `dist/data/names-<first>-<last>.zip`, and refreshes the catalog. If you add or remove ZIPs directly in `dist/data/`, run the script without an argument to refresh the catalog.

`dist/data/` is Git-ignored. To publish with datasets, populate it during deployment preparation and deploy the complete `dist/` directory, including the generated catalog and ZIPs.

SSA suppresses counts below five for each year, name, and sex. Chart gaps mark years without a published count for the current selection.

## Feedback

To report a problem or request a feature, go to [GitHub Issues](https://github.com/muandrew-ai/name-analysis/issues) and select **New issue**.
