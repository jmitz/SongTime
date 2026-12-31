// Wi-Fi section of the leader menu: the Pi's networks, joining a new one,
// switching, forgetting, and hotspot mode. The server answers
// { available: false } everywhere but the Pi, and the section stays hidden.
//
// The Pi has one Wi-Fi radio: when it changes network, this page loses it.
// Every change that does that says so first and tells the person where to
// find the Pi afterwards.
(() => {
  const section = document.getElementById("wifi-section");
  if (!section) return;
  const current = document.getElementById("wifi-current");
  const hotspotToggle = document.getElementById("wifi-hotspot-toggle");
  const message = document.getElementById("wifi-message");
  const scanButton = document.getElementById("wifi-scan-button");
  const list = document.getElementById("wifi-network-list");
  const joinForm = document.getElementById("wifi-join-form");
  const joinSsid = document.getElementById("wifi-join-ssid");
  const joinPassword = document.getElementById("wifi-join-password");
  const joinButton = document.getElementById("wifi-join-button");

  const HOTSPOT_PAGE = "http://10.42.0.1:3000/leader.html";
  const NAMED_PAGE = "http://songtime.local:3000/leader.html";

  let status = null;
  let busy = false;

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle("drawer-error", isError);
  }

  async function request(method, path, body) {
    const response = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "The Pi didn't answer. Try again.");
    return data;
  }

  function setBusy(next) {
    busy = next;
    for (const control of [hotspotToggle, scanButton, joinButton, joinSsid, joinPassword]) control.disabled = next;
    for (const button of list.querySelectorAll("button")) button.disabled = next;
  }

  function describeCurrent() {
    if (status.pending) return `Switching to ${status.pending}...`;
    if (status.onHotspot) {
      return `Running the ${status.hotspotSsid || "songtime"} hotspot${status.address ? ` (${status.address})` : ""}`;
    }
    if (status.connected && status.connection) {
      const network = status.saved.find((saved) => saved.active);
      return `On ${network?.ssid || status.connection}${status.address ? ` (${status.address})` : ""}`;
    }
    return "Not connected";
  }

  function button(label, onClick, className = "button button-secondary") {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    element.textContent = label;
    element.disabled = busy;
    element.addEventListener("click", onClick);
    return element;
  }

  function networkRow({ name, detail, badge, actions }) {
    const row = document.createElement("div");
    row.className = "wifi-network";
    const text = document.createElement("div");
    text.className = "wifi-network-text";
    const title = document.createElement("strong");
    title.textContent = name;
    if (badge) {
      const tag = document.createElement("span");
      tag.className = "wifi-badge";
      tag.textContent = badge;
      title.append(" ", tag);
    }
    const sub = document.createElement("span");
    sub.className = "wifi-network-detail";
    sub.textContent = detail;
    text.append(title, sub);
    const buttons = document.createElement("div");
    buttons.className = "wifi-network-actions";
    buttons.append(...actions);
    row.append(text, buttons);
    return row;
  }

  function render() {
    current.textContent = describeCurrent();
    hotspotToggle.checked = status.hotspotMode;
    const rows = [];
    const signalOf = (ssid) => status.visible.find((network) => network.ssid === ssid)?.signal;
    for (const saved of status.saved) {
      const signal = signalOf(saved.ssid);
      const actions = saved.active
        ? []
        : [button("Use", () => switchTo(saved)), button("Forget", () => forget(saved), "button button-ghost")];
      rows.push(networkRow({
        name: saved.ssid,
        badge: saved.active && !status.onHotspot ? "Connected" : "Saved",
        detail: signal !== undefined ? `In range · signal ${signal}%` : "Not in range",
        actions,
      }));
    }
    for (const network of status.visible.filter((visible) => !visible.saved)) {
      rows.push(networkRow({
        name: network.ssid,
        detail: `${network.secure ? "Password" : "Open"} · signal ${network.signal}%`,
        actions: [button("Join...", () => {
          joinSsid.value = network.ssid;
          joinPassword.value = "";
          (network.secure ? joinPassword : joinButton).focus();
        })],
      }));
    }
    if (rows.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No networks found. Tap Scan, or type a network's name below.";
      rows.push(empty);
    }
    list.replaceChildren(...rows);
    if (status.scanNote) showMessage(status.scanNote);
  }

  async function refresh({ rescan = false } = {}) {
    try {
      status = rescan ? await request("POST", "/api/wifi/scan") : await request("GET", "/api/wifi");
    } catch (error) {
      if (!status) return; // first load failed: keep the section hidden
      showMessage(error.message, true);
      return;
    }
    section.hidden = !status.available;
    if (status.available) render();
  }

  // Changes that move the Pi to another network: confirm, send, then explain
  // where to find the Pi.
  async function changeNetwork(confirmText, path, body, doneText) {
    if (!window.confirm(confirmText)) return false;
    setBusy(true);
    showMessage("");
    try {
      await request("POST", path, body);
      current.textContent = "Switching...";
      showMessage(doneText);
      return true;
    } catch (error) {
      showMessage(error.message, true);
      setBusy(false);
      return false;
    }
  }

  function switchTo(saved) {
    changeNetwork(
      `Switch the Pi to ${saved.ssid}?\n\nThis page will lose the Pi. Join ${saved.ssid} on this device, then open ${NAMED_PAGE}.\nIf the Pi can't join, it brings back the songtime hotspot.`,
      "/api/wifi/switch",
      { name: saved.name },
      `The Pi is switching to ${saved.ssid}. Join ${saved.ssid} on this device, then open ${NAMED_PAGE}. If it doesn't appear, look for the songtime hotspot instead.`,
    );
  }

  async function forget(saved) {
    if (!window.confirm(`Forget ${saved.ssid}? The Pi won't join it again until it is added back.`)) return;
    setBusy(true);
    try {
      await request("POST", "/api/wifi/forget", { name: saved.name });
      showMessage(`Forgot ${saved.ssid}.`);
    } catch (error) {
      showMessage(error.message, true);
    }
    setBusy(false);
    await refresh();
  }

  hotspotToggle.addEventListener("change", async () => {
    const on = hotspotToggle.checked;
    if (on === status.hotspotMode) return;
    const leaves = on ? !status.onHotspot : status.onHotspot;
    if (!leaves) {
      setBusy(true);
      try {
        await request("POST", "/api/wifi/hotspot-mode", { on });
        showMessage(on ? "Hotspot mode is on." : "Hotspot mode is off.");
      } catch (error) {
        showMessage(error.message, true);
      }
      setBusy(false);
      await refresh();
      return;
    }
    const ok = await changeNetwork(
      on
        ? `Turn on hotspot mode?\n\nThe Pi will start its songtime hotspot and keep it, also after a restart. This page will lose the Pi: join the songtime Wi-Fi, then open ${HOTSPOT_PAGE}.`
        : `Turn off hotspot mode?\n\nThe Pi will go back to a saved network in range (it keeps the hotspot if none is). This page will lose the Pi: join that network, then open ${NAMED_PAGE}.`,
      "/api/wifi/hotspot-mode",
      { on },
      on
        ? `The Pi is starting its hotspot. Join the songtime Wi-Fi, then open ${HOTSPOT_PAGE}.`
        : `The Pi is going back to a saved network. Join it on this device, then open ${NAMED_PAGE}. If none is in range the songtime hotspot stays on.`,
    );
    if (!ok) hotspotToggle.checked = status.hotspotMode;
  });

  scanButton.addEventListener("click", async () => {
    setBusy(true);
    showMessage("Looking for networks...");
    await refresh({ rescan: true });
    if (message.textContent === "Looking for networks...") showMessage("");
    setBusy(false);
  });

  joinForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const ssid = joinSsid.value.trim();
    if (!ssid) {
      showMessage("Enter the network's name.", true);
      joinSsid.focus();
      return;
    }
    const joined = await changeNetwork(
      `Join ${ssid}?\n\nThe Pi will save it and switch to it. This page will lose the Pi: join ${ssid} on this device, then open ${NAMED_PAGE}.\nIf the Pi can't join (a wrong password, for example), it brings back the songtime hotspot.`,
      "/api/wifi/join",
      { ssid, password: joinPassword.value },
      `The Pi is joining ${ssid}. Join ${ssid} on this device, then open ${NAMED_PAGE}. If it doesn't appear, look for the songtime hotspot: the Pi couldn't join.`,
    );
    if (joined) joinPassword.value = "";
  });

  section.addEventListener("toggle", () => {
    if (section.open && !busy) refresh();
  });

  refresh();
})();
