const root = document.querySelector("[data-studio-license]");
const {
  msg: uiMsg,
  from: uiFrom,
  text: uiText,
  confirm: uiConfirm,
} = window.KenseiI18n;
const panel = root.querySelector(".studio-license-content"),
  feedback = root.querySelector(".studio-license-feedback");
const statuses = {
  pending: uiMsg("Waiting for authorization"),
  active: uiMsg("Authorized"),
  suspended: uiMsg("Suspended"),
  revoked: uiMsg("Revoked"),
};
const errors = {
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
  b.onclick = () => run(action);
  return b;
}
function note(msg, error = false) {
  uiText(feedback, msg);
  feedback.dataset.error = String(error);
}
async function api(action, body = {}) {
  const expectedUser = window.KenseiWorkspace?.user?.id;
  const client = window.KenseiWorkspace?.client;
  if (!client) throw Error("unauthorized");
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) throw Error("unauthorized");
  const response = await fetch(
    window.KENSEI_CONFIG.supabaseUrl + "/functions/v1/studio-license",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + data.session.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action, ...body }),
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    },
  );
  const value = await response.json();
  if (window.KenseiWorkspace?.user?.id !== expectedUser)
    throw Error("unauthorized");
  if (!response.ok || value.error)
    throw Error(value.error || "service_unavailable");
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
  } finally {
    busy = false;
    root.removeAttribute("aria-busy");
    for (const b of panel.querySelectorAll("button")) b.disabled = false;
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
  title.textContent = name;
  info.append(title);
  if (caption) {
    const small = element("small");
    small.textContent = caption;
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
            history.replaceState(null, "", location.pathname);
          },
          "primary",
        ),
      );
    } catch (e) {
      box.append(
        txt(element("p"), errors[e.message] || errors.service_unavailable),
      );
    }
  }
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
  const list = element("div", "studio-license-list");
  panel.append(list);
  for (const device of account.devices) {
    const row = line(
        device.name,
        String(uiMsg("Last verified: {0}", [time(device.lastVerified)])),
      ),
      buttons = element("div", "studio-license-actions");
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
}
async function showAdmin() {
  const account = await api("account");
  if (!account.admin) throw Error("forbidden");
  panel.replaceChildren();
  const form = element("form", "studio-license-actions"),
    search = element("input");
  search.type = "search";
  search.placeholder = uiFrom(uiMsg("Search Google email"));
  search.setAttribute("aria-label", search.placeholder);
  const results = element("div", "studio-license-list");
  form.append(search, button(uiMsg("Search"), load));
  form.onsubmit = (e) => {
    e.preventDefault();
    run(load);
  };
  panel.append(form, results);
  async function load() {
    const data = await api("admin.list", { search: search.value });
    results.replaceChildren();
    for (const user of data.users) {
      const row = line(
          user.email,
          uiFrom(statuses[user.status] || statuses.pending),
        ),
        actions = element("div", "studio-license-actions");
      row.append(actions);
      const status = element("select");
      status.setAttribute("aria-label", uiFrom(uiMsg("Authorization status")));
      for (const key of ["revoked", "suspended", "active"]) {
        const o = element("option");
        o.value = key;
        uiText(o, statuses[key]);
        status.append(o);
      }
      // New, legacy pending and unknown accounts never preselect a grant.
      status.value = ["active", "suspended", "revoked"].includes(user.status)
        ? user.status
        : "revoked";
      const count = element("input");
      count.type = "number";
      count.min = "1";
      count.max = "10";
      count.value = String(user.max_devices);
      count.setAttribute("aria-label", uiFrom(uiMsg("Computer limit")));
      const detail = element("div", "studio-license-detail");
      detail.hidden = true;
      actions.append(
        status,
        count,
        button(uiMsg("Save authorization"), async () => {
          if (!uiConfirm(uiMsg("Apply this authorization change?"))) return;
          await api("admin.update", {
            userId: user.id,
            status: status.value,
            maxDevices: Number(count.value),
          });
          await load();
        }),
        button(uiMsg("Computers and history"), () => showDetail(user, detail)),
      );
      results.append(row, detail);
    }
    if (!data.users.length)
      results.append(txt(element("p"), uiMsg("No matching Google accounts.")));
    note(uiMsg("Authorization information loaded."));
  }
  async function showDetail(user, detail) {
    const result = await api("admin.detail", { userId: user.id });
    detail.hidden = false;
    detail.replaceChildren();
    const devices = txt(element("h3"), uiMsg("Linked computers"));
    detail.append(devices);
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
    );
    detail.append(txt(element("h3"), uiMsg("Authorization history")));
    for (const event of result.audit) {
      const row = line(event.action, time(event.created_at));
      detail.append(row);
    }
  }
  await load();
}
async function refresh() {
  const current = window.KenseiWorkspace?.user?.id;
  if (!current) {
    panel.replaceChildren(
      button(
        uiMsg("Sign in with Google"),
        async () =>
          window.KenseiWorkspace?.openAuth(location.pathname + location.search),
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
