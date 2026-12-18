// SPDX-License-Identifier: GPL-3.0-only
// Only the two explicit snow workshop buttons can request this sequence.
export async function switchSnowMinigame(call, action) {
  if (action !== "snow_bowling" && action !== "snow_merge") throw new TypeError("Unknown snow game");
  await call("snow_action", { action: "close_snow_minigame" });
  // Wait for native click-through before arming another short session.
  await call("set_snow_interactive", { enabled: false });
  try {
    if (!(await call("set_snow_interactive", { enabled: true }))?.interactiveMode ||
        !await call("snow_action", { action })) throw new Error("Snow unavailable");
  } catch (err) {
    await call("set_snow_interactive", { enabled: false }).catch(() => {});
    throw err;
  }
}
