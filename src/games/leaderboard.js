import { api, esc } from "/tool-scripts/common.js";
import { paintAvatar } from "/tool-scripts/profile-service.js";
import {
  rules,
  isRanked,
  timeScored,
  gameVersion,
  retiredArcade,
} from "./engine.js";
import { gameIcon } from "./presentation.js";
import { patchMarkup } from "./dom.js";
import { paintPodium, podiumEntries } from "./rank-podium.js";
import { uiDate, uiMsg, uiFrom, uiText, uiHtml } from "../site/ui.js";

// 只读取已验证成绩；榜单控件不调用游戏的暂停、开局或保存逻辑。
export function mountLeaderboard(root, game, formatResult) {
  const panel = root?.querySelector("#game-rank-panel");
  if (!panel || !isRanked(game)) return { refresh: async () => {} };
  if (game === "block-drop") {
    for (const option of panel.querySelectorAll(
      '#game-board-version option:not([value="current"])',
    ))
      option.remove();
  }
  const $ = (selector) => panel.querySelector(selector),
    destination = $("#game-leaderboard"),
    podium = $("[data-rank-podium]"),
    remainder = $("[data-rank-remainder]"),
    note = $("#game-leaderboard-status"),
    more = $("#game-board-more"),
    refreshButton = $("#game-board-refresh"),
    signatures = new WeakMap();
  let requestId = 0,
    expanded = false,
    loadedKey = "",
    data = null,
    disposed = false;
  const selection = () => ({
    difficulty: root.querySelector("#game-difficulty").value,
    version: $("#game-board-version").value,
    owner: api.user?.id || "guest",
  });
  const keyOf = (value) => JSON.stringify(value);
  function showRows() {
    for (const [index, row] of [
      ...destination.querySelectorAll("tbody tr"),
    ].entries())
      row.hidden = !expanded && index >= 10 - podium.children.length;
    more.hidden = !data || data.top.length <= 10;
    uiText(more, expanded ? uiMsg("Show Top 10") : uiMsg("Show Top 50"));
    more.setAttribute("aria-expanded", String(expanded));
  }
  more.onclick = () => {
    expanded = !expanded;
    showRows();
  };
  $("#game-board-collapse").onclick = (event) => {
    const content = $("#game-leaderboard-content"),
      button = event.currentTarget;
    content.hidden = !content.hidden;
    uiText(button, content.hidden ? uiMsg("Show") : uiMsg("Hide"));
    button.setAttribute("aria-expanded", String(!content.hidden));
  };
  async function refresh() {
    const selected = selection();
    if (!selected.difficulty || disposed) return;
    if (
      game === "block-drop" &&
      (["practice", "custom"].includes(selected.difficulty) ||
        (selected.difficulty === "score" && selected.version === "1"))
    ) {
      ++requestId;
      loadedKey = "";
      data = null;
      paintPodium(podium, []);
      patchMarkup(remainder, "");
      uiText($("#game-my-rank"), "");
      uiText(
        note,
        uiMsg("No ranked leaderboard for this mode and rules version."),
      );
      uiText(
        $("#game-board-difficulty"),
        uiFrom(rules(game, selected.difficulty).label),
      );
      more.hidden = true;
      refreshButton.disabled = true;
      panel.dataset.rankState = "empty";
      return;
    }
    const id = ++requestId,
      key = keyOf(selected);
    if (key !== loadedKey) {
      data = null;
      expanded = false;
      patchMarkup(remainder, "");
      paintPodium(podium, []);
      uiText($("#game-my-rank"), "");
      more.hidden = true;
    }
    uiText(
      $("#game-board-difficulty"),
      uiFrom(rules(game, selected.difficulty).label),
    );
    uiText(
      $("#game-board-note"),
      game === "memory-match"
        ? uiMsg("Fewer attempts, then faster completion.")
        : timeScored(game) ||
            (game === "block-drop" && selected.difficulty === "sprint")
          ? uiMsg("Completed runs · fastest time first.")
          : game === "2048"
            ? uiMsg("Highest score, then largest tile.")
            : game === "block-drop"
              ? uiMsg("Highest score, then lines cleared.")
              : game === "brick-breaker"
                ? uiMsg("Most points, then faster completion.")
                : uiMsg("Highest score · one best per player."),
    );
    if (!data?.top.length) {
      if (data) patchMarkup(remainder, "");
      panel.dataset.rankState = "loading";
      destination.tabIndex = -1;
    }
    uiText(note, uiMsg("Loading leaderboard…"));
    refreshButton.disabled = true;
    const current = () =>
      !disposed && id === requestId && keyOf(selection()) === key;
    try {
      if (!api.client) throw Error("Leaderboard service unavailable.");
      const { data: result, error } = await api.client.rpc(
        selected.version === "current"
          ? "get_game_leaderboard"
          : "get_game_leaderboard_history",
        {
          game,
          difficulty: selected.difficulty,
          ...(selected.version === "current"
            ? {}
            : { rules_version: Number(selected.version) }),
        },
      );
      if (!current()) return;
      if (error) throw error;
      if (!Array.isArray(result?.top))
        throw Error("Invalid leaderboard response.");
      if (
        (retiredArcade(game) ||
          (game === "block-drop" && selected.version === "current")) &&
        result.version !== gameVersion(game)
      ) {
        if (!data?.top.length) panel.dataset.rankState = "pending";
        uiText(note, uiMsg("The new leaderboard is being prepared."));
        return;
      }
      data = result;
      loadedKey = key;
      panel.dataset.rankState = data.top.length ? "ready" : "empty";
      destination.tabIndex = data.top.length ? 0 : -1;
      const ranked = data.top.slice(0, 50);
      const winners = new Set(podiumEntries(ranked));
      const remaining = ranked.filter((row) => !winners.has(row));
      paintPodium(podium, ranked, {
        mine: data.me,
        result: (row) =>
          esc(formatResult({ ...row, difficulty: selected.difficulty }, game)),
        detail: (row) =>
          row.achieved_at
            ? uiDate(new Date(row.achieved_at), {
                year: "numeric",
                month: "short",
                day: "numeric",
              })
            : "",
      });
      patchMarkup(
        remainder,
        remaining.length
          ? uiHtml`<table><caption>${esc(rules(game, selected.difficulty).label)} · rules v${Number(data.version)}</caption><thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Result</th></tr></thead><tbody>${remaining.map((row, index) => uiHtml`<tr data-player-id="${esc(row.public_id)}" data-rank="${Number(row.rank)}" class="${data.me?.public_id === row.public_id ? "is-me" : ""}"${!expanded && index >= 10 - winners.size ? " hidden" : ""}><td>${Number(row.rank)}</td><td><a class="game-player" href="/profile/?id=${encodeURIComponent(row.public_id)}"><span class="avatar-badge" data-game-avatar="${esc(row.public_id)}" data-preserve aria-hidden="true"></span>${esc(row.nickname)}</a><small>${uiDate(new Date(row.achieved_at), { year: "numeric", month: "short", day: "numeric" })}</small></td><td>${esc(formatResult({ ...row, difficulty: selected.difficulty }, game))}</td></tr>`).join("")}</tbody></table>`
          : data.top.length
            ? uiHtml`<p class="rank-rules-note muted small">${esc(rules(game, selected.difficulty).label)} · rules v${Number(data.version)}</p>`
            : uiHtml`<div class="game-empty-state">${gameIcon(game)}<strong>Your next run could be the first.</strong><p>No verified results yet. Sign in and complete a new game.</p></div>`,
      );
      for (const row of data.top) {
        const avatar = destination.querySelector(
          `[data-game-avatar="${CSS.escape(row.public_id)}"]`,
        );
        const signature = JSON.stringify(row.profile);
        if (avatar && signatures.get(avatar) !== signature) {
          paintAvatar(avatar, row.profile);
          signatures.set(avatar, signature);
        }
      }
      $("#game-my-rank").innerHTML = data.me
        ? uiHtml`<p class="game-my-result">Your rank: <strong>#${Number(data.me.rank)}</strong><br>${esc(formatResult({ ...data.me, difficulty: selected.difficulty }, game))}</p>`
        : uiHtml`<p class="muted small">${api.user ? uiMsg("Your ranked best · No verified result yet.") : uiMsg("Sign in to record your ranked best.")}</p>`;
      uiText(
        note,
        uiMsg("{0} · {1} ranked players.", [
          selected.version === "current"
            ? uiMsg("Current rules")
            : uiMsg("Previous rules · archived"),
          Math.min(50, data.top.length),
        ]),
      );
      showRows();
    } catch {
      if (!current()) return;
      uiText(
        note,
        uiMsg("Leaderboard unavailable. Refresh to retry; you can still play."),
      );
      if (!data?.top.length) panel.dataset.rankState = "error";
      if (!data) uiText($("#game-my-rank"), uiMsg("Rank unavailable"));
    } finally {
      if (current()) refreshButton.disabled = false;
    }
  }
  refreshButton.onclick = refresh;
  $("#game-board-version").onchange = refresh;
  let lastOwner = api.user?.id || "guest";
  window.addEventListener("workspace-ready", () => {
    const nextOwner = api.user?.id || "guest";
    if (nextOwner !== lastOwner) {
      lastOwner = nextOwner;
      refresh();
    }
  });
  window.addEventListener("pagehide", () => {
    disposed = true;
    requestId++;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      disposed = false;
      refresh();
    }
  });
  return { refresh };
}
