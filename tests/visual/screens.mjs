// Screen matrix for visual regression. Keep it data-only: the fixture
// supplies `paths`, so a different fixture can be swapped in later.
export const allWidths = [360, 390, 768, 1023, 1024, 1279, 1280, 1440];
export const sideWidths = [390, 768, 1440];
export const schemes = ["light", "dark"];

/**
 * id: baseline folder name. role: admin | coeditor | reader | guest.
 * path: key in fixture.paths. widths: viewport widths captured in both schemes.
 * state: optional interaction applied after load (no navigation).
 */
export const screens = [
	{ id: "sign-in", role: "guest", path: "home", widths: allWidths },
	{ id: "home", role: "admin", path: "home", widths: sideWidths },
	{ id: "feed", role: "admin", path: "feed", widths: allWidths },
	{
		id: "feed-drawer",
		role: "admin",
		path: "feed",
		widths: [390, 768],
		state: "drawer",
	},
	{ id: "article", role: "admin", path: "article", widths: allWidths },
	{
		id: "article-end",
		role: "admin",
		path: "article",
		widths: [390, 1440],
		state: "end",
	},
	{ id: "article-ja", role: "coeditor", path: "articleJa", widths: sideWidths },
	{ id: "article-reader", role: "reader", path: "article", widths: sideWidths },
	// The editor also covers the compact action bar boundary (#73).
	{
		id: "editor",
		role: "admin",
		path: "editor",
		widths: [360, 390, 741, 768, 800, 820, 821, 1023, 1024, 1279, 1280, 1440],
	},
	{ id: "editor-new", role: "admin", path: "editorNew", widths: sideWidths },
	{ id: "history", role: "admin", path: "history", widths: allWidths },
	{ id: "drafts", role: "admin", path: "drafts", widths: sideWidths },
	{
		id: "notifications",
		role: "admin",
		path: "notifications",
		widths: sideWidths,
	},
	{ id: "account", role: "admin", path: "account", widths: sideWidths },
	{ id: "team", role: "admin", path: "team", widths: sideWidths },
	{ id: "settings", role: "admin", path: "settings", widths: sideWidths },
	{ id: "slack", role: "admin", path: "slack", widths: sideWidths },
	{
		id: "public-settings",
		role: "admin",
		path: "publicSettings",
		widths: sideWidths,
	},
	{ id: "search-form", role: "admin", path: "searchForm", widths: sideWidths },
	{ id: "search", role: "admin", path: "search", widths: sideWidths },
	{
		id: "search-empty",
		role: "admin",
		path: "searchEmpty",
		widths: sideWidths,
	},
	{ id: "guest-list", role: "guest", path: "guestList", widths: sideWidths },
	{
		id: "guest-article",
		role: "guest",
		path: "guestArticle",
		widths: sideWidths,
	},
];

/** Routes that must refuse a role. Checked by status, not screenshot. */
export const denied = [
	{ role: "reader", path: "editor" },
	{ role: "reader", path: "publicSettings" },
	{ role: "guest", path: "feed", status: [200, 302, 303, 401] },
];
