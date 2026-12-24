// Screen matrix for visual regression. Keep it data-only: the fixture
// supplies `paths`, so a different fixture can be swapped in later.
export const allWidths = [360, 390, 768, 1023, 1024, 1279, 1280, 1440];
export const sideWidths = [390, 768, 1440];
export const schemes = ["light", "dark"];

/**
 * id: baseline folder name. role: admin | member | editor (Studio pals
 * people) or guest. path: key in fixture.paths. widths: viewport widths
 * captured in both schemes. state: optional interaction applied after load.
 * query, layout: what the search state types and chooses.
 * theme: a pack this browser remembers; without it, the built-in Graphite.
 * status: expected HTTP status (default 200). server: "gate" for the
 * password-gated worker.
 */
export const screens = [
	{ id: "sign-in", role: "guest", path: "account", widths: allWidths },
	{
		id: "sign-in-code",
		role: "guest",
		path: "signInCode",
		widths: sideWidths,
	},
	{
		id: "sign-in-reset",
		role: "guest",
		path: "signInReset",
		widths: sideWidths,
	},
	{
		id: "sign-in-settings",
		role: "admin",
		path: "signInSettings",
		widths: sideWidths,
	},
	{ id: "feed", role: "admin", path: "feed", widths: allWidths },
	{
		id: "feed-drawer",
		role: "admin",
		path: "feed",
		widths: [390, 768],
		state: "drawer",
	},
	{
		id: "search-cards",
		role: "admin",
		path: "feed",
		widths: sideWidths,
		state: "search",
		query: "a",
		layout: "Cards",
	},
	{
		id: "search-compact",
		role: "admin",
		path: "account",
		widths: sideWidths,
		state: "search",
		query: "harbour",
		layout: "Compact",
	},
	{
		id: "search-none",
		role: "member",
		path: "feed",
		widths: [390, 1440],
		state: "search",
		query: "zebra",
	},
	{
		id: "search-guest",
		role: "guest",
		path: "guestList",
		widths: sideWidths,
		state: "search",
		query: "harbour fold",
	},
	{
		id: "search-results",
		role: "admin",
		path: "results",
		widths: sideWidths,
	},
	{
		id: "theme-picker",
		role: "admin",
		path: "feed",
		widths: sideWidths,
		state: "theme",
	},
	// Packs draw behind the page and bring their own fonts.
	{
		id: "blueprint-feed",
		role: "admin",
		path: "feed",
		widths: [390, 1440],
		theme: "blueprint",
	},
	{
		id: "blueprint-article",
		role: "admin",
		path: "notation",
		widths: [390, 1440],
		theme: "blueprint",
	},
	{
		id: "blueprint-settings",
		role: "admin",
		path: "settings",
		widths: [390, 1440],
		theme: "blueprint",
	},
	{
		id: "blueprint-picker",
		role: "admin",
		path: "feed",
		widths: [390, 1440],
		state: "theme",
		theme: "blueprint",
	},
	{
		id: "hearth-feed",
		role: "admin",
		path: "feed",
		widths: [390, 1440],
		theme: "hearth",
	},
	{
		id: "phosphor-article",
		role: "admin",
		path: "article",
		widths: [390, 1440],
		theme: "phosphor",
	},
	{ id: "article", role: "admin", path: "article", widths: allWidths },
	{
		id: "article-end",
		role: "admin",
		path: "article",
		widths: [390, 1440],
		state: "end",
	},
	{ id: "article-ja", role: "editor", path: "articleJa", widths: sideWidths },
	{ id: "notation", role: "admin", path: "notation", widths: sideWidths },
	{
		id: "notation-editor",
		role: "admin",
		path: "notationEditor",
		widths: [390, 1440],
	},
	{ id: "article-member", role: "member", path: "article", widths: sideWidths },
	{
		id: "not-found",
		role: "admin",
		path: "notFound",
		widths: sideWidths,
		status: 404,
	},
	// The editor also covers the compact action bar boundary (#73).
	{
		id: "editor",
		role: "admin",
		path: "editor",
		widths: [360, 390, 741, 768, 800, 820, 821, 1023, 1024, 1279, 1280, 1440],
	},
	{ id: "editor-new", role: "admin", path: "editorNew", widths: sideWidths },
	{ id: "history", role: "admin", path: "history", widths: allWidths },
	{
		id: "history-changes",
		role: "member",
		path: "historyChanges",
		widths: sideWidths,
	},
	{ id: "drafts", role: "member", path: "drafts", widths: sideWidths },
	{
		id: "notifications",
		role: "admin",
		path: "notifications",
		widths: sideWidths,
	},
	{ id: "account", role: "admin", path: "account", widths: sideWidths },
	{
		id: "invite",
		role: "admin",
		path: "account",
		widths: sideWidths,
		state: "invite",
	},
	{
		id: "sent-email",
		role: "admin",
		path: "invitations",
		widths: sideWidths,
		state: "sent-email",
	},
	{
		id: "revoke",
		role: "admin",
		path: "account",
		widths: sideWidths,
		state: "revoke",
	},
	{
		id: "revoked",
		role: "admin",
		path: "revoked",
		widths: sideWidths,
		state: "revoked",
	},
	{ id: "connections", role: "admin", path: "connections", widths: sideWidths },
	{ id: "connection", role: "admin", path: "connection", widths: sideWidths },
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
	{ id: "assets", role: "admin", path: "assets", widths: sideWidths },
	{
		id: "assets-companions",
		role: "member",
		path: "assets",
		widths: sideWidths,
	},
	{ id: "assets-empty", role: "editor", path: "assets", widths: sideWidths },
	{
		id: "new-collection",
		role: "member",
		path: "starred",
		widths: [390, 1440],
		state: "new-collection",
	},
	{ id: "profile", role: "admin", path: "profile", widths: sideWidths },
	{ id: "collection", role: "member", path: "collection", widths: sideWidths },
	{ id: "starred", role: "member", path: "starred", widths: sideWidths },
	{ id: "guest-list", role: "guest", path: "guestList", widths: sideWidths },
	{
		id: "guest-article",
		role: "guest",
		path: "guestArticle",
		widths: sideWidths,
	},
	{
		id: "guest-not-found",
		role: "guest",
		path: "guestNotFound",
		widths: sideWidths,
		status: 404,
	},
	{
		id: "gate",
		role: "guest",
		server: "gate",
		path: "gate",
		widths: allWidths,
		status: 401,
	},
	{
		id: "gate-error",
		role: "guest",
		server: "gate",
		path: "gate",
		widths: sideWidths,
		status: 401,
		state: "gate-error",
	},
	{
		id: "gate-logout",
		role: "guest",
		server: "gate",
		path: "gate",
		widths: sideWidths,
		status: 401,
		state: "gate-logout",
	},
];

/** Routes that must refuse a role. Checked by status, not screenshot. */
export const denied = [
	{ role: "member", path: "editor" },
	{ role: "member", path: "publicSettings" },
	{ role: "guest", path: "feed", status: [200, 302, 303, 401] },
];
