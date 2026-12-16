// Local to the authenticated device. No editor or network client on /account.
const control = document.querySelector<HTMLInputElement>("[data-vim-member]");
if (control?.dataset.vimMember) {
	const key = "team-posts:" + control.dataset.vimMember + ":vim";
	function unavailable(input: HTMLInputElement) {
		input.disabled = true;
		const status = document.getElementById("vim-status");
		if (status)
			status.textContent = "Enable site storage to remember this preference.";
	}
	const sync = () => {
		try {
			control.checked = localStorage.getItem(key) === "on";
		} catch {
			unavailable(control);
		}
	};
	control.onchange = () => {
		try {
			localStorage.setItem(key, control.checked ? "on" : "off");
		} catch {
			control.checked = !control.checked;
			unavailable(control);
		}
	};
	addEventListener("storage", (event) => {
		if (event.key === key || event.key === null) sync();
	});
	addEventListener("pageshow", sync);
	sync();
	control.closest<HTMLElement>("[hidden]")?.removeAttribute("hidden");
}
