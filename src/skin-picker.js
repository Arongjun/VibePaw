// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * Compute collapsible skin picker layout so the character grid stays capped
 * at 2 rows (6 slots) by default even as more built-in or workshop pets are added.
 */
export function computeSkinPickerLayout({
  skinIds = [],
  activeSkin = "",
  customPets = [],
  activeCustomPetId = "",
  expanded = false,
  maxCollapsedSlots = 6,
} = {}) {
  const safeSkinIds = Array.isArray(skinIds) ? skinIds : [];
  const safeCustomPets = Array.isArray(customPets) ? customPets : [];
  const totalCount = safeSkinIds.length + safeCustomPets.length;
  const needsToggle = totalCount > maxCollapsedSlots;
  const isExpanded = needsToggle && !!expanded;

  let visibleSkinIndices;
  let visibleCustomPets;
  let showInlineMore = false;
  let showCollapseBar = false;

  if (!needsToggle || isExpanded) {
    visibleSkinIndices = safeSkinIds.map((_, idx) => idx);
    visibleCustomPets = safeCustomPets;
    showCollapseBar = isExpanded;
  } else {
    const skinSlots = Math.min(safeSkinIds.length, Math.max(1, maxCollapsedSlots - 1));
    const activeIdx = activeCustomPetId ? -1 : safeSkinIds.indexOf(activeSkin);
    if (activeIdx >= skinSlots) {
      visibleSkinIndices = [];
      for (let i = 0; i < skinSlots - 1; i++) visibleSkinIndices.push(i);
      visibleSkinIndices.push(activeIdx);
    } else {
      visibleSkinIndices = [];
      for (let i = 0; i < skinSlots; i++) visibleSkinIndices.push(i);
    }
    const activeCp = activeCustomPetId
      ? safeCustomPets.find((cp) => cp && cp.id === activeCustomPetId) || null
      : null;
    visibleCustomPets = activeCp ? [activeCp] : [];
    showInlineMore = true;
  }

  const hiddenCount = Math.max(
    0,
    (safeSkinIds.length - visibleSkinIndices.length) +
      (safeCustomPets.length - visibleCustomPets.length),
  );

  const visibleGridCount = visibleSkinIndices.length + (showInlineMore ? 1 : 0);
  const rem = visibleGridCount % 3;
  const lastRowSpan = rem === 1 ? "full" : rem === 2 ? "half" : "normal";

  return {
    totalCount,
    needsToggle,
    expanded: isExpanded,
    visibleSkinIndices,
    visibleCustomPets,
    hiddenCount,
    showInlineMore,
    showCollapseBar,
    lastRowSpan,
  };
}

/**
 * Apply collapsible skin picker state to a `.skin-picker` container in the DOM.
 */
export function applySkinPickerDOM({
  pickerEl,
  activeSkin = "",
  customPets = [],
  activeCustomPetId = "",
  expanded = false,
  maxCollapsedSlots = 6,
  renderFilter = "all",
}) {
  if (!pickerEl) return null;
  const skinBtns = Array.from(pickerEl.querySelectorAll("[data-skin]"));
  const moreBtn = pickerEl.querySelector('[data-act="toggle-skins"].skin-more-btn');
  const collapseBtn = pickerEl.querySelector('[data-act="toggle-skins"].skin-collapse-bar');
  const cpBar = pickerEl.querySelector(".custom-pets-bar");
  const filterTabs = Array.from(pickerEl.querySelectorAll("[data-skin-filter]"));

  const safeFilter = renderFilter === "2d" || renderFilter === "3d" ? renderFilter : "all";
  filterTabs.forEach((tab) => {
    const on = tab.dataset.skinFilter === safeFilter;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", String(on));
  });

  // 按 2D / 3D 筛选时直接展示对应维度全部角色（不折叠），保持「全部」视图与既有布局完全一致
  if (safeFilter !== "all") {
    const matching = [];
    skinBtns.forEach((el) => {
      const kind = el.dataset.renderType === "2d" ? "2d" : "3d";
      const on = !activeCustomPetId && el.dataset.skin === activeSkin;
      el.classList.toggle("active", on);
      el.setAttribute("aria-checked", String(on));
      const show = kind === safeFilter;
      el.hidden = !show;
      el.classList.remove("is-span-full", "is-span-half");
      if (show) matching.push(el);
    });
    const rem = matching.length % 3;
    if (rem === 1 && matching.length >= 1) matching[matching.length - 1].classList.add("is-span-full");
    else if (rem === 2 && matching.length >= 2) {
      matching[matching.length - 2].classList.add("is-span-half");
      matching[matching.length - 1].classList.add("is-span-half");
    }
    if (moreBtn) moreBtn.hidden = true;
    if (collapseBtn) collapseBtn.hidden = true;
    const showCustom = safeFilter === "3d" ? (Array.isArray(customPets) ? customPets : []) : [];
    if (cpBar) {
      if (!showCustom.length) {
        cpBar.hidden = true;
        cpBar.replaceChildren();
      } else {
        cpBar.hidden = false;
        cpBar.replaceChildren(
          ...showCustom.map((cp) => {
            const wrap = document.createElement("div");
            wrap.className = `cp-chip${cp.id === activeCustomPetId ? " active" : ""}`;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "cp-chip-btn";
            btn.dataset.act = "custom-pet";
            btn.dataset.petId = cp.id;
            btn.title = `切换到工坊角色：${cp.name}`;
            const dot = document.createElement("i");
            dot.className = "cp-dot";
            dot.style.background = cp.color || cp.colors?.primary || "#38bdf8";
            const lbl = document.createElement("span");
            lbl.textContent = cp.name;
            btn.append(dot, lbl);
            const edit = document.createElement("button");
            edit.type = "button";
            edit.className = "cp-edit";
            edit.dataset.act = "custom-pet-edit";
            edit.dataset.petId = cp.id;
            edit.title = "在 3D 创意工坊中继续编辑或分享";
            edit.textContent = "✎";
            const del = document.createElement("button");
            del.type = "button";
            del.className = "cp-del";
            del.dataset.act = "custom-pet-del";
            del.dataset.petId = cp.id;
            del.title = "移除该角色";
            del.textContent = "×";
            wrap.append(btn, edit, del);
            return wrap;
          }),
        );
      }
    }
    pickerEl.classList.add("is-expanded");
    pickerEl.dataset.renderFilter = safeFilter;
    return {
      totalCount: matching.length + showCustom.length,
      needsToggle: false,
      expanded: true,
      visibleSkinIndices: [],
      visibleCustomPets: showCustom,
      hiddenCount: 0,
      showInlineMore: false,
      showCollapseBar: false,
      lastRowSpan: rem === 1 ? "full" : rem === 2 ? "half" : "normal",
    };
  }
  pickerEl.dataset.renderFilter = "all";

  const skinIds = skinBtns.map((el) => el.dataset.skin || "");
  const layout = computeSkinPickerLayout({
    skinIds,
    activeSkin,
    customPets,
    activeCustomPetId,
    expanded,
    maxCollapsedSlots,
  });

  const visibleSet = new Set(layout.visibleSkinIndices);
  const visibleGridEls = [];

  skinBtns.forEach((el, idx) => {
    const on = !activeCustomPetId && el.dataset.skin === activeSkin;
    el.classList.toggle("active", on);
    el.setAttribute("aria-checked", String(on));
    const show = visibleSet.has(idx);
    el.hidden = !show;
    el.classList.remove("is-span-full", "is-span-half");
    if (show) visibleGridEls.push(el);
  });

  if (moreBtn) {
    moreBtn.hidden = !layout.showInlineMore;
    moreBtn.classList.remove("is-span-full", "is-span-half");
    moreBtn.setAttribute("aria-expanded", "false");
    const lbl = moreBtn.querySelector("[data-skin-more-label]");
    if (lbl) lbl.textContent = layout.hiddenCount > 0 ? `更多 +${layout.hiddenCount}` : "全部";
    moreBtn.title = `展开全部 ${layout.totalCount} 个角色`;
    if (layout.showInlineMore) visibleGridEls.push(moreBtn);
  }

  if (visibleGridEls.length > 0) {
    if (layout.lastRowSpan === "full") {
      visibleGridEls[visibleGridEls.length - 1].classList.add("is-span-full");
    } else if (layout.lastRowSpan === "half" && visibleGridEls.length >= 2) {
      visibleGridEls[visibleGridEls.length - 2].classList.add("is-span-half");
      visibleGridEls[visibleGridEls.length - 1].classList.add("is-span-half");
    }
  }

  if (cpBar) {
    if (!layout.visibleCustomPets.length) {
      cpBar.hidden = true;
      cpBar.innerHTML = "";
    } else {
      cpBar.hidden = false;
      cpBar.replaceChildren(
        ...layout.visibleCustomPets.map((cp) => {
          const wrap = document.createElement("div");
          wrap.className = `cp-chip${cp.id === activeCustomPetId ? " active" : ""}`;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "cp-chip-btn";
          btn.dataset.act = "custom-pet";
          btn.dataset.petId = cp.id;
          btn.title = `切换到工坊角色：${cp.name}`;
          const dot = document.createElement("i");
          dot.className = "cp-dot";
          dot.style.background = cp.color || cp.colors?.primary || "#38bdf8";
          const lbl = document.createElement("span");
          lbl.textContent = cp.name;
          btn.append(dot, lbl);

          const edit = document.createElement("button");
          edit.type = "button";
          edit.className = "cp-edit";
          edit.dataset.act = "custom-pet-edit";
          edit.dataset.petId = cp.id;
          edit.title = "在 3D 创意工坊中继续编辑或分享";
          edit.textContent = "✎";

          const del = document.createElement("button");
          del.type = "button";
          del.className = "cp-del";
          del.dataset.act = "custom-pet-del";
          del.dataset.petId = cp.id;
          del.title = "移除该角色";
          del.textContent = "×";
          wrap.append(btn, edit, del);
          return wrap;
        }),
      );
    }
  }

  if (collapseBtn) {
    collapseBtn.hidden = !layout.showCollapseBar;
    collapseBtn.setAttribute("aria-expanded", "true");
    const lbl = collapseBtn.querySelector("[data-skin-collapse-label]");
    if (lbl) lbl.textContent = `收起角色（共 ${layout.totalCount} 个）`;
  }

  pickerEl.classList.toggle("is-expanded", layout.expanded);
  return layout;
}
