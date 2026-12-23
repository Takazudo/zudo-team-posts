# zudo-team-posts brand

The approved product mark is Studio pals. The Open Graph card and adaptive
favicon below use that mark. Header artwork stays in the runtime shell.

## Files

| File | Contents |
| --- | --- |
| `source/social-card.svg` | Approved 1200 × 630 path-only social card (`06-ping-rings`) |
| `source/render-social-card.cjs` | Rasterizes the SVG to the committed PNG copies |
| `../examples/local/public/img/social-card.png` | 1200 × 630 opaque PNG used for `og:image` and `twitter:image` |
| `../examples/local/public/favicon.svg` | `#111111`, or `#ffffff` under `prefers-color-scheme: dark` |
| `../packages/create-zudo-team-posts/template/v1/public/` | Same PNG and SVG copied into generated hosts |

This tree commits only the SVG favicon. Raster favicons are not part of the
site.

## Regenerating the social card

Normal builds use the committed PNG and need none of these tools. Install the
optional rendering tools into a temporary directory, then run the renderer
from the repository root:

```sh
social_tools="$(mktemp -d)"
npm install --prefix "$social_tools" --no-save --package-lock=false \
  @resvg/resvg-js@2.6.2 sharp@0.35.6
NODE_PATH="$social_tools/node_modules" node brand/source/render-social-card.cjs
```

The renderer reads `source/social-card.svg`, rasterizes it at 3600 px wide
with resvg, then uses sharp to remove the alpha channel, resize to 1200 px
wide and encode the opaque PNG at compression level 9. Regenerating the
approved SVG should match the committed PNG byte for byte.
