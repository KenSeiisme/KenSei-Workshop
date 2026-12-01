import { api } from "/tool-scripts/common.js";
import {
  uiConfirm,
  uiError,
  uiHtml,
  uiMsg,
  uiText,
  uiAttr,
  uiRender,
} from "../site/ui.js";
import { mountFriendInvites } from "../site/friend-invites.js";
import { ensureProfile } from "/tool-scripts/profile-service.js";
import { copyRoomInvite } from "./room-lobby.js";
import { patchMarkup } from "./dom.js";
import { requestedMatch, MATCH_ID } from "./match-link.js";
import { defaultKeys } from "./block-drop-settings.js";
import { apply, advanceDrop, INPUTS } from "./block-drop-v2.js";
import {
  createRound,
  releaseInputs,
  WINDOW,
  ROUND_TICKS,
} from "./block-versus-engine.js";

const ownerId = () => api.user?.id || null;
export function mountDropVersus(root, { getOptions, cover, paint, mini }) {
  const client = crypto.randomUUID();
  const link = new URL(location.href);
  const expected = requestedMatch();
  let owner = ownerId(),
    room = null,
    channel = null,
    subscribed = "",
    timer,
    frame,
    lastReadAt = 0,
    lastPaint = "",
    inputsForRound = defaultKeys;
  let busy = false,
    completion = Promise.resolve(),
    pending = null,
    queued = [],
    clockOffset = 0,
    held = new Map(),
    failed = false;
  const dialog = document.createElement("dialog");
  dialog.className = "drop-versus-dialog";
  dialog.setAttribute("aria-labelledby", "block-versus-title");
  patchMarkup(
    dialog,
    uiHtml`<header class="drop-versus-heading"><h2 id="block-versus-title">Block Drop · Friend match</h2><button id="drop-versus-close" class="button secondary" type="button">Close</button></header>
    <p id="drop-versus-status" role="status"></p><p id="drop-versus-score"></p>
    <div id="drop-versus-entry">
      <div class="action-row"><button id="block-drop-create" class="button primary">Create room</button><button id="drop-versus-sign-in" class="button secondary">Sign in with Google</button></div>
      <label for="drop-versus-code">Room code</label><input id="drop-versus-code" maxlength="8" autocomplete="off" spellcheck="false">
      <button id="drop-versus-join" class="button secondary">Join room</button>
    </div>
    <div id="drop-versus-room" hidden><p id="drop-versus-code-display"></p>
      <div class="action-row"><button id="drop-versus-copy" class="button secondary">Copy invitation link</button><button id="drop-versus-ready" class="button primary">Ready</button><button id="drop-versus-takeover" class="button secondary">Take over here</button><button id="drop-versus-retry" class="button secondary">Retry connection</button><button id="drop-versus-leave" class="button secondary">Leave room</button></div>
      <div id="block-drop-invite"></div>
    </div>
    <div class="drop-versus-stage" id="drop-versus-stage" tabindex="0" role="group" aria-label="Block Drop controls" hidden>
      <div><p id="drop-versus-you"></p><canvas width="240" height="480" data-drop-side="you" aria-label="Your board"></canvas></div>
      <div><p id="drop-versus-other"></p><canvas width="240" height="480" data-drop-side="other" aria-label="Opponent board"></canvas></div>
      <div class="drop-versus-pieces"><div><span>Hold</span><div id="versus-hold"></div></div><div><span>Next</span><div id="versus-next"></div></div><strong id="versus-time"></strong></div>
      <div class="drop-touch" id="drop-versus-touch">${[
        ["left", "←", "Move piece left"],
        ["down", "↓", "Soft drop"],
        ["right", "→", "Move piece right"],
        ["ccw", "↶", "Rotate counterclockwise"],
        ["cw", "↷", "Rotate clockwise"],
        ["flip", "↔", "Rotate 180°"],
        ["hold", "Hold", "Hold piece"],
        ["hard", "Drop ⤓", "Hard drop"],
      ]
        .map(
          ([action, label, name]) =>
            uiHtml`<button data-versus-input="${action}" type="button" aria-label="${uiMsg(name)}">${uiMsg(label)}</button>`,
        )
        .join("")}</div>
    </div>`,
  );
  root.append(dialog);
  const $ = (selector) => dialog.querySelector(selector);
  const status = $("#drop-versus-status");
  const codeInput = $("#drop-versus-code");
  codeInput.value = (
    link.searchParams.get("room") ||
    link.searchParams.get("code") ||
    ""
  ).slice(0, 8);
  const stage = $("#drop-versus-stage");
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "icon-button drop-versus-open";
  patchMarkup(
    trigger,
    '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="/assets/ui-icons.svg#friends"></use></svg>',
  );
  uiAttr(trigger, "aria-label", uiMsg("Play a friend online"));
  uiAttr(trigger, "title", uiMsg("Play a friend online"));
  (
    root.querySelector(".game-heading-tools") ||
    root.querySelector("#game-start")?.parentElement ||
    root
  ).append(trigger);
  const paintInvites = mountFriendInvites("block-drop", () => room);
  const keyMap = () => getOptions()?.keys || defaultKeys;

  function disconnect() {
    if (channel) api.client?.removeChannel(channel);
    channel = null;
    subscribed = "";
  }
  const isLive = () => room?.status === "playing" && room.controller;
  const tickAt = () =>
    Math.max(
      0,
      Math.floor(
        ((Date.now() + clockOffset - Date.parse(room.start_at)) * 60) / 1000,
      ),
    );
  let latestMessage;
  function message(value) {
    const rendered = uiRender(value);
    if (rendered === latestMessage) return;
    latestMessage = rendered;
    uiText(status, value);
  }
  const labels = () =>
    [0, 1].map(
      (side) =>
        room.members.find((member) => member.side === side)?.nickname ||
        uiMsg("Waiting for a player"),
    );
  function update() {
    $("#drop-versus-entry").hidden = !!room;
    $("#drop-versus-sign-in").hidden = !!owner;
    $("#block-drop-create").disabled = busy;
    $("#drop-versus-join").disabled = busy;
    $("#drop-versus-room").hidden = !room;
    stage.hidden =
      !room ||
      !["playing", "paused", "between", "finished"].includes(room.status);
    for (const b of stage.querySelectorAll("[data-versus-input]"))
      b.disabled = !isLive() || failed;
    if (!room) return;
    const names = labels();
    uiText(
      $("#drop-versus-code-display"),
      uiMsg("Room code · {0}", [room.code]),
    );
    uiText(
      $("#drop-versus-score"),
      uiMsg("{0} {1}–{2} {3}", [
        names[0],
        room.wins[0],
        room.wins[1],
        names[1],
      ]),
    );
    uiText(
      $("#drop-versus-you"),
      uiMsg("{0} · {1} incoming", [
        names[room.side],
        room.state?.incoming[room.side]?.length || 0,
      ]),
    );
    uiText(
      $("#drop-versus-other"),
      uiMsg("{0} · {1} incoming", [
        names[1 - room.side],
        room.state?.incoming[1 - room.side]?.length || 0,
      ]),
    );
    const canReady =
      ["waiting", "paused", "between", "finished"].includes(room.status) &&
      room.controller;
    const ready = $("#drop-versus-ready");
    ready.hidden = !canReady;
    ready.disabled =
      busy ||
      room.members.length !== 2 ||
      room.members.find((member) => member.side === room.side)?.ready;
    uiText(
      ready,
      room.status === "finished" ? uiMsg("Rematch") : uiMsg("Ready"),
    );
    $("#drop-versus-takeover").hidden =
      room.controller || ["closed", "interrupted"].includes(room.status);
    $("#drop-versus-retry").hidden = !failed;
    $("#drop-versus-copy").hidden = room.status !== "waiting";
    if (failed) message(uiMsg("Connection interrupted. Reconnecting…"));
    else if (!room.controller)
      message(uiMsg("This room is controlled from another tab."));
    else if (room.status === "paused") message(uiMsg("Waiting to resume"));
    else if (room.status === "between")
      message(
        room.state?.winner === "draw"
          ? uiMsg("Round drawn")
          : uiMsg("{0} won the round", [names[room.state?.winner]]),
      );
    else if (room.status === "finished")
      message(
        room.winner === null
          ? uiMsg("Match finished")
          : uiMsg("{0} won the match", [names[room.winner]]),
      );
    else if (room.status === "interrupted") message(uiMsg("Match interrupted"));
    else if (room.status === "closed") message(uiMsg("This room has closed."));
    else if (room.status === "waiting")
      message(
        uiMsg("{0} ready · {1} waiting", [
          room.members.filter((m) => m.ready).length,
          2 - room.members.filter((m) => m.ready).length,
        ]),
      );
    if (room.status === "playing" && tickAt() >= 1 && !failed)
      message(uiMsg("In play"));
    paintInvites.paint();
  }
  function accept(next) {
    if (!next?.id || (room?.id === next.id && next.revision < room.revision))
      return;
    if (
      room?.id !== next.id ||
      room.round !== next.round ||
      next.status !== "playing"
    ) {
      queued = [];
      held.clear();
      pending = null;
    }
    const enteringRound =
      next.status === "playing" &&
      (room?.status !== "playing" || room.round !== next.round);
    if (enteringRound && (room?.round !== next.round || !next.released))
      inputsForRound = keyMap();
    if (next.sequence >= pending?.sequence) pending = null;
    queued = queued.filter((event) => event[0] > (next.state?.tick || 0));
    room = next;
    if (next.server_now) clockOffset = Date.parse(next.server_now) - Date.now();
    update();
    if (enteringRound && next.controller) stage.focus({ preventScroll: true });
    const topic = "block-versus:" + next.id + ":" + next.channel_key;
    if (subscribed !== topic && api.client) {
      disconnect();
      subscribed = topic;
      channel = api.client
        .channel(topic, { config: { private: true } })
        .on("broadcast", { event: "version" }, ({ payload }) => {
          if (
            room &&
            payload.revision > room.revision &&
            dialog.open &&
            !busy &&
            (!isLive() || room.queued || failed)
          )
            read();
        })
        .subscribe();
    }
  }
  async function operation(action, args) {
    if (!ownerId() || !api.client) return;
    const who = ownerId();
    if (busy) {
      if (action === "read" || action === "batch") return;
      const expectedRoom = room?.id;
      await completion;
      if (who !== ownerId() || expectedRoom !== room?.id) return;
      return operation(action, args);
    }
    let failure, complete;
    completion = new Promise((resolve) => {
      complete = resolve;
    });
    busy = true;
    update();
    if (action === "ready" || action === "rematch")
      message(uiMsg("Confirming…"));
    try {
      if (action === "create" || action === "join") await ensureProfile();
      const request = api.client.functions.invoke("block-versus", {
        body: { action, client, id: room?.id, round: room?.round, ...args },
        signal: AbortSignal.timeout(6500),
      });
      const { data, error } = await request;
      if (who !== ownerId() || !dialog.open) return;
      if (error) {
        const reason = error.context
          ? await error.context.json().catch(() => null)
          : null;
        if (who !== ownerId() || !dialog.open) return;
        if (reason?.id) accept(reason);
        throw Error(reason?.error || error.message);
      }
      if (data?.error) throw Error(data.error);
      failed = false;
      accept(data);
      if (
        action === "leave" &&
        ["closed", "interrupted"].includes(room?.status)
      )
        reset();
      if (action === "create" && room) paintInvites.created();
      if (action === "ready" && room?.status === "playing") stage.focus();
      return data;
    } catch (error) {
      if (who !== ownerId() || !dialog.open) return;
      failed = Boolean(room) && ["read", "batch"].includes(action);
      failure = uiError(error);
    } finally {
      busy = false;
      complete();
      if (who === ownerId() && dialog.open) update();
      if (failure && !failed) message(failure);
    }
  }
  function read() {
    if (busy) return;
    lastReadAt = Date.now();
    return operation("read", {
      id: room?.id || (MATCH_ID.test(expected || "") ? expected : undefined),
    });
  }
  function reset() {
    room = null;
    lastPaint = "";
    disconnect();
    queued = [];
    pending = null;
    held.clear();
    update();
  }
  function redraw() {
    if (!dialog.open) return;
    if (room && !stage.hidden) {
      const signature = [
        room.id,
        room.revision,
        isLive() && !failed ? tickAt() : 0,
        queued.length,
        failed,
      ].join(":");
      if (signature === lastPaint) {
        frame = requestAnimationFrame(redraw);
        return;
      }
      lastPaint = signature;
      const confirmed = room.state ?? createRound(room.seed, room.handling);
      const local = structuredClone(confirmed);
      if (room.released) releaseInputs(local);
      const board = local.boards[room.side],
        rival = local.boards[1 - room.side];
      if (isLive() && !failed) {
        const through = Math.min(tickAt(), confirmed.tick + WINDOW * 2);
        for (const [tick, index] of queued) {
          if (tick > through) break;
          apply(board, { type: "drop-input", tick, input: INPUTS[index] });
        }
        if (through > board.ticks) advanceDrop(board, through);
        if (through > rival.ticks) advanceDrop(rival, through);
      }
      paint($('[data-drop-side="you"]'), board);
      paint($('[data-drop-side="other"]'), rival);
      const preview = (selector, ids) => {
        const node = $(selector);
        const signature = JSON.stringify(ids);
        if (node.dataset.signature !== signature) {
          node.dataset.signature = signature;
          node.innerHTML = ids.map(mini).join("");
        }
      };
      preview("#versus-hold", [board.hold]);
      preview("#versus-next", board.queue.slice(0, 5));
      const seconds = Math.ceil((ROUND_TICKS - local.tick) / 60);
      const time = $("#versus-time");
      const formatted =
        String(Math.floor(seconds / 60)).padStart(2, "0") +
        ":" +
        String(seconds % 60).padStart(2, "0");
      if (time.textContent !== formatted) time.textContent = formatted;
      const left =
        Date.parse(room.start_at || "") +
        (confirmed.tick * 1000) / 60 -
        (Date.now() + clockOffset);
      if (isLive() && !failed)
        message(
          left > 100
            ? uiMsg("Starting in {0}…", [Math.ceil(left / 1000)])
            : uiMsg("In play"),
        );
    }
    frame = requestAnimationFrame(redraw);
  }
  function pulse() {
    if (!room || !dialog.open || document.hidden || busy) return;
    if (!isLive() || failed || room.queued) {
      if (Date.now() - lastReadAt > (room.queued ? 250 : 1000)) read();
      return;
    }
    const confirmed = room.state?.tick || 0;
    const through = Math.min(ROUND_TICKS, confirmed + WINDOW);
    if (tickAt() < through) {
      if (Date.now() - lastReadAt > 1500) read();
      return;
    }
    pending ||= {
      through,
      sequence: room.sequence + 1,
      events: queued.filter((e) => e[0] > confirmed && e[0] <= through),
    };
    operation("batch", pending);
  }
  function press(input, source) {
    if (!isLive() || failed || tickAt() < 1) return;
    if (!["left", "right", "down"].includes(input)) {
      enqueue(input);
      return;
    }
    const sources = held.get(input);
    if (sources) {
      sources.add(source);
      return;
    }
    held.set(input, new Set([source]));
    enqueue(input + "-down");
  }
  function enqueue(input) {
    const confirmed = room.state?.tick || 0;
    const sent =
      pending?.through || (room.queued ? confirmed + WINDOW : confirmed);
    const at = Math.min(
      confirmed + WINDOW * 2,
      Math.max(sent + 1, tickAt() + 1, queued.at(-1)?.[0] || 0),
    );
    if (
      at > ROUND_TICKS ||
      queued.length >= 90 ||
      queued.filter(([tick]) => tick === at).length >= 8
    )
      return;
    queued.push([at, INPUTS.indexOf(input)]);
  }
  function release(source) {
    for (const [input, sources] of held) {
      if (!sources.delete(source) || sources.size) continue;
      held.delete(input);
      if (isLive()) enqueue(input + "-up");
    }
  }

  stage.addEventListener("keydown", (event) => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey)
      return;
    const keys = inputsForRound;
    const input = Object.keys(keys).find((key) =>
      keys[key].includes(event.code),
    );
    if (
      !input ||
      !["left", "right", "down", "cw", "ccw", "flip", "hard", "hold"].includes(
        input,
      )
    )
      return;
    event.preventDefault();
    if (!event.repeat) press(input, event.code);
  });
  window.addEventListener("keyup", (event) => release(event.code));
  stage.addEventListener("pointerdown", (event) => {
    const b = event.target.closest("[data-versus-input]");
    if (!b || b.disabled) return;
    event.preventDefault();
    b.setPointerCapture(event.pointerId);
    stage.focus({ preventScroll: true });
    press(b.dataset.versusInput, event.pointerId);
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
    stage.addEventListener(event, (input) => release(input.pointerId));
  stage.addEventListener("click", (event) => {
    const b = event.target.closest("[data-versus-input]");
    if (b && event.detail === 0) {
      press(b.dataset.versusInput, "keyboard");
      release("keyboard");
    }
  });
  window.addEventListener("blur", () => {
    for (const source of [...held.values()].flatMap((set) => [...set]))
      release(source);
  });
  document.addEventListener("visibilitychange", () => {
    if (!dialog.open) return;
    if (document.hidden && isLive()) operation("pause");
    if (!document.hidden && room) read();
  });
  window.addEventListener("auth-identity-change", () => {
    if (owner !== ownerId()) {
      const firstSignIn = !owner && ownerId() && dialog.open && !room;
      owner = ownerId();
      if (firstSignIn) {
        update();
        read();
        return;
      }
      reset();
      dialog.close();
    }
  });
  const open = async () => {
    if (dialog.open || !cover()) return;
    owner = ownerId();
    update();
    dialog.showModal();
    drawTitle();
    if (owner) await read();
    if (!dialog.open) return;
    timer = setInterval(pulse, 120);
    frame = requestAnimationFrame(redraw);
  };
  const drawTitle = () =>
    message(
      room
        ? ""
        : uiMsg("Invite a friend to play a casual best-of-three match."),
    );
  window.addEventListener("pagehide", () => {
    if (dialog.open) {
      clearInterval(timer);
      cancelAnimationFrame(frame);
      disconnect();
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && dialog.open) {
      read();
      timer = setInterval(pulse, 120);
      frame = requestAnimationFrame(redraw);
    }
  });
  trigger.onclick = open;
  $("#drop-versus-close").onclick = () => {
    if (
      isLive() &&
      !uiConfirm(uiMsg("Pause the match and close the room panel?"))
    )
      return;
    if (isLive()) operation("pause");
    dialog.close();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    $("#drop-versus-close").click();
  });
  dialog.addEventListener("close", () => {
    clearInterval(timer);
    cancelAnimationFrame(frame);
    disconnect();
    trigger.focus();
  });
  $("#block-drop-create").onclick = () =>
    ownerId()
      ? operation("create")
      : api.openAuth(location.pathname + location.search);
  $("#drop-versus-join").onclick = () =>
    ownerId()
      ? operation("join", { code: codeInput.value.trim().toUpperCase() })
      : api.openAuth(
          location.pathname +
            "?room=" +
            encodeURIComponent(codeInput.value.trim()),
        );
  $("#drop-versus-sign-in").onclick = () =>
    api.openAuth(location.pathname + location.search);
  $("#drop-versus-ready").onclick = () =>
    operation(room.status === "finished" ? "rematch" : "ready", {
      handling: getOptions()?.handling,
    });
  $("#drop-versus-takeover").onclick = () => operation("takeover");
  $("#drop-versus-retry").onclick = read;
  $("#drop-versus-leave").onclick = () => {
    if (!isLive() || uiConfirm(uiMsg("Leave and concede this match?")))
      operation("leave");
  };
  $("#drop-versus-copy").onclick = (e) =>
    copyRoomInvite(e.currentTarget, "room", room.code, message);
  if (
    MATCH_ID.test(expected || "") ||
    codeInput.value ||
    link.searchParams.has("friend")
  )
    queueMicrotask(open);
}
