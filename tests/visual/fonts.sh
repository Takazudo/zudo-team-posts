#!/usr/bin/env bash
# Installs the pinned CJK font used by the visual baselines inside the
# Playwright image, and makes it the first fallback so Japanese never renders
# with the image's Chinese default font. Must run as root in the container.
set -euo pipefail
apt-get update -qq -o Dir::Etc::sourceparts=- -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources
apt-get install -y -qq --no-install-recommends fonts-noto-cjk=1:20230817+repack1-3 >/dev/null
# The image's Chinese default would otherwise win the fallback for kanji.
apt-get purge -y -qq fonts-wqy-zenhei >/dev/null
cat >/etc/fonts/local.conf <<'XML'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
	<alias><family>sans-serif</family><prefer><family>Noto Sans CJK JP</family></prefer></alias>
	<alias><family>serif</family><prefer><family>Noto Serif CJK JP</family></prefer></alias>
</fontconfig>
XML
fc-cache -f >/dev/null
fc-match -f '%{family[0]} %{fontversion}\n' :lang=ja
