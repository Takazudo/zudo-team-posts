// Every code email the app sends or shows is made here, so a preview is the
// mail itself. Mail Workers send the result unchanged.
export const mailLanguages = { en: "English", ja: "日本語" } as const;
export type MailLanguage = keyof typeof mailLanguages;
export function isMailLanguage(value: string): value is MailLanguage {
	return Object.hasOwn(mailLanguages, value);
}
/** English when nothing was chosen, null for anything unknown. */
export function invitationLanguage(value: string) {
	return value === "" ? "en" : isMailLanguage(value) ? value : null;
}
/** Seconds a sign-in or first-administrator code works. */
export const codeLife = 900;
/** Seconds an invitation works. People may read it days later. */
export const invitationLife: number = 7 * 86400;
/** The page where an emailed code sets a new password. */
export const resetQuery = "?step=reset&sent=1";
/** Stands in for the one-time code wherever a person looks at a mail in the app. */
export const maskedCode: string = "•".repeat(32);

export interface MailInput {
	kind: "invite" | "connect" | "login" | "reset" | "bootstrap";
	language: MailLanguage;
	origin: string;
	code: string;
	/** Display name of the inviting administrator. */
	inviter?: string;
	/** True when the site asks for its shared password first. */
	siteGate?: boolean;
	/**
	 * True when the page that asked is waiting for the code, as in the sign-in
	 * of an MCP client. A link elsewhere would use the code up in the wrong place.
	 */
	waiting?: boolean;
}
export interface Mail {
	subject: string;
	text: string;
	html: string;
}

/** English unless the browser ranks Japanese higher. */
export function requestLanguage(request: Request): MailLanguage {
	const [first] = (request.headers.get("Accept-Language") ?? "")
		.toLowerCase()
		.split(",")
		.map((part) => {
			const [tag = "", ...options] = part.split(";").map((s) => s.trim());
			const weight = options.find((o) => o.startsWith("q="))?.slice(2) ?? 1;
			return { language: tag.split("-")[0] ?? "", weight: Number(weight) || 0 };
		})
		.filter((r) => r.weight > 0 && isMailLanguage(r.language))
		// Equal weights keep the listed order.
		.sort((a, b) => b.weight - a.weight);
	return first?.language === "ja" ? "ja" : "en";
}

export function lifetime(seconds: number, language: MailLanguage = "en") {
	const [amount, unit] =
		seconds % 86400 === 0
			? [seconds / 86400, "day" as const]
			: [Math.round(seconds / 60), "minute" as const];
	return language === "ja"
		? amount + { day: "日間", minute: "分" }[unit]
		: amount + " " + unit + (amount === 1 ? "" : "s");
}

const copy = {
	en: {
		who: (name: string) => name || "An administrator",
		invite: {
			subject: (who: string) => `${who} invited you to zudo-team-posts`,
			title: "Join your team on zudo-team-posts",
			lead: (who: string, host: string) =>
				`${who} invited you to join the team at ${host} as a member. zudo-team-posts is where the team writes, shares and finds its notes and articles.`,
			button: "Join the team",
			ignore: (who: string) =>
				`If you were not expecting an invitation from ${who}, you can ignore this email. Keep the code to yourself.`,
			manual: "If the button does not work, open this page and enter the code:",
		},
		login: {
			subject: () => "Your sign-in code for zudo-team-posts",
			title: "Sign in to zudo-team-posts",
			lead: (_: string, host: string) =>
				`Someone asked for a code to sign in at ${host} with this email address.`,
			button: "Sign in",
			ignore: () =>
				"If you did not ask for this, you can ignore this email. Keep the code to yourself.",
			manual:
				"You can also enter the code on the page where you asked for it, or here:",
		},
		connect: {
			subject: () => "Confirm Google sign-in for zudo-team-posts",
			title: "Connect Google",
			lead: (_: string, host: string) => `Use this code only if you asked to connect Google to your team account at ${host}.`,
			button: "",
			ignore: () => "If you did not ask for this, ignore this email. Keep the code to yourself.",
			manual: "",
			life: "This code works once, within 15 minutes of starting the connection.",
		},
		reset: {
			subject: () => "Set your password for zudo-team-posts",
			title: "Set your password",
			lead: (_: string, host: string) =>
				`Someone asked to set a new password for ${host} with this email address.`,
			button: "Set a password",
			ignore: () =>
				"If you did not ask for this, you can ignore this email. Your password stays as it is. Keep the code to yourself.",
			manual:
				"You can also enter the code on the page where you asked for it, or here:",
		},
		bootstrap: {
			subject: () => "Your administrator code for zudo-team-posts",
			title: "Set up zudo-team-posts",
			lead: (_: string, host: string) =>
				`This code makes you the first administrator of ${host}. You can invite your team right after that.`,
			button: "Set up the site",
			ignore: () =>
				"If you did not ask for this, you can ignore this email. Keep the code to yourself.",
			manual: "If the button does not work, open this page and enter the code:",
		},
		how: "The button opens the site with your code filled in. Press Continue there to finish.",
		howReset:
			"The button opens the site with your code filled in. Choose your new password there.",
		gate: "The site asks for a shared password first. Get it from the person who invited you. If the code is not filled in after that, enter the one below.",
		otherDevice:
			"On another device the site may ask for its shared password first. After that, enter the code below.",
		waiting: "Enter this code on the page where you asked for it:",
		life: (time: string) =>
			`The code works once, within ${time} after this email was sent.`,
	},
	ja: {
		who: (name: string) => (name ? name + "さん" : "管理者"),
		invite: {
			subject: (who: string) =>
				`${who}から zudo-team-posts への招待が届いています`,
			title: "zudo-team-posts に招待されています",
			lead: (who: string, host: string) =>
				`${who}が、あなたを ${host} のチームにメンバーとして招待しました。zudo-team-posts は、チームのメモや記事を書いて共有し、あとから探せる場所です。`,
			button: "チームに参加する",
			ignore: (who: string) =>
				`${who}からの招待に心当たりがない場合は、このメールを無視してください。コードは他の人に教えないでください。`,
			manual:
				"ボタンが使えない場合は、次のページを開いてコードを入力してください。",
		},
		login: {
			subject: () => "zudo-team-posts のサインインコード",
			title: "zudo-team-posts にサインイン",
			lead: (_: string, host: string) =>
				`このメールアドレスで ${host} にサインインするためのコードがリクエストされました。`,
			button: "サインインする",
			ignore: () =>
				"心当たりがない場合は、このメールを無視してください。コードは他の人に教えないでください。",
			manual:
				"コードをリクエストしたページか、次のページにコードを入力することもできます。",
		},
		connect: {
			subject: () => "zudo-team-posts の Google 連携の確認",
			title: "Google アカウントを連携",
			lead: (_: string, host: string) => `${host} のチームアカウントに Google を連携する操作をした場合のみ、このコードを使用してください。`,
			button: "",
			ignore: () => "心当たりがない場合は、このメールを無視してください。コードは他の人に教えないでください。",
			manual: "",
			life: "このコードは連携の開始から15分以内に1回だけ使用できます。",
		},
		reset: {
			subject: () => "zudo-team-posts のパスワード設定",
			title: "パスワードを設定する",
			lead: (_: string, host: string) =>
				`このメールアドレスで、${host} の新しいパスワードの設定がリクエストされました。`,
			button: "パスワードを設定する",
			ignore: () =>
				"心当たりがない場合は、このメールを無視してください。パスワードは変わりません。コードは他の人に教えないでください。",
			manual:
				"コードをリクエストしたページか、次のページにコードを入力することもできます。",
		},
		bootstrap: {
			subject: () => "zudo-team-posts の管理者登録コード",
			title: "zudo-team-posts を始めましょう",
			lead: (_: string, host: string) =>
				`${host} の最初の管理者として登録するためのコードです。登録が終わると、すぐにチームのメンバーを招待できます。`,
			button: "管理者として登録する",
			ignore: () =>
				"心当たりがない場合は、このメールを無視してください。コードは他の人に教えないでください。",
			manual:
				"ボタンが使えない場合は、次のページを開いてコードを入力してください。",
		},
		how: "ボタンを押すと、コードが入力された状態でサイトが開きます。そこで「Continue」を押すと完了です。",
		howReset:
			"ボタンを押すと、コードが入力された状態でサイトが開きます。そこで新しいパスワードを決めてください。",
		gate: "サイトを開くと、最初に共有パスワードの入力を求められます。パスワードは招待した人に確認してください。そのあとコードが入力されていない場合は、下のコードを入力してください。",
		otherDevice:
			"別の端末で開くと、最初に共有パスワードの入力を求められることがあります。そのあと、下のコードを入力してください。",
		waiting: "コードをリクエストしたページに、次のコードを入力してください。",
		life: (time: string) =>
			`コードは1回だけ使えます。有効期限はメールの送信から${time}です。`,
	},
};

export const escapeHtml = (value: string): string =>
	value.replace(
		/[&<>"']/g,
		(c) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				c
			] as string,
	);
// The product name must not break at its hyphens. Host names may.
const prose = (value: string) =>
	escapeHtml(value).replace(
		/(?<![\w.-])zudo-team-posts(?![\w.-]*\w)/g,
		'<span style="white-space:nowrap;">$&</span>',
	);
/** One line without control or text direction characters, at most 80 characters. */
const oneLine = (value: string) =>
	Array.from(
		value
			.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
			.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
			.trim(),
	)
		.slice(0, 80)
		.join("");

export function renderMail(input: MailInput): Mail {
	const { language, origin, code } = input;
	const all = copy[language];
	const t = all[input.kind];
	const who = all.who(oneLine(input.inviter ?? ""));
	const reset = input.kind === "reset";
	const page = origin + "/account" + (reset ? resetQuery : "");
	// A fragment stays in the browser, so the code never reaches a server log.
	const link = page + "#code=" + code;
	const host = new URL(origin).host;
	const invite = input.kind === "invite";
	const lead = t.lead(who, host);
	const ignore = t.ignore(who);
	const waiting = input.waiting || input.kind === "connect";
	const how = reset ? all.howReset : all.how;
	const steps = waiting
		? []
		: input.siteGate
			? [how, invite ? all.gate : all.otherDevice]
			: [how];
	const manual = waiting ? all.waiting : t.manual;
	const life = input.kind === "connect" ? all.connect.life : all.life(lifetime(invite ? invitationLife : codeLife, language));

	const font =
		"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Hiragino Sans','Noto Sans JP',Meiryo,Arial,sans-serif;";
	const wrap = "word-break:break-word;overflow-wrap:anywhere;";
	const table =
		'<table role="presentation" cellpadding="0" cellspacing="0" border="0"';
	const row = (style: string, content: string) =>
		`<tr><td class="cell" style="${style}${font}${wrap}">${content}</td></tr>`;
	const p = (text: string) => `<p style="margin:0 0 16px;">${prose(text)}</p>`;
	const card = [
		row(
			"padding:20px 32px;border-bottom:1px solid #dde1e0;font-size:15px;line-height:22px;font-weight:bold;color:#2e363c;",
			prose("zudo-team-posts"),
		),
		row(
			"padding:32px 32px 16px;font-size:16px;line-height:27px;color:#3a4146;",
			`<h1 style="margin:0 0 16px;font-size:23px;line-height:33px;font-weight:bold;color:#2e363c;">${prose(t.title)}</h1>` +
				p(lead) +
				(waiting
					? ""
					: `${table} style="margin:24px 0;"><tr><td bgcolor="#9a4919" style="background-color:#9a4919;border-radius:4px;"><a href="${escapeHtml(link)}" target="_blank" rel="noopener" style="display:inline-block;padding:13px 26px;${font}font-size:16px;line-height:22px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(t.button)}</a></td></tr></table>`) +
				steps.map(p).join(""),
		),
		row(
			"padding:20px 32px 8px;background-color:#f2f3f2;border-top:1px solid #dde1e0;font-size:14px;line-height:23px;color:#3a4146;",
			`<p style="margin:0 0 8px;">${prose(manual)}${waiting ? "" : `<br><a href="${escapeHtml(page)}" target="_blank" rel="noopener" style="color:#9a4919;">${escapeHtml(page)}</a>`}</p>` +
				`<p style="margin:0 0 12px;padding:10px 12px;background-color:#ffffff;border:1px solid #cdd3d3;font-family:Menlo,Consolas,monospace;font-size:14px;line-height:22px;color:#2e363c;word-break:break-all;">${escapeHtml(code)}</p>` +
				p(life),
		),
		row(
			"padding:18px 32px;border-top:1px solid #dde1e0;font-size:13px;line-height:21px;color:#566168;",
			`${prose(ignore)}<br>${escapeHtml(host)}`,
		),
	].join("");
	return {
		subject: t.subject(who),
		text: [
			t.title,
			lead,
			...(waiting ? [] : [`${t.button}:\n${link}`]),
			...steps,
			waiting ? `${manual}\n\n${code}` : `${manual}\n${page}\n\n${code}`,
			life,
			ignore,
			`zudo-team-posts · ${host}`,
		].join("\n\n"),
		html:
			`<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(t.subject(who))}</title>` +
			"<style>@media (max-width:480px){.outer{padding:12px 6px !important;}.cell{padding-left:18px !important;padding-right:18px !important;}}</style></head>" +
			`<body style="margin:0;padding:0;background-color:#e8ebea;">${table} width="100%" bgcolor="#e8ebea" style="background-color:#e8ebea;"><tr><td class="outer" align="center" style="padding:32px 12px;">` +
			// Outlook ignores max-width, so it gets a fixed table around the card.
			`<!--[if mso]>${table} width="560"><tr><td><![endif]-->` +
			`${table} width="100%" bgcolor="#ffffff" style="max-width:560px;background-color:#ffffff;border:1px solid #cdd3d3;text-align:left;">${card}</table>` +
			"<!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>",
	};
}
