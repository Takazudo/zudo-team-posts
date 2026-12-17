import assert from "node:assert/strict";
import test from "node:test";
import {
	defaults,
	editorConfig,
	load,
	save,
	splitLayout,
	validate,
} from "../scripts/writing/settings.ts";

class Memory {
	map = new Map();
	getItem(key) {
		return this.map.has(key) ? this.map.get(key) : null;
	}
	setItem(key, value) {
		this.map.set(key, String(value));
	}
	removeItem(key) {
		this.map.delete(key);
	}
}

test("editor preferences validate, migrate the Vim toggle and isolate comments", () => {
	assert.deepEqual(validate({ size: 9, height: 2.5, delay: 5, extra: 1 }), {
		...defaults,
	});
	assert.equal(validate({ size: 24, height: 1.2 }).size, 24);
	const storage = new Memory();
	storage.setItem("team-posts:m1:vim", "on");
	assert.equal(load("m1", storage).vim, true);
	assert.equal(storage.getItem("team-posts:m1:vim"), null);
	assert.equal(load("m2", storage).vim, false);
	assert.ok(save("m1", { ...defaults, numbers: true, size: 20 }, storage));
	const prefs = load("m1", storage);
	assert.equal(editorConfig(prefs, "article").lineNumbers, true);
	assert.equal(editorConfig(prefs, "comment").lineNumbers, false);
	assert.equal(prefs.numbers, true, "saved preference untouched");
	assert.equal(
		editorConfig(prefs, "comment", { "aria-label": "Comment" })
			.contentAttributes["aria-label"],
		"Comment",
	);
	assert.equal(splitLayout(prefs, 863), false);
	assert.equal(splitLayout(prefs, 864), true);
	assert.equal(splitLayout({ ...prefs, layout: "tabs" }, 1440), false);
	storage.setItem("team-posts:m3:editor", "{broken");
	assert.deepEqual(load("m3", storage), { ...defaults });
});
