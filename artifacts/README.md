# Retained experiment evidence

Only two reports are kept in the active repository as reference examples:

- `flywheel/provenance-quarantine-ab.json`: end-to-end Chromium/live cognitive-feed A/B example; 10/10 gates passed in its recorded run.
- `selector/graph-scan-fairness-browser-ab.json`: focused selector-source A/B example; 7/7 gates passed in its recorded run.

These JSON files are historical evidence, not live metrics read by the application and not a claim that the current main branch has just repeated those results. Routine reports should normally be uploaded as short-lived workflow artifacts. Commit a report only when it is a useful, reproducible reference for future developers.
