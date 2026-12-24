// The email as a person sees it in the app: before sending and afterwards.
import type { Bindings, Identity } from "./auth.js";
import { codeMail } from "./auth.js";
import { siteGateEnabled } from "./gate.js";
import {
	type Mail,
	type MailLanguage,
	mailLanguages,
	maskedCode,
	requestLanguage,
} from "./mail.js";

type Shown = Pick<Mail, "subject" | "text">;
export interface InvitationMails {
	/** What the choice starts with. */
	language: MailLanguage;
	/** The mail each language would send, with dots for the code. */
	previews: Record<MailLanguage, Shown>;
	/** True when the mail also explains the shared site password. */
	siteGate: boolean;
}
export async function invitationMails(
	request: Request,
	env: Bindings,
	me: Identity,
): Promise<InvitationMails> {
	const last = await env.DB.prepare(
		"SELECT language FROM tp_invitations WHERE issuer=? AND language IS NOT NULL ORDER BY issued DESC,rowid DESC LIMIT 1",
	)
		.bind(me.id)
		.first<{ language: MailLanguage }>();
	const preview = (language: MailLanguage) => {
		const { subject, text } = codeMail(
			env,
			"invite",
			language,
			maskedCode,
			me.name,
		);
		return { subject, text };
	};
	return {
		language: last?.language ?? requestLanguage(request),
		previews: { en: preview("en"), ja: preview("ja") },
		siteGate: siteGateEnabled(env),
	};
}
/** `source` is a language for a preview, or the invitation's id for the mail sent. */
export const mailPath = (source: string) => "/account?mail=" + source;

/** A mail on its own page. It runs nothing, loads nothing and its links are dead. */
export function mailDocument(html: string) {
	return new Response(html, {
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy":
				"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox",
		},
	});
}
export function MailView({
	mail,
	language,
	source,
	title,
	siteGate,
}: {
	mail: Shown;
	language: MailLanguage;
	source: string;
	title: string;
	siteGate?: boolean;
}) {
	return (
		<div
			class="mail-view"
			data-language={language}
			data-gate={siteGate ? "" : undefined}
		>
			<p class="mail-subject">
				<span>Subject</span> <strong lang={language}>{mail.subject}</strong>
			</p>
			<iframe sandbox="" loading="lazy" title={title} src={mailPath(source)} />
			<details>
				<summary>Plain text version</summary>
				<pre lang={language}>{mail.text}</pre>
			</details>
		</div>
	);
}
/** The language choice with the exact email under it. Works without a script. */
export function MailChoice({ language, previews, siteGate }: InvitationMails) {
	const languages = Object.entries(mailLanguages) as [MailLanguage, string][];
	return (
		<>
			<fieldset class="mail-language">
				<legend>Email language</legend>
				{languages.map(([key, name]) => (
					<label key={key}>
						<input
							type="radio"
							name="language"
							value={key}
							checked={key === language}
						/>
						<span lang={key}>{name}</span>
					</label>
				))}
			</fieldset>
			<div class="mail-choice">
				<h3>The email they will get</h3>
				{languages.map(([key, name]) => (
					<MailView
						key={key}
						mail={previews[key]}
						language={key}
						source={key}
						title={"Email preview, " + name}
						siteGate={siteGate}
					/>
				))}
				<p>The dots stand for a one-time code that only the recipient gets.</p>
			</div>
		</>
	);
}
