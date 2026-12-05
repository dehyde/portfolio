# Color Coordinates app tests

These fixtures exercise the standalone Color Coordinates app. The portfolio serves
redirects at its former app routes. To run the fixtures, stage a standalone
checkout and these tests under a temporary directory so that browser fixtures can
inspect the app on the same origin.

From the portfolio root, with a standalone checkout at `../Color-coordinates`:

```sh
app=$(cd ../Color-coordinates && pwd)
fixture=$(mktemp -d)
mkdir -p "$fixture/experiments" "$fixture/tests"
ln -s "$app" "$fixture/experiments/color-coordinates"
cp tests/color-coordinates/color-space-* tests/color-coordinates/color-space.test.mjs "$fixture/tests/"
node --test "$fixture"/tests/*.test.mjs
python3 -m http.server 3002 --bind 127.0.0.1 --directory "$fixture"
```

Open the desired HTML fixture under `/tests/` on port 3002. The fixtures report
PASS or FAIL in the page. Stop the server when finished. The portfolio's own
legacy URL checks run separately with `node --test tests/color-space-urls.test.mjs`.
