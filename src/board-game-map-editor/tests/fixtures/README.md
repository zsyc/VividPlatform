# Local regression photos

`day.jpg` / `night.jpg` are local-only test inputs (ignored by git) used by the
headless OpenCV regression scripts. They are intentionally not committed because
each is over 10 MB.

The automated unit tests (`npm test`) do not need these files. To run the
browser regression manually, put the two photos in this directory and point the
script at `tests/fixtures/day.jpg` / `tests/fixtures/night.jpg`.
