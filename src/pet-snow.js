// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw)

// Register before reading. A late startup reply must not revive a disabled scene.
// Renderer consults this bit on its normal clock, never by polling native state.
export async function bindPetSnow(listen, invoke, apply) {
  let received = false;
  try {
    await listen("pet-snow-active", (event) => {
      received = true;
      apply(event?.payload === true);
    });
    const initial = await invoke("get_pet_snow_active");
    if (!received) apply(initial === true);
  } catch {
    if (!received) apply(false);
  }
}
