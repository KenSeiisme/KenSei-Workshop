const root = document.querySelector("[data-studio-license]");
const {
  msg: uiMsg,
  from: uiFrom,
  text: uiText,
  confirm: uiConfirm,
} = window.KenseiI18n;
const uiRender = (value) =>
  window.KenseiI18n.render
    ? window.KenseiI18n.render(uiFrom(value))
    : String(uiFrom(value));
const panel = root.querySelector(".studio-license-content"),
  feedback = root.querySelector(".studio-license-feedback");
const statuses = {
  pending: uiMsg("Waiting for authorization"),
  active: uiMsg("Authorized"),
  suspended: uiMsg("Suspended"),
  revoked: uiMsg("Revoked"),
};
const requestStatuses = {
  pending: uiMsg("Pending review"),
  approved: uiMsg("Approved"),
  rejected: uiMsg("Rejected"),
  cancelled: uiMsg("Cancelled"),
};
const errors = {
  conflict: uiMsg(
    "This application changed in another window. Refresh before continuing.",
  ),
  already_authorized: uiMsg(
    "This account already has access. Refresh its status.",
  ),
  invalid_request: uiMsg("Check the form values and try again."),
  unauthorized: uiMsg("Sign in again to continue."),
  google_required: uiMsg("Use a Google account to continue."),
  forbidden: uiMsg("Only a Studio administrator can open this page."),
  not_found: uiMsg("This computer could not be found."),
  pair_expired: uiMsg("This sign-in request expired. Start again in the App."),
  pair_used: uiMsg("This sign-in request has already been used."),
  transfer_limit: uiMsg(
    "Two self-service transfers have already been used in the last 30 days. Contact the administrator.",
  ),
  unbind_first: uiMsg("Unbind computers before reducing this limit."),
  rate_limited: uiMsg("Too many requests. Please wait and try again."),
  service_unavailable: uiMsg(
    "Authorization service unavailable. Try again shortly.",
  ),
};
let busy = false,
  gen = 0,
  refreshQueued = false;
const txt = (el, msg) => {
  uiText(el, msg);
  return el;
};
const element = (tag, className = "") => {
  const e = document.createElement(tag);
  e.className = className;
  return e;
};
function button(msg, action, style = "secondary") {
  const b = txt(element("button", "button " + style), msg);
  b.type = "button";
  b.dataset.locked = "false";
  b.onclick = () => run(action);
  return b;
}
function note(msg, error = false) {
  feedback.replaceChildren(txt(element("span"), msg));
  feedback.dataset.error = String(error);
}
async function api(action, body = {}) {
  const expectedUser = window.KenseiWorkspace?.user?.id;
  const client = window.KenseiWorkspace?.client;
  if (!client) throw Error("unauthorized");
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) throw Error("unauthorized");
  let response;
  try {
    response = await fetch(
      window.KENSEI_CONFIG.supabaseUrl + "/functions/v1/studio-license",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + data.session.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action, ...body }),
        signal: AbortSignal.timeout(16000),
        cache: "no-store",
      },
    );
  } catch (e) {
    throw Object.assign(Error("service_unavailable"), {
      uncertain: true,
      cause: e,
    });
  }
  let value;
  try {
    value = await response.json();
  } catch {
    throw Object.assign(Error("service_unavailable"), { uncertain: true });
  }
  if (window.KenseiWorkspace?.user?.id !== expectedUser)
    throw Error("unauthorized");
  if (!response.ok || value.error)
    throw Object.assign(Error(value.error || "service_unavailable"), {
      requestId: value.requestId,
      retryAfterMs: value.retryAfterMs,
      fieldErrors: value.fieldErrors,
      uncertain: response.status >= 500,
    });
  return value;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  root.setAttribute("aria-busy", "true");
  for (const b of panel.querySelectorAll("button")) b.disabled = true;
  try {
    await fn();
  } catch (e) {
    note(errors[e.message] || errors.service_unavailable, true);
    if (e.requestId)
      feedback.append(document.createTextNode(" · " + e.requestId));
    if (e.fieldErrors)
      for (const key of Object.keys(e.fieldErrors))
        root
          .querySelector('[data-license-field="' + CSS.escape(key) + '"]')
          ?.setAttribute("aria-invalid", "true");
  } finally {
    busy = false;
    root.removeAttribute("aria-busy");
    for (const b of panel.querySelectorAll("button"))
      b.disabled = b.dataset.locked === "true";
    if (refreshQueued) {
      refreshQueued = false;
      void refresh();
    }
  }
}
function line(name, caption) {
  const row = element("article", "studio-license-row"),
    info = element("div");
  const title = element("strong");
  if (typeof name === "string") title.dataset.uiOpaque = "";
  uiText(title, name);
  info.append(title);
  if (caption) {
    const small = element("small");
    if (typeof caption === "string") small.dataset.uiOpaque = "";
    uiText(small, caption);
    info.append(small);
  }
  row.append(info);
  return row;
}
function time(value) {
  return value
    ? new Date(value).toLocaleString(document.documentElement.lang)
    : uiFrom(uiMsg("Not verified yet"));
}
function labelled(label, input) {
  const wrapper = txt(element("label"), label);
  wrapper.append(input);
  return wrapper;
}
function noteField(label, value = "") {
  const input = element("textarea");
  input.maxLength = 500;
  input.rows = 3;
  input.value = value;
  input.setAttribute("aria-label", uiRender(label));
  input.dataset.licenseField = "note";
  return input;
}
function quota(value) {
  const input = element("input");
  input.type = "number";
  input.min = "1";
  input.max = "10";
  input.value = String(value ?? 2);
  input.dataset.licenseField = "maxDevices";
  input.setAttribute("aria-label", uiRender(uiMsg("Computer limit")));
  return input;
}
function choice(label, values, current) {
  const input = element("select");
  input.setAttribute("aria-label", uiRender(label));
  for (const [key, name] of values) {
    const o = txt(element("option"), name);
    o.value = key;
    input.append(o);
  }
  input.value = current;
  return input;
}
function pageButtons(container, total, offset, load) {
  const row = element("div", "studio-license-actions studio-license-pages"),
    previous = button(uiMsg("Previous page"), () =>
      load(Math.max(0, offset - 25)),
    ),
    next = button(uiMsg("Next page"), () => load(offset + 25));
  previous.dataset.locked = String(offset === 0);
  next.dataset.locked = String(offset + 25 >= total);
  previous.disabled = offset === 0;
  next.disabled = offset + 25 >= total;
  row.append(
    previous,
    txt(
      element("span"),
      uiMsg("Showing {0}–{1} of {2}", [
        total ? offset + 1 : 0,
        Math.min(offset + 25, total),
        total,
      ]),
    ),
    next,
  );
  container.append(row);
}
function application(account) {
  const section = element("section", "studio-license-request");
  section.id = "access-request";
  section.append(
    txt(element("h2"), uiMsg("Access application")),
    txt(
      element("p"),
      uiMsg(
        "Google sign-in does not grant access. Submit an application for an administrator to review.",
      ),
    ),
  );
  const r = account.request;
  if (r) {
    section.append(
      txt(element("strong"), requestStatuses[r.status]),
      txt(element("small"), uiMsg("Updated: {0}", [time(r.updatedAt)])),
    );
    if (r.reply)
      section.append(line(uiFrom(uiMsg("Administrator reply")), r.reply));
  }
  if (account.account.status !== "active") {
    const label = uiMsg("Optional note (up to 500 characters)"),
      input = noteField(label, r?.status === "pending" ? r.note : ""),
      form = element("form", "studio-license-request-form"),
      actions = element("div", "studio-license-actions");
    const save = async () => {
      await api("request.save", {
        note: input.value,
        ...(r?.status === "pending" ? { id: r.id, version: r.version } : {}),
      });
      await showAccount();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      void run(save);
    };
    actions.append(
      button(
        r?.status === "pending"
          ? uiMsg("Update application")
          : uiMsg("Submit application"),
        save,
        "primary",
      ),
    );
    if (r?.status === "pending")
      actions.append(
        button(uiMsg("Cancel application"), async () => {
          if (!uiConfirm(uiMsg("Cancel this pending application?"))) return;
          await api("request.cancel", { id: r.id, version: r.version });
          await showAccount();
        }),
      );
    form.append(labelled(label, input), actions);
    section.append(form);
  }
  if (account.requests?.length) {
    const history = element("details");
    history.append(txt(element("summary"), uiMsg("Application history")));
    for (const entry of account.requests) {
      history.append(
        line(uiFrom(requestStatuses[entry.status]), time(entry.createdAt)),
      );
      if (entry.note)
        history.append(line(uiFrom(uiMsg("Application note")), entry.note));
      if (entry.reply)
        history.append(line(uiFrom(uiMsg("Administrator reply")), entry.reply));
    }
    section.append(history);
  }
  panel.append(section);
}
async function showAccount() {
  const ticket = ++gen,
    account = await api("account");
  if (ticket !== gen) return;
  panel.replaceChildren();
  const pair = new URL(location.href).searchParams.get("pair");
  if (pair) {
    const box = element("section", "studio-license-pair");
    panel.append(box);
    try {
      const request = await api("pair.inspect", { id: pair });
      if (ticket !== gen) return;
      box.append(txt(element("h2"), uiMsg("Confirm desktop sign-in")));
      const name = element("p");
      name.textContent = request.name;
      box.append(name);
      box.append(
        txt(
          element("p"),
          uiMsg("Make sure this code matches the one shown in KenSei Studio."),
        ),
      );
      const code = element("div", "studio-license-code");
      code.textContent = request.code;
      box.append(code);
      const identity = element("p");
      identity.textContent = account.account.email;
      box.append(identity);
      box.append(
        button(
          uiMsg("Authorize this computer"),
          async () => {
            await api("pair.approve", { id: pair, code: request.code });
            box.replaceChildren(
              txt(
                element("p"),
                uiMsg("Sign-in approved. Return to KenSei Studio to continue."),
              ),
            );
            const url = new URL(location.href);
            url.searchParams.delete("pair");
            history.replaceState(
              null,
              "",
              url.pathname + url.search + url.hash,
            );
          },
          "primary",
        ),
      );
    } catch (e) {
      if (ticket !== gen) return;
      box.append(
        txt(element("p"), errors[e.message] || errors.service_unavailable),
      );
    }
  }
  if (ticket !== gen) return;
  const heading = element("h2");
  heading.textContent = account.account.email;
  panel.append(heading);
  panel.append(
    txt(element("p"), statuses[account.account.status] || statuses.pending),
  );
  const summary = element("p");
  uiText(
    summary,
    uiMsg("Active computers: {0} / {1}", [
      account.devices.filter((d) => d.state === "active").length,
      account.account.max_devices,
    ]),
  );
  panel.append(summary);
  const transfers = element("p");
  uiText(
    transfers,
    uiMsg("Self-service transfers used in the last 30 days: {0} / 2", [
      account.transfersUsed,
    ]),
  );
  panel.append(transfers);
  const actions = element("div", "studio-license-actions");
  actions.append(button(uiMsg("Refresh authorization"), showAccount));
  if (account.admin) {
    const a = txt(
      element("a", "button secondary"),
      uiMsg("Manage Studio authorization"),
    );
    a.href = window.KenseiI18n.localePath("/projects/kensei-studio/admin/");
    actions.append(a);
  }
  panel.append(actions);
  application(account);
  panel.append(txt(element("h2"), uiMsg("Linked computers")));
  const list = element("div", "studio-license-list");
  panel.append(list);
  for (const device of account.devices) {
    const row = line(
        device.name,
        uiMsg("Last verified: {0}", [time(device.lastVerified)]),
      ),
      buttons = element("div", "studio-license-actions");
    row.firstElementChild.append(
      txt(
        element("small"),
        uiMsg("Installed: {0} · ID ending {1}", [
          time(device.createdAt),
          device.id.slice(-8),
        ]),
      ),
    );
    if (new URL(location.href).searchParams.get("current") === device.id)
      row.firstElementChild.append(
        txt(
          element("strong", "studio-license-current"),
          uiMsg("This computer"),
        ),
      );
    const rename = element("input");
    rename.type = "text";
    rename.value = device.name;
    rename.maxLength = 60;
    rename.setAttribute("aria-label", uiRender(uiMsg("Computer name")));
    buttons.append(
      rename,
      button(uiMsg("Rename computer"), async () => {
        await api("self.rename", {
          deviceId: device.id,
          name: rename.value.trim(),
        });
        await showAccount();
      }),
    );
    row.append(buttons);
    const state = element("small");
    uiText(state, statuses[device.state] || statuses.pending);
    buttons.append(state);
    if (device.state !== "revoked")
      buttons.append(
        button(uiMsg("Unbind computer"), async () => {
          if (
            !uiConfirm(
              uiMsg(
                "Release this computer slot? Its offline license may remain valid for up to 48 hours.",
              ),
            )
          )
            return;
          await api("self.unbind", { deviceId: device.id });
          await showAccount();
        }),
      );
    list.append(row);
  }
  if (!account.devices.length)
    list.append(
      txt(element("p"), uiMsg("No computers are linked to this account.")),
    );
  note(uiMsg("Authorization information loaded."));
  if (location.hash === "#access-request")
    document
      .getElementById("access-request")
      ?.scrollIntoView({ block: "start" });
}

const auditLabels = {
  "request.save": uiMsg("Application submitted or updated"),
  "request.cancel": uiMsg("Application cancelled"),
  "request.rejected": uiMsg("Application rejected"),
  "admin.approve": uiMsg("Application approved"),
  "admin.reject": uiMsg("Application rejected"),
  "admin.update": uiMsg("Authorization changed"),
  "self.rename": uiMsg("Computer renamed"),
  "self.unbind": uiMsg("Computer unbound by account owner"),
  "admin.unbind": uiMsg("Computer unbound by administrator"),
  "admin.reset": uiMsg("Transfer allowance reset"),
  "pair.approve": uiMsg("Computer sign-in confirmed"),
  "device.signout": uiMsg("Computer signed out"),
};
function auditValue(value) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  return ["status", "max_devices", "maxDevices", "name"]
    .filter((k) => value[k] !== undefined)
    .map((k) =>
      k === "status"
        ? uiFrom(statuses[value[k]] || statuses.revoked)
        : String(value[k]),
    )
    .join(" · ");
}
async function showAdmin() {
  const ticket = ++gen,
    account = await api("account");
  if (ticket !== gen) return;
  if (!account.admin) throw Error("forbidden");
  panel.replaceChildren();
  const reviewDrafts = new Map();
  let mode = "requests",
    offset = 0;
  const tabs = element("div", "studio-license-actions studio-license-tabs"),
    form = element("form", "studio-license-actions"),
    search = element("input"),
    results = element("div", "studio-license-list");
  search.type = "search";
  search.placeholder = uiRender(uiMsg("Search Google email"));
  search.setAttribute("aria-label", search.placeholder);
  const filter = choice(
      uiMsg("Filter status"),
      [["pending", requestStatuses.pending]],
      "pending",
    ),
    pending = txt(
      element("span", "studio-license-count"),
      uiMsg("Pending applications: {0}", [account.pendingRequestCount ?? 0]),
    );
  const requestsTab = button(uiMsg("Applications"), async () => {
      mode = "requests";
      configure();
      await load(0);
    }),
    accountsTab = button(uiMsg("Accounts"), async () => {
      mode = "accounts";
      configure();
      await load(0);
    });
  tabs.append(requestsTab, accountsTab, pending);
  form.append(
    search,
    filter,
    button(uiMsg("Search"), () => load(0)),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    void run(() => load(0));
  };
  filter.onchange = () => void run(() => load(0));
  panel.append(tabs, form, results);
  function configure() {
    requestsTab.setAttribute("aria-pressed", String(mode === "requests"));
    accountsTab.setAttribute("aria-pressed", String(mode === "accounts"));
    const next = choice(
      uiMsg("Filter status"),
      mode === "requests"
        ? [
            ["pending", requestStatuses.pending],
            ["approved", requestStatuses.approved],
            ["rejected", requestStatuses.rejected],
            ["cancelled", requestStatuses.cancelled],
            ["", uiMsg("All statuses")],
          ]
        : [
            ["", uiMsg("All statuses")],
            ["revoked", statuses.revoked],
            ["suspended", statuses.suspended],
            ["active", statuses.active],
          ],
      mode === "requests" ? "pending" : "",
    );
    filter.replaceChildren(...next.children);
    filter.value = mode === "requests" ? "pending" : "";
  }
  async function showDetail(user, detail) {
    const result = await api("admin.detail", { userId: user.id });
    if (ticket !== gen) return;
    detail.hidden = false;
    detail.replaceChildren(txt(element("h3"), uiMsg("Linked computers")));
    for (const d of result.devices) {
      const row = line(d.name, time(d.lastVerified));
      if (d.state !== "revoked")
        row.append(
          button(uiMsg("Unbind computer"), async () => {
            if (
              !uiConfirm(
                uiMsg(
                  "Release this computer slot? Its offline license may remain valid for up to 48 hours.",
                ),
              )
            )
              return;
            await api("admin.unbind", { userId: user.id, deviceId: d.id });
            await showDetail(user, detail);
          }),
        );
      detail.append(row);
    }
    detail.append(
      button(uiMsg("Reset transfer allowance"), async () => {
        if (
          !uiConfirm(
            uiMsg("Reset this account’s self-service transfer allowance?"),
          )
        )
          return;
        await api("admin.reset", { userId: user.id });
        await showDetail(user, detail);
      }),
      txt(element("h3"), uiMsg("Authorization history")),
    );
    for (const event of result.audit) {
      const row = line(
        uiFrom(auditLabels[event.action] || uiMsg("Account activity")),
        time(event.created_at),
      );
      const before = auditValue(event.detail?.before),
        after = auditValue(event.detail?.after);
      if (before || after)
        row.append(
          txt(
            element("small"),
            uiMsg("Before: {0} → After: {1}", [before || "—", after || "—"]),
          ),
        );
      detail.append(row);
    }
  }
  async function load(nextOffset = offset) {
    const data = await api(
      mode === "requests" ? "admin.requests" : "admin.list",
      {
        search: search.value,
        filter: filter.value,
        offset: nextOffset,
        ...(mode === "accounts" ? { paged: true } : {}),
      },
    );
    if (ticket !== gen) return;
    offset = nextOffset;
    results.replaceChildren();
    if (data.pendingCount !== undefined)
      uiText(pending, uiMsg("Pending applications: {0}", [data.pendingCount]));
    const rows =
      mode === "requests" ? (data.requests ?? []) : (data.users ?? []);
    for (const user of rows) {
      if (mode === "requests") {
        const row = line(
            user.email,
            uiFrom(requestStatuses[user.status] || requestStatuses.pending),
          ),
          info = row.firstElementChild;
        info.append(
          txt(
            element("small"),
            uiMsg("Submitted: {0}", [time(user.createdAt)]),
          ),
        );
        if (user.note)
          info.append(line(uiFrom(uiMsg("Application note")), user.note));
        if (user.status === "pending") {
          const actions = element("div", "studio-license-review"),
            count = quota(user.maxDevices),
            reply = noteField(uiMsg("Reply (up to 500 characters)"));
          reply.dataset.licenseField = "reply";
          const draft = reviewDrafts.get(user.id);
          if (draft) {
            count.value = draft.count;
            reply.value = draft.reply;
          }
          const remember = () =>
            reviewDrafts.set(user.id, {
              count: count.value,
              reply: reply.value,
            });
          count.addEventListener("input", remember);
          reply.addEventListener("input", remember);
          actions.append(
            labelled(uiMsg("Computer limit"), count),
            labelled(uiMsg("Reply (up to 500 characters)"), reply),
          );
          const buttons = element("div", "studio-license-actions");
          const review = async (decision) => {
            const maxDevices = Number(count.value),
              message = reply.value;
            if (
              !uiConfirm(
                decision === "approved"
                  ? uiMsg("Approve access for {0} with {1} computer slots?", [
                      user.email,
                      maxDevices,
                    ])
                  : uiMsg("Reject the application from {0}?", [user.email]),
              )
            )
              return;
            if (
              !Number.isInteger(maxDevices) ||
              maxDevices < 1 ||
              maxDevices > 10
            ) {
              count.setAttribute("aria-invalid", "true");
              throw Error("invalid_request");
            }
            remember();
            try {
              await api("admin.review", {
                id: user.id,
                version: user.version,
                decision,
                maxDevices,
                reply: message,
              });
              reviewDrafts.delete(user.id);
              await load(0);
            } catch (e) {
              if (
                e.message === "conflict" ||
                e.uncertain ||
                e.name === "TimeoutError" ||
                e.name === "TypeError"
              ) {
                for (const b of buttons.querySelectorAll("button")) {
                  b.dataset.locked = "true";
                  b.disabled = true;
                }
                const reason = txt(
                  element("p", "studio-license-review-warning"),
                  uiMsg(
                    "Your draft is kept. Reload the application to check the latest status before submitting again.",
                  ),
                );
                if (!actions.querySelector(".studio-license-review-warning"))
                  actions.append(
                    reason,
                    button(uiMsg("Reload application"), () => load(offset)),
                  );
              }
              throw e;
            }
          };
          buttons.append(
            button(
              uiMsg("Approve application"),
              () => review("approved"),
              "primary",
            ),
            button(uiMsg("Reject application"), () => review("rejected")),
          );
          actions.append(buttons);
          row.append(actions);
        } else if (user.reply)
          info.append(line(uiFrom(uiMsg("Administrator reply")), user.reply));
        results.append(row);
      } else {
        const row = line(
            user.email,
            uiFrom(statuses[user.status] || statuses.pending),
          ),
          actions = element("div", "studio-license-actions"),
          status = choice(
            uiMsg("Authorization status"),
            [
              ["revoked", statuses.revoked],
              ["suspended", statuses.suspended],
              ["active", statuses.active],
            ],
            ["active", "suspended", "revoked"].includes(user.status)
              ? user.status
              : "revoked",
          ),
          count = quota(user.max_devices),
          detail = element("div", "studio-license-detail");
        detail.hidden = true;
        actions.append(
          status,
          count,
          button(uiMsg("Save authorization"), async () => {
            const change = {
              userId: user.id,
              status: status.value,
              maxDevices: Number(count.value),
            };
            if (!uiConfirm(uiMsg("Apply this authorization change?"))) return;
            await api("admin.update", change);
            await load(0);
          }),
          button(uiMsg("Computers and history"), () =>
            showDetail(user, detail),
          ),
        );
        row.append(actions);
        results.append(row, detail);
      }
    }
    if (!rows.length)
      results.append(
        txt(
          element("p"),
          mode === "requests"
            ? uiMsg("No matching applications.")
            : uiMsg("No matching Google accounts."),
        ),
      );
    pageButtons(results, data.total ?? rows.length, offset, load);
    note(uiMsg("Authorization information loaded."));
  }
  configure();
  await load(0);
}
async function refresh() {
  const current = window.KenseiWorkspace?.user?.id;
  if (!current) {
    panel.replaceChildren(
      button(
        uiMsg("Sign in with Google"),
        async () =>
          window.KenseiWorkspace?.openAuth(
            location.pathname + location.search + location.hash,
          ),
        "primary",
      ),
    );
    note(uiMsg("Sign in to manage your KenSei Studio authorization."));
    return;
  }
  await run(root.dataset.studioLicense === "admin" ? showAdmin : showAccount);
}
let seen = "initial";
const timer = setInterval(() => {
  const id = window.KenseiWorkspace?.user?.id ?? "";
  if (id !== seen && window.KenseiWorkspace?.client) {
    seen = id;
    gen++;
    panel.replaceChildren();
    if (busy) refreshQueued = true;
    else void refresh();
  }
}, 500);
window.addEventListener("pagehide", () => clearInterval(timer), { once: true });
void refresh();
