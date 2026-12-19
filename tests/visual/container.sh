#!/usr/bin/env bash
# Runs the visual suite in the same pinned Playwright image as CI, so local
# captures and committed baselines share fonts and Chromium. Arguments pass
# through to tests/visual/run.mjs (for example --update).
# Requires Docker and a built workspace (pnpm install && pnpm build).
# VISUAL_NODE_DIR may point at an unpacked Node for linux-x64 to skip the download.
set -euo pipefail
image="mcr.microsoft.com/playwright:v1.58.2-noble@sha256:6446946a1d9fd62d9ae501312a2d76a43ee688542b21622056a372959b65d63d"
version="$(awk -F'"' '/^node[[:space:]]*=/{print $2; exit}' mise.toml)"
mounts=(-v "$PWD:/work")
if [ -n "${VISUAL_NODE_DIR:-}" ]; then
	mounts+=(-v "$VISUAL_NODE_DIR:/opt/visual-node:ro")
fi
exec docker run --rm --init --ipc=host "${mounts[@]}" -w /work \
	-e VISUAL_SHARD -e NODE_VERSION="$version" "$image" bash -ceu '
	node_dir=/opt/visual-node
	if [ ! -x "$node_dir/bin/node" ]; then
		node_dir=/work/.local/node-$NODE_VERSION
		if [ ! -x "$node_dir/bin/node" ]; then
			mkdir -p "$node_dir"
			curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz" |
				tar -xJ -C "$node_dir" --strip-components=1
		fi
	fi
	export PATH="$node_dir/bin:$PATH"
	bash tests/visual/fonts.sh
	status=0
	node tests/visual/run.mjs "$@" || status=$?
	node scripts/gallery/build.mjs
	exit "$status"
' bash "$@"
