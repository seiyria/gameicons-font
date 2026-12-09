# gameicons-font

An icon font and a searchable site for every icon on [game-icons.net](https://game-icons.net). A GitHub Action rebuilds everything nightly from the live site's [black on transparent SVGs](https://game-icons.net/archives/svg/zip/000000/transparent/game-icons.net.svg.zip) and deploys it to GitHub Pages.

The site can search by meaning as well as by name. A search for "spooky" or "sci-fi weapon" finds icons whose names don't contain those words. This runs a [CLIP](https://huggingface.co/Xenova/clip-vit-base-patch32) model in your browser. The nightly build embeds every icon image, and the browser only embeds your search text. The text model (about 60 MB) loads the first time you search and your browser caches it.

## Usage

1. Add `css/game-icons.css` from the site to your page. The font files sit next to it.
1. Add an icon: `<i class="game-icon game-icon-anchor"></i>`

Every icon is also available as `svg/<name>.svg` and `png/<name>.png` (512x512).

When two authors drew icons with the same name, the later one gets `-2`, `-3` and so on, the same as the old font.

The icons are by the authors of game-icons.net, under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Please credit them.

## Setup

1. Install Node 22.18 or newer
1. `npm install`

## Development

1. `npm run build:icons` (first time, and whenever you want fresh icons)
1. `npm run dev`

This serves the site with live reload on <http://localhost:4200>.

## Useful Scripts

### Build Icons

```
npm run build:icons
```

This downloads the icons and writes the SVGs, PNGs, font, icon list and CLIP vectors into `web/public`. CLIP vectors are cached in `cache/` by SVG hash, so later runs only embed new or changed icons.

* `SKIP_CLIP=1` skips CLIP. The site then only searches by name.
* `OFFLINE=1` reuses `temp/icons.zip` instead of downloading it again.
* `CLIP_MODEL_DIR=<dir>` loads the model from `<dir>/Xenova/clip-vit-base-patch32` instead of downloading it.

### Build

```
npm run build
```

This runs `build:icons` and then builds the site into `web/dist/web/browser`.

### Search by Meaning Offline

The site downloads the text model from the Hugging Face hub. To use a local copy instead, put `config.json`, the tokenizer files and `onnx/text_model.onnx` in `web/public/models/Xenova/clip-vit-base-patch32/`. That folder is ignored by git.
