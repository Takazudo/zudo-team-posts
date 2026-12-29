import { codeLife, lifetime } from "./mail.js";
import type { SignInMethods } from "./signin.js";

export const passwordLimits = { min: 12, max: 128 };
/** How long somebody stays signed in after their last visit. */
export const sessionDays = 30;

function GoogleMark() {
	return (
		<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
			<path
				fill="#4285f4"
				d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8a10.1 10.1 0 0 1-4.4 6.6v5.5h7.1c4.2-3.8 6.6-9.5 6.6-16.1Z"
			/>
			<path
				fill="#34a853"
				d="M24 46c6 0 11-2 14.6-5.4l-7.1-5.5c-2 1.3-4.5 2.1-7.5 2.1-5.8 0-10.6-3.9-12.4-9.1H4.3v5.7A22 22 0 0 0 24 46Z"
			/>
			<path
				fill="#fbbc05"
				d="M11.6 28.1a13.2 13.2 0 0 1 0-8.4V14H4.3a22 22 0 0 0 0 19.8l7.3-5.7Z"
			/>
			<path
				fill="#ea4335"
				d="M24 10.8c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3A22 22 0 0 0 4.3 14l7.3 5.7c1.8-5.2 6.6-8.9 12.4-8.9Z"
			/>
		</svg>
	);
}
interface FormProps {
	action: string;
	back?: string;
}
function Back({ back }: Pick<FormProps, "back">) {
	return back === undefined ? null : (
		<input type="hidden" name="back" value={back} />
	);
}
function EmailField({ typed }: { typed?: string }) {
	return (
		<label>
			Email
			<input
				id="email"
				type="email"
				name="email"
				value={typed}
				required
				maxlength={254}
				autocomplete="username"
			/>
		</label>
	);
}
export function EmailCodeForm({
	action,
	back,
	secondary,
}: FormProps & { secondary?: boolean }) {
	return (
		<form class="fields" method="post" action={action}>
			<Back back={back} />
			{secondary ? (
				<label>
					Email for the code
					<input type="email" name="email" required maxlength={254} />
				</label>
			) : (
				<EmailField />
			)}
			<button
				type="submit"
				class={secondary ? undefined : "primary"}
				name="action"
				value="request"
			>
				Email me a code
			</button>
		</form>
	);
}
/** Without `back` it is for existing members only. */
export function CodeForm({
	action,
	back,
	sent,
}: FormProps & { sent?: boolean }) {
	return (
		<form class="fields" method="post" action={action}>
			<Back back={back} />
			{sent && (
				<p>
					{back === undefined
						? "If this address can sign in, a code is on its way. It works for"
						: "If this address can sign in, check for a sign-in code. A Google confirmation code won’t work here. Wait at least a minute between requests. If you’ve requested several codes, wait 15 minutes before trying again. A sign-in code works for"}{" "}
					{lifetime(codeLife)}.
				</p>
			)}
			<label>
				{back === undefined ? "Sign-in code" : "Sign-in or invitation code"}
				<input
					id="code"
					name="code"
					required
					autocomplete="one-time-code"
					autocapitalize="none"
					spellcheck={false}
				/>
			</label>
			<button type="submit" class="primary" name="action" value="verify">
				Continue
			</button>
		</form>
	);
}
export function PasswordForm({
	action,
	back,
	email,
}: FormProps & { email?: string }) {
	return (
		<form class="fields" method="post" action={action}>
			<Back back={back} />
			<EmailField typed={email} />
			<label>
				Password
				<input
					type="password"
					name="password"
					required
					maxlength={passwordLimits.max * 2}
					autocomplete="current-password"
				/>
			</label>
			<button type="submit" class="primary" name="action" value="password">
				Sign in
			</button>
		</form>
	);
}
/** The page that guests read at this address, as members see it. */
export function memberPage({ pathname, searchParams }: URL) {
	const post = /^\/public\/articles\/([\w-]{1,80})$/.exec(pathname)?.[1];
	if (post) return "/?view=post&id=" + post;
	const query = new URLSearchParams({ view: "feed" });
	if (pathname === "/public")
		for (const key of ["q", "topic", "kind", "sort"]) {
			const value = searchParams.get(key);
			if (value) query.set(key, value);
		}
	return "/?" + query;
}
const link = (step: "code" | "reset" | "", back: string) =>
	"/account?" +
	(step && "step=" + step + "&") +
	"back=" +
	encodeURIComponent(back);

/** "enter" asks for the code, "request" for the address it goes to. */
type Step = "enter" | "request" | undefined;
export const signInHeading = (step: Step, sent: boolean) =>
	step === "request"
		? "Sign in with a code"
		: step === "enter"
			? sent
				? "Check your email"
				: "Enter your code"
			: "Sign in";
/** The signed-out page. It offers only the methods that are on. */
export function SignIn({
	methods: { google, password, code },
	back,
	sent,
	step,
	email,
}: {
	methods: SignInMethods;
	back: string;
	sent: boolean;
	step?: Step;
	email?: string;
}) {
	const form = { action: "/account", back };
	const heading = signInHeading(step, sent);
	if (step)
		return (
			<>
				<h1>{heading}</h1>
				<div class="sign-in">
					{step === "enter" ? (
						<CodeForm {...form} sent={sent} />
					) : (
						<EmailCodeForm {...form} />
					)}
					<p class="hint">
						<a href={link("", back)}>Back to sign-in</a>
					</p>
				</div>
			</>
		);
	return (
		<>
			<h1>{heading}</h1>
			<div class="sign-in">
				{google && (
					<form class="fields" method="post" action="/account">
						<Back back={back} />
						<button type="submit" name="action" value="google">
							<GoogleMark />
							Sign in with Google
						</button>
					</form>
				)}
				{google && (password || code) && <p class="or">or</p>}
				{password ? (
					<>
						<PasswordForm {...form} email={email} />
						<p class="hint">
							<a href={link("reset", back)}>Set or reset password</a>
							{code && <a href={link("code", back)}>Email me a code</a>}
						</p>
					</>
				) : (
					code && <EmailCodeForm {...form} />
				)}
				<details class="have-code">
					<summary>
						{code ? "I have a code" : "I have an invitation code"}
					</summary>
					<CodeForm {...form} />
				</details>
			</div>
		</>
	);
}

export const passwordHeading = "Set your password";
/** Sets a password with an emailed code, for someone new to it or who forgot it. */
export function ResetPassword({
	back,
	sent,
	coded,
	signedIn,
}: {
	back: string;
	sent: boolean;
	/** Ask for the code and the new password, not for the address. */
	coded: boolean;
	signedIn: boolean;
}) {
	const { min, max } = passwordLimits;
	return (
		<>
			<h1>{passwordHeading}</h1>
			<div class="sign-in">
				{coded ? (
					<form class="fields" method="post" action="/account">
						<Back back={back} />
						{sent && (
							<p>
								{signedIn
									? "We sent a code to your team email address."
									: "If this address can sign in, a code is on its way."}{" "}
								It works for {lifetime(codeLife)}.
							</p>
						)}
						<label>
							Code from the email
							<input
								id="code"
								name="code"
								required
								autocomplete="one-time-code"
								autocapitalize="none"
								spellcheck={false}
							/>
						</label>
						<label>
							New password
							<input
								id="new-password"
								type="password"
								name="password"
								required
								minlength={min}
								maxlength={max * 2}
								autocomplete="new-password"
								aria-describedby="password-rule"
							/>
						</label>
						<p id="password-rule">
							Use at least {min} characters. Other devices are signed out.
						</p>
						<button type="submit" class="primary" name="action" value="reset">
							Save password
						</button>
					</form>
				) : (
					<form class="fields" method="post" action="/account">
						<Back back={back} />
						<p>
							We email you a code first, to check that the address is yours.
						</p>
						<EmailField />
						<button
							type="submit"
							class="primary"
							name="action"
							value="reset-request"
						>
							Email me a code
						</button>
					</form>
				)}
				<p class="hint">
					<a href={signedIn ? "/account" : link("", back)}>
						{signedIn ? "Back to your account" : "Back to sign-in"}
					</a>
				</p>
			</div>
		</>
	);
}

/** The Sign-in section of Your account. */
export function SignInRows({
	google,
	password,
	sessions = 1,
	setup,
}: {
	google?: "available" | "connected";
	/** Whether the member has one; undefined while passwords are off. */
	password?: boolean;
	/** In how many browsers the member is signed in, this one included. */
	sessions?: number;
	setup: boolean;
}) {
	const others = sessions - 1;
	return (
		<section class="box" id="sign-in" tabindex={-1} aria-label="Sign-in">
			{setup && (
				<output>
					Welcome to the team. Your invitation code is used up, so choose how
					you sign in next time.
				</output>
			)}
			{google && (
				<form class="setting-row" method="post" action="/account">
					<div>
						<strong>Google</strong>
						<em>
							{google === "connected"
								? "Google sign-in connected"
								: "Choose the Google account matching your team email."}
						</em>
					</div>
					{google === "available" && (
						<button
							type="submit"
							class="outlined"
							name="action"
							value="review-begin"
						>
							Connect Google
						</button>
					)}
				</form>
			)}
			{password !== undefined && (
				<form class="setting-row" method="post" action="/account">
					<input type="hidden" name="back" value="/account" />
					<div>
						<strong>Password</strong>
						<em>
							{password ? "Password set." : "No password yet."} We email you a
							code before you choose a new one.
						</em>
					</div>
					<button
						type="submit"
						class="outlined"
						name="action"
						value="reset-request"
					>
						{password ? "Change password" : "Set password"}
					</button>
				</form>
			)}
			<form class="setting-row" method="post" action="/account">
				<div>
					<strong>Devices</strong>
					<em>
						{others > 0
							? `You are signed in here and in ${others} other ${others === 1 ? "browser" : "browsers"}. Each stays signed in until ${sessionDays} days after its last visit.`
							: `You are signed in only here, until ${sessionDays} days after your last visit.`}
					</em>
				</div>
				{others > 0 && (
					<button
						type="submit"
						class="outlined"
						name="action"
						value="logout-elsewhere"
					>
						Sign out everywhere else
					</button>
				)}
			</form>
		</section>
	);
}

export function ConnectionEnded({ back, settings }: { back: string; settings?: "en" | "ja" }) {
	const ja = settings === "ja";
	if (settings) return (
		<div class="tp account" data-screen="signin">
			<main>
				<h1>{ja ? "Google の接続" : "Connect Google"}</h1>
				<p role="alert" tabindex={-1} autofocus>{ja ? "本人確認が期限切れか、利用できなくなりました。" : "This confirmation has expired or is no longer available."}</p>
				<a href="/account#sign-in">{ja ? "アカウントに戻る" : "Return to your account"}</a>
			</main>
		</div>
	);
	return (
		<div class="tp account" data-screen="signin">
			<main>
				<h1>Start sign-in again</h1>
				<p role="alert" tabindex={-1} autofocus>
					This confirmation has expired or is no longer available. Return to sign-in to see your options.
				</p>
				<a href={link("", back)}>Return to sign-in</a>
			</main>
		</div>
	);
}

export function ConfirmGoogle({ id, email, methods, sent, message, invalid, back, settings, ready }: {
	id: string;
	email: string;
	methods: SignInMethods;
	sent: boolean;
	message?: string;
	invalid?: "code" | "password";
	back: string;
	settings?: "en" | "ja";
	ready?: boolean;
}) {
	const marker = <><input type="hidden" name="connection" value={id} /><Back back={back} /></>;
	const ja = settings === "ja";
	const button = settings ? (ja ? "本人確認を続ける" : "Verify and continue") : "Connect Google and sign in";
	const action = settings ? "review-" : "confirm-";
	return (
		<div class="tp account" data-screen="signin">
			<main>
				<h1>{ja ? "Google を接続しますか？" : "Connect Google?"}</h1>
				{!settings ? <p>Google verified {email}. To use Google for future sign-ins, confirm your team account with the same email.</p> :
					ready ? <p>{ja ? "本人確認ができました。次回から Google でログインするには、5 分以内に次のメールアドレスと一致する Google アカウントを選択してください。" :
						"To sign in with Google next time, choose the Google account matching this email within five minutes of verification."} <strong>{email}</strong></p> :
					<p>{ja ? "普段のログイン方法で本人確認をしてください。キャンセルしても現在のログイン方法は変わりません。" :
						"First, verify your account with a method you already use. You can cancel and keep your current sign-in."}</p>}
				{message && <p role="alert" id="feedback" tabindex={-1} autofocus={!invalid}>{message}</p>}
				<div class="sign-in">
					{ready && (
						<form class="fields" method="post" action="/account">
							{marker}
							<button type="submit" class="primary" name="action" value="connect-google">{ja ? "Google を接続" : "Connect Google"}</button>
						</form>
					)}
					{!ready && methods.code && sent && (
						<form class="fields" method="post" action="/account">
							{marker}
							<p id="code-help">{ja ? "開始から 15 分以内に Google 接続用の確認コードを入力してください。再送は 1 分後にできます。2 回リクエストした場合は最大 1 時間お待ちください。" : "Use the Google confirmation code here within 15 minutes of starting. Wait a minute between requests. After two requests, you may need to wait an hour or sign in another way."}</p>
							<label>{ja ? "確認コード" : "Confirmation code"}<input name="code" required autocomplete="one-time-code" spellcheck={false}
								autofocus={invalid === "code"} aria-invalid={invalid === "code" ? "true" : undefined}
								aria-describedby={invalid === "code" ? "feedback code-help" : "code-help"} /></label>
							<button type="submit" class="primary" name="action" value={action + "code"}>{button}</button>
						</form>
					)}
					{!ready && methods.code && (
						<form class="fields" method="post" action="/account">
							{marker}
							<button type="submit" name="action" value={action + "send"}>{ja ? (sent ? "コードを再送" : "コードをメールで受け取る") : sent ? "Request another code" : "Email me a code"}</button>
						</form>
					)}
					{!ready && methods.password && (
						<form class="fields" method="post" action="/account">
							{marker}
							<label>{ja ? "チームのパスワード" : "Team password"}<input type="password" name="password" required autocomplete="current-password"
								autofocus={invalid === "password"} aria-invalid={invalid === "password" ? "true" : undefined}
								aria-describedby={invalid === "password" ? "feedback" : undefined} /></label>
							<button type="submit" class="primary" name="action" value={action + "password"}>{button}</button>
						</form>
					)}
					{!ready && !methods.password && !methods.code && <p>{ja ? "本人確認に使える方法がありません。チーム管理者にお問い合わせください。" : "No confirmation method is available. Ask a team administrator for help."}</p>}
					<form class="fields" method="post" action="/account">
						{marker}
						<button type="submit" name="action" value={action + "cancel"}>{settings ? (ja ? "キャンセル" : "Cancel") : "Cancel and return to sign-in"}</button>
					</form>
				</div>
			</main>
		</div>
	);
}
