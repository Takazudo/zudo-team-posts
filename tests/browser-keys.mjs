const mac = process.platform === "darwin";

export const docStart = mac ? "Meta+ArrowUp" : "Control+Home";
export const docEnd = mac ? "Meta+ArrowDown" : "Control+End";
export const undo = mac ? "Meta+z" : "Control+z";
export const redo = mac ? "Meta+Shift+z" : "Control+y";
export const selectAll = mac ? "Meta+a" : "Control+a";
export const modEnter = mac ? "Meta+Enter" : "Control+Enter";
