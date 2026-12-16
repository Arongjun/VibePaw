// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as presenceUi from "../src/presence-ui.js";

const menu = readFileSync(new URL("../src/pet-menu.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const NOT_SAVED = "本次已停发，未保存，重启可能恢复";

// Run the real entry-point handlers without bootstrapping the desktop renderer.
function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Missing UI section starting with ${start}`);
  return source.slice(first, last);
}

function element() {
  const attrs = new Map();
  const clicks = [];
  let text = "";
  const el = {
    hidden: true,
    className: "",
    get textContent() { return el.children.length ? el.children.map((child) => child.textContent).join("") : text; },
    set textContent(value) { text = value; el.children = []; },
    children: [],
    setAttribute(key, value) { attrs.set(key, value); },
    getAttribute(key) { return attrs.get(key); },
    append(...children) { el.children.push(...children); },
    replaceChildren(...children) { text = ""; el.children = children; },
    addEventListener(type, listener) { if (type === "click") clicks.push(listener); },
    click() { return Promise.all(clicks.map((fn) => fn({ stopPropagation() {} }))); },
    get innerHTML() { assert.fail("render via safe DOM"); },
    set innerHTML(_) { assert.fail("render via safe DOM"); },
  };
  el.classList = {
    contains(name) { return el.className.split(" ").includes(name); },
    toggle(name, force) {
      const names = new Set(el.className.split(" ").filter(Boolean));
      if (force) names.add(name);
      else names.delete(name);
      el.className = [...names].join(" ");
    },
    add(name) { this.toggle(name, true); },
    remove(name) { this.toggle(name, false); },
  };
  return el;
}

function createHarness() {
  const calls = [];
  let allowSave = false;
  return {
    calls,
    allowSave() { allowSave = true; },
    bindings: {
      ...presenceUi,
      T: true,
      async invoke(cmd, args) {
        calls.push([cmd, { ...args }]);
        if (!allowSave) throw "presence_disable_not_saved: presence_write: read-only";
        return { enabled: false, noticeAcked: true, persistError: false };
      },
    },
  };
}

const disableCall = ["set_presence_enabled", { enabled: false }];

test("pet-menu opt-out renders a safe inline retry and clears it after the opt-out is saved", async () => {
  const { bindings, calls, allowSave } = createHarness();
  const toggle = element();
  const notice = element();
  const toggleInMenu = runInNewContext(`
    ${section(menu, "const presenceBtnEl =", "async function copyAgentPromptSafe")}
    renderPresenceSettings({ enabled: true, noticeAcked: true });
    async (act) => {
      ${section(menu, '  if (act === "presence-toggle")', '  if (act === "agent-api-toggle")')}
    };
  `, {
    ...bindings,
    document: {
      createElement: element,
      getElementById: (id) => ({ "menu-presence": toggle, "menu-presence-notice": notice })[id],
    },
    syncMenuHeight() {},
  });

  await toggleInMenu("presence-toggle");
  assert.equal(notice.hidden, false);
  assert.equal(notice.children[0].textContent, NOT_SAVED);
  assert.equal(notice.children[1].textContent, "重试保存");
  assert.equal(toggle.getAttribute("aria-checked"), "false");

  allowSave();
  await notice.children[1].click();
  assert.deepEqual(calls, [disableCall, disableCall]);
  assert.equal(notice.hidden, false);
  assert.equal(notice.textContent, presenceUi.PRESENCE_DETAILS);
  assert.equal(notice.children.length, 0);
  assert.equal(toggle.getAttribute("aria-checked"), "false");
});

test("main explicit opt-out failure still renders a retry and clears it on save", async () => {
  const { bindings, calls, allowSave } = createHarness();
  const updateToastEl = element();
  const S = { presenceEnabled: true };
  const timers = [];
  const optOut = runInNewContext(`
    ${section(app, "// ---- P3 匿名在线计数：", "function syncPresencePetKind")}
    ${section(app, "let updateToastTimer =", "function openGithubStarPage")}
    () => savePresenceEnabled(false);
  `, {
    ...bindings,
    document: { createElement: element },
    BOOT_STORAGE: localReminderPrefs().storage,
    S,
    updateToastEl,
    updateMenuState() {},
    layoutTopHud() {},
    syncHitShape() {},
    requestAnimationFrame() {},
    setTimeout: (fn) => timers.push(fn),
    clearTimeout() {},
  });
  const button = (label) => updateToastEl.children[1].children.find((el) => el.textContent === label);

  await optOut();
  assert.equal(updateToastEl.hidden, false);
  assert.ok(updateToastEl.classList.contains("presence"));
  assert.equal(updateToastEl.children[0].children[1].textContent, NOT_SAVED);
  assert.equal(S.presenceEnabled, false);
  assert.equal(S.presencePersistError, true);

  allowSave();
  await button("重试保存").click();
  for (const timer of timers) timer();
  assert.deepEqual(calls, [disableCall, disableCall]);
  assert.equal(updateToastEl.hidden, true);
  assert.equal(S.presenceEnabled, false);
  assert.equal(S.presencePersistError, false);
});

test("real first-run entry point opens no consent UI and makes no consent writes", async () => {
  for (const st of [
    { enabled: false, noticeAcked: false, persistError: false, legacyPending: false },
    { enabled: true, noticeAcked: false, persistError: false },
    { enabled: true, noticeAcked: true, persistError: false },
    { enabled: false, noticeAcked: true, persistError: false },
  ]) {
    const calls = [];
    const S = {};
    const start = runInNewContext(`
      ${section(app, "// ---- P3 匿名在线计数：", "function syncPresencePetKind")}
      initPresence;
    `, {
      ...presenceUi, T: true, S, BOOT_STORAGE: new Map(),
      invoke: async (cmd) => { calls.push(cmd); return st; },
      updateToastEl: element(),
      updateMenuState() {},
      syncPresencePetKind() {},
      showUpdateToast: () => assert.fail("no first-run consent toast"),
    });
    await start();
    assert.equal(S.presenceEnabled, st.enabled && st.noticeAcked);
    assert.deepEqual(calls, ["get_presence_settings"]);
  }
  assert.match(app, /stats\.recordKey\(/, "local daily count still exists");
  const presenceTouch = section(app, "function touchPresenceActivity", "async function undoLastAgentPetChange");
  assert.match(presenceTouch, /!S\.presenceEnabled/);
});

const legacyPending = { enabled: false, noticeAcked: false, persistError: false, legacyPending: true };
const declinedPresence = { enabled: false, noticeAcked: true, persistError: false, legacyPending: false };
const optedPresence = { ...declinedPresence, enabled: true };

function localReminderPrefs() {
  const data = new Map();
  return {
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) },
    count: () => [...data.values()].length,
  };
}

test("local reminder timing: 72-hour minimum, two total, no repeat on invalid storage or clock rollback", () => {
  const {storage} = localReminderPrefs();
  const start = 1_800_000_000_000;
  const due = start + presenceUi.PRESENCE_REMIND_AFTER_MS;
  const consume = (now, o = {}) => presenceUi.consumeLegacyPresenceReminder(legacyPending, storage, {now, ...o});
  assert.equal(presenceUi.legacyPresenceReminderDueAt(legacyPending, storage), 0);
  assert.equal(consume(start, {initialOnly:true}), true);
  assert.equal(presenceUi.legacyPresenceReminderDueAt(legacyPending, storage), due);
  for (const t of [start - 10000, start, start + 48*3600000, due - 1]) assert.equal(consume(t), false);
  assert.equal(consume(due, {initialOnly:true}), false, "normal app startup is never a second prompt");
  assert.equal(consume(due), true);
  assert.equal(presenceUi.legacyPresenceReminderDueAt(legacyPending, storage), null);
  for (const t of [start, due, start + 6*24*3600000, start + 7*24*3600000, Number.MAX_SAFE_INTEGER]) {
    assert.equal(consume(t), false, "neither wall-clock jumps nor more time reset the cap");
  }
  for (const st of [declinedPresence, optedPresence, {...legacyPending, persistError:true}, {
    ...legacyPending, legacyPending:false,
  }]) assert.equal(presenceUi.consumeLegacyPresenceReminder(st, localReminderPrefs().storage, {now:start}), false);
  assert.equal(presenceUi.consumeLegacyPresenceReminder(legacyPending, {getItem:()=>null,setItem(){}}, {now:start}), false);
  assert.equal(presenceUi.consumeLegacyPresenceReminder(legacyPending, {getItem:()=>"{broken"}, {now:start}), false);
});

test("startup and background poll: no prompting for fresh or auto-start, ready after 72h without wake/UI/IPC", async () => {
  const {storage} = localReminderPrefs();
  const start = 1_800_000_000_000;
  const due = start + presenceUi.PRESENCE_REMIND_AFTER_MS;
  let now = start;
  const calls = [], toasts = [];
  const boot = (silent) => {
    const S = { autostartSilent: silent };
    const updateToastEl = element();
    const entry = runInNewContext(`
      ${section(app, "// ---- P3 匿名在线计数：", "function syncPresencePetKind")}
      ({ initPresence, markPresenceReminderReady });
    `, {
      ...presenceUi, T: true, S, BOOT_STORAGE: storage, Date: {now:() => now}, updateToastEl,
      document: { hidden:false, hasFocus:()=>true },
      async invoke(cmd, args) { calls.push([cmd,{...args}]); return legacyPending; },
      updateMenuState() {}, syncPresencePetKind() {},
      showUpdateToast(toast) { toasts.push(toast); }, hideUpdateToast(){},
    });
    return {S, ...entry};
  };
  await boot(true).initPresence();
  assert.equal(toasts.length, 0, "silent boot never raises the pet window");
  const early = boot(false);
  await early.initPresence();
  assert.equal(toasts.length, 1);
  assert.ok(toasts[0].autoHideMs > 0);
  assert.deepEqual(Array.from(toasts[0].actions, a=>a.label), ["开启计数","暂不开启","不再提醒"]);
  await toasts[0].actions[1].onClick();
  assert.equal(calls.length, 2);
  assert.equal(calls.some(([cmd])=>cmd!=="get_presence_settings"), false, "temporarily decline sends no settings write");
  const bg = boot(true);
  await bg.initPresence();
  assert.equal(bg.S.presenceReminderReady, false);
  bg.markPresenceReminderReady(due-1);
  assert.equal(bg.S.presenceReminderReady, false);
  bg.markPresenceReminderReady(due);
  assert.equal(bg.S.presenceReminderReady, true);
  assert.equal(toasts.length, 1);
  assert.equal(calls.length, 3, "idle tick marks only an in-memory value");
  now = due;
  await boot(false).initPresence();
  assert.equal(toasts.length, 1, "no auto-second even another ordinary launch");
});

test("preferences entry honors trusted open, at most one reminder after initial, and hard stop even if save fails", async () => {
  const build = (storage, st=legacyPending, {now = 1_800_000_000_000, ready = true, fail = false} = {}) => {
    const calls = [], reminder = element(), prefs = element();
    let backend=st;
    const handle = runInNewContext(`
      ${section(menu, "const presenceBtnEl =", "async function copyAgentPromptSafe")}
      ${section(menu, "function setMoreOpen", "function setAiDrawerOpen")}
      async (trusted) => {
        const e = {isTrusted: trusted}, act="toggle-more";
        ${section(menu, '  if (act === "toggle-more")', '  if (act === "toggle-import")')}
      };
    `, {
      ...presenceUi, T:true, Date:{now:()=>now}, moreOpen:false, lastState:{ presenceReminderReady: ready },
      menuMoreEl:prefs, moreBtn:element(), syncMenuHeight(){}, getSafeLocalStorage:()=>storage,
      document:{
        hidden:false, createElement: element,
        getElementById:(id)=>id==="menu-presence-reminder"?reminder:element(),
      },
      async invoke(cmd,args) {
        calls.push([cmd,{...args}]);
        if(cmd==="set_presence_enabled") {
          if(fail)throw new Error("presence_disable_not_saved: failed");
          backend=args.enabled?optedPresence:declinedPresence;
        }
        return backend;
      },
    });
    return {async open(trusted=true) { await handle(trusted); await new Promise(r=>setImmediate(r)); }, reminder, calls};
  };
  const {storage, count} = localReminderPrefs();
  const now=1_800_000_000_000;
  const due=now+presenceUi.PRESENCE_REMIND_AFTER_MS;
  const synthetic=build(storage);
  await synthetic.open(false);
  assert.equal(synthetic.reminder.hidden,true);
  assert.equal(count(),0);
  const waiting=build(storage,legacyPending,{ready:false});
  await waiting.open();
  assert.equal(waiting.reminder.hidden,true);
  const first=build(storage);
  await first.open();
  assert.equal(first.reminder.hidden,false);
  await first.reminder.children[1].children[1].click();
  assert.equal(first.reminder.hidden,true);
  assert.equal(first.calls.every(([cmd])=>cmd!=="set_presence_enabled"),true);
  const early=build(storage,legacyPending,{now:due-1});
  await early.open();
  assert.equal(early.reminder.hidden,true);
  const second=build(storage,legacyPending,{now:due});
  await second.open();
  assert.equal(second.reminder.hidden,false);
  const exhausted=build(storage,legacyPending,{now:due+6*24*3600000});
  await exhausted.open();
  assert.equal(exhausted.reminder.hidden,true);
  assert.ok(!second.calls.some(([cmd])=>cmd==="set_presence_enabled"),"no write on showing");

  const stop=localReminderPrefs().storage;
  const deny=build(stop,legacyPending,{fail:true});
  await deny.open();
  await deny.reminder.children[1].children[2].click();
  assert.deepEqual(deny.calls.at(-1),disableCall);
  const after=build(stop,legacyPending,{now:due+10});
  await after.open();
  assert.equal(after.reminder.hidden,true,"explicit permanent stop survives failed enrollment save");
  const oldOptOut=build(localReminderPrefs().storage,declinedPresence);
  await oldOptOut.open();
  assert.equal(oldOptOut.reminder.hidden,true);
});

test("first-time enable is one atomic explicit switch, not another permission prompt", async () => {
  const confirmed = { enabled: true, noticeAcked: true, persistError: false };
  assert.equal(presenceUi.isPresenceEnabled({ enabled: true }), false);
  assert.equal(presenceUi.isPresenceEnabled({ enabled: true, noticeAcked: false }), false);
  assert.equal(presenceUi.isPresenceEnabled(confirmed), true);
  const calls = [], saved = [], failures = [];
  let fail = true;
  const save = presenceUi.createPresenceSaver(async (cmd, args) => {
    calls.push([cmd, args]);
    if (fail) throw new Error("write failed");
    return confirmed;
  }, {
    onSaved: state => saved.push(state),
    onFailure: (...args) => failures.push(args),
  });
  await save(true);
  assert.deepEqual(saved, []);
  assert.deepEqual(failures, [[true, false]]);
  fail = false;
  await save(true);
  assert.deepEqual(saved, [confirmed]);
  const enable = ["set_presence_enabled", { enabled: true }];
  assert.deepEqual(calls, [enable, enable]);
});

test("opting out while an explicit enable is saving persists the final choice", async () => {
  const waiting = Promise.withResolvers();
  const calls = [], saved = [];
  const save = presenceUi.createPresenceSaver(async (cmd, args) => {
    calls.push([cmd, args]);
    if (args?.enabled) return waiting.promise;
    return { enabled: false, noticeAcked: true };
  }, { onSaved: state => saved.push(state), onFailure: () => assert.fail("Unexpected failure") });

  const pending = save(true);
  await save(false);
  waiting.resolve({ enabled: true, noticeAcked: true });
  await pending;
  assert.deepEqual(calls, [["set_presence_enabled", { enabled: true }], disableCall]);
  assert.deepEqual(saved, [{ enabled: false, noticeAcked: true }]);
});

test("confirmed settings do not need another acknowledgment; invalid replies never claim success", async () => {
  for (const state of [undefined, { enabled: true }, { enabled: false, noticeAcked: true },
    { enabled: true, noticeAcked: true }, { enabled: true, noticeAcked: true, persistError: true }]) {
    const calls = [];
    let ok = null;
    const save = presenceUi.createPresenceSaver(async cmd => {
      calls.push(cmd);
      return state;
    }, { onSaved: () => { ok = true; }, onFailure: () => { ok = false; } });
    await save(true);
    assert.deepEqual(calls, ["set_presence_enabled"]);
    assert.equal(ok, presenceUi.isPresenceEnabled(state));
  }
});
