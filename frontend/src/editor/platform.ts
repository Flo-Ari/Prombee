/** ?mobile=1 also enables the Android layout in the browser iteration preview. */
export const isMobile = typeof window !== "undefined" &&
  (new URLSearchParams(window.location.search).get("mobile") === "1" || !!(window as any).PrombeeAndroid);
