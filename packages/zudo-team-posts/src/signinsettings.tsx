import { type Bindings, type Identity, sameOrigin } from "./auth.js";
import { formFields } from "./body.js";
import { BackLink, type PendingFrame, problemPage } from "./shell.js";
import {
	chosenMethods,
	googleEnabled,
	type MethodsProblem,
	saveMethods,
	type SignInMethod,
	signInMethods,
} from "./signin.js";

const address = "/?view=sign-in";
const names: readonly SignInMethod[] = ["google", "password", "code"];
const problems: Record<MethodsProblem, string> = {
	none: "Keep at least one way to sign in that works.",
	locked:
		"You could not sign in again yourself. Connect Google under “Your account” first, or keep another way on.",
};

/** Team settings → Sign-in: which methods the whole site offers. */
export async function signInSettings(
	request: Request,
	env: Bindings,
	me: Identity,
	shell: PendingFrame,
) {
	if (me.role !== "admin") return new Response(null, { status: 403 });
	let problem: MethodsProblem | null = null;
	let shown = await chosenMethods(env);
	const ready = googleEnabled(env);
	if (request.method === "POST") {
		const reject = (status: number) =>
			problemPage(
				shell,
				status,
				"Sign-in unchanged",
				"Review the settings before trying again.",
				{ href: address, label: "Reload sign-in settings" },
			);
		if (!sameOrigin(request, env)) return reject(403);
		if (
			request.headers.get("content-type")?.split(";")[0] !==
			"application/x-www-form-urlencoded"
		)
			return reject(415);
		const form = await formFields(request, 1024);
		if (!form) return reject(413);
		if (
			Array.from(form).some(
				([key, value]) =>
					value !== "yes" ||
					!names.some((name) => name === key) ||
					form.getAll(key).length !== 1,
			)
		)
			return reject(400);
		const wanted = {
			google: form.has("google"),
			password: form.has("password"),
			code: form.has("code"),
		};
		problem = await saveMethods(env, me, wanted);
		if (!problem)
			return new Response(null, {
				status: 303,
				headers: { Location: address + "&saved=1" },
			});
		shown = wanted;
	}
	const [active, counts] = await Promise.all([
		signInMethods(env),
		env.DB.prepare(
			`SELECT count(*) members,
 count(CASE WHEN EXISTS(SELECT 1 FROM account WHERE userId=m.id AND providerId='google') THEN 1 END) google,
 count(CASE WHEN EXISTS(SELECT 1 FROM account WHERE userId=m.id AND providerId='credential') THEN 1 END) password
 FROM tp_members m WHERE role!='revoked'`,
		).first<{ members: number; google: number; password: number }>(),
	]);
	const of = (count = 0) =>
		`${count} of ${counts?.members ?? 0} ${counts?.members === 1 ? "member" : "members"}`;
	const saved =
		!problem && new URL(request.url).searchParams.get("saved") === "1";
	const rows: Record<SignInMethod, { label: string; about: string }> = {
		google: {
			label: "Google",
			about: ready
				? `Members can connect Google during sign-in with an email code or password. With Google alone, only members already connected can sign back in. ${of(counts?.google)} connected.`
				: "Not available yet: this installation has no Google credentials. The setup guide says how to add them.",
		},
		password: {
			label: "Password",
			about: `Members set their own password with a code we email them. ${of(counts?.password)} set one.`,
		},
		code: {
			label: "Email code",
			about: "Members get a new code by email each time they sign in.",
		},
	};
	return shell(
		<div class="notifications public-settings">
			<BackLink href="/?view=team" label="Team settings" />
			<h1>Sign-in</h1>
			<p>The sign-in page offers only what is on here.</p>
			{saved && <output>Saved. The sign-in page now offers these.</output>}
			{problem && (
				<p id="feedback" role="alert" tabindex={-1} autofocus>
					{problems[problem]}
				</p>
			)}
			<section class="box">
				<form method="post" action={address}>
					{names.map((name) => {
						const { label, about } = rows[name];
						return (
							<label class="setting-row" key={name}>
								<span>
									<strong>{label}</strong>
									<em id={"about-" + name}>{about}</em>
								</span>
								<input
									type="checkbox"
									name={name}
									value="yes"
									aria-label={label}
									aria-describedby={"about-" + name}
									checked={shown[name] && (name !== "google" || ready)}
									disabled={name === "google" && !ready}
								/>
							</label>
						);
					})}
					{!problem && active.code && !shown.code && (
						<p>
							Email codes still work, because nothing else that is on is
							available.
						</p>
					)}
					<p>
						Invitations always work by email code. People who are signed in stay
						signed in.
					</p>
					<div class="line">
						<button type="submit" class="primary">
							Save sign-in
						</button>
					</div>
				</form>
			</section>
		</div>,
		{ title: "Sign-in settings", status: problem ? 409 : undefined },
	);
}
