/** localStorage key for the desktop sidebar preference (server-safe constant). */
export const SIDEBAR_KEY = "tl-sidebar";

/**
 * Narrow desktop (fine, hovering pointer; e.g. a wallet side panel narrows the
 * window): the sidebar is shown as the 72px rail regardless of preference.
 * Must match the "compact" media query in globals.css.
 */
export const COMPACT_DESKTOP_QUERY =
  "(min-width: 600px) and (max-width: 1023px) and (hover: hover) and (pointer: fine)";

/**
 * Runs in <head> before first paint (no flash, no hydration mismatch: React
 * never renders these attributes). Applies the stored preference to
 * data-sidebar, and sets data-sidebar-auto while the compact-desktop query
 * matches, updating it on resize. The automatic state never touches storage,
 * so the user's own choice returns once there is room again.
 */
export const SIDEBAR_BOOT_SCRIPT = `(function(){var d=document.documentElement;try{if(localStorage.getItem(${JSON.stringify(SIDEBAR_KEY)})==="collapsed")d.dataset.sidebar="collapsed"}catch(e){}var m=window.matchMedia&&window.matchMedia(${JSON.stringify(COMPACT_DESKTOP_QUERY)});if(!m)return;function a(){if(m.matches)d.dataset.sidebarAuto="";else delete d.dataset.sidebarAuto;window.dispatchEvent(new Event("tl-sidebar-change"))}a();m.addEventListener?m.addEventListener("change",a):m.addListener(a)})();`;
