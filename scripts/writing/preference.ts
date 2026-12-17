import { load, save, watch } from "./settings.js";

// Local to the authenticated device. No editor or network client on /account.
const control = document.querySelector<HTMLInputElement>("[data-vim-member]");
const member = control?.dataset.vimMember;
if (control && member) {
	function unavailable(input: HTMLInputElement) {
		input.disabled = true;
		const status = document.getElementById("vim-status");
		if (status)
			status.textContent = "Enable site storage to remember this preference.";
	}
	const sync = () => {
		control.checked = load(member).vim;
	};
	control.onchange = () => {
		if (!save(member, { ...load(member), vim: control.checked })) {
			control.checked = !control.checked;
			unavailable(control);
		}
	};
	watch(member, sync);
	addEventListener("pageshow", sync);
	sync();
	control.closest<HTMLElement>("[hidden]")?.removeAttribute("hidden");
}
