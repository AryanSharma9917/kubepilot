import { getIdToken, initializeOidc, signIn, signOut } from "./oidc.js";

const API_BASE = "";
const authButton = document.querySelector("#authButton");

const appShell = document.querySelector("#appShell");
const collapseButton = document.querySelector("#collapseButton");
const themeToggle = document.querySelector("#themeToggle");
const connectionStatus = document.querySelector("#connectionStatus");
const refreshButton = document.querySelector("#refreshButton");
const statusCards = document.querySelector("#statusCards");
const capabilityGrid = document.querySelector("#capabilityGrid");
const workloadList = document.querySelector("#workloadList");
const traceList = document.querySelector("#traceList");
const auditList = document.querySelector("#auditList");
const observabilitySummary = document.querySelector("#observabilitySummary");
const auditFilter = document.querySelector("#auditFilter");
const auditRouteGroups = document.querySelector("#auditRouteGroups");
const agentActivity = document.querySelector("#agentActivity");
const chatForm = document.querySelector("#chatForm");
const chatInput = document.querySelector("#chatInput");
const chatLog = document.querySelector("#chatLog");
const ragModeBadge = document.querySelector("#ragModeBadge");
const retrievedSources = document.querySelector("#retrievedSources");
const diagnosisForm = document.querySelector("#diagnosisForm");
const namespaceInput = document.querySelector("#namespaceInput");
const deploymentInput = document.querySelector("#deploymentInput");
const diagnosisOutput = document.querySelector("#diagnosisOutput");
const incidentTitle = document.querySelector("#incidentTitle");
const incidentSummary = document.querySelector("#incidentSummary");
const incidentSeverity = document.querySelector("#incidentSeverity");
const incidentArtifact = document.querySelector("#incidentArtifact");
const incidentCause = document.querySelector("#incidentCause");
const incidentImpact = document.querySelector("#incidentImpact");
const incidentResource = document.querySelector("#incidentResource");
const incidentStatusUpdate = document.querySelector("#incidentStatusUpdate");
const incidentTimeline = document.querySelector("#incidentTimeline");
const incidentActions = document.querySelector("#incidentActions");
const incidentMarkdown = document.querySelector("#incidentMarkdown");
const copyMarkdownButton = document.querySelector("#copyMarkdownButton");
const copyStatusButton = document.querySelector("#copyStatusButton");
const copyButtons = document.querySelectorAll("[data-copy]");
const heroTyped = document.querySelector("#heroTyped");
const copilotTyped = document.querySelector("#copilotTyped");

let selectedIncident = null;
let incidentSequence = 0;
let incidentListSequence = 0;
let incidentCreating = false;
let chatWorkload = null;
let investigationWorkload = null;
let chatBusy = false;
let investigationSequence = 0;
let knownWorkloads = [];
let latestSpans = [];
let latestAuditEvents = [];
const ICONS = {
  copy: '<svg><use href="#i-copy"></use></svg>',
  check: '<svg><use href="#i-check"></use></svg>',
  search: '<svg><use href="#i-search"></use></svg>',
};

function setIconButtonIcon(button, iconName, label) {
  const iconElement = button.querySelector(".icon");
  if (iconElement) {
    iconElement.innerHTML = ICONS[iconName] || iconName;
  } else {
    button.textContent = label;
  }
  button.setAttribute("aria-label", label);
  button.setAttribute("title", label);
}

function setConnectionStatus(message, state = "") {
  connectionStatus.textContent = message;
  connectionStatus.className = `connection-pill ${state}`.trim();
}

function openView(viewName) {
  const previous = document.querySelector("[data-view-panel].active")?.dataset.viewPanel;
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.viewPanel === viewName);
  });
  document.querySelectorAll("[data-view]").forEach((button) => {
    const active = button.dataset.view === viewName;
    button.classList.toggle("active", active);
    if (active) {
      button.setAttribute("aria-current", "page");
      const tools = button.closest("details");
      if (tools) tools.open = true;
    } else {
      button.removeAttribute("aria-current");
    }
  });
  if (previous !== viewName) {
    const panel = [...document.querySelectorAll("[data-view-panel]")].find(item => item.dataset.viewPanel === viewName);
    const heading = panel?.querySelector("h2, h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }
}

function getKnownView(viewName) {
  return [...document.querySelectorAll("[data-view-panel]")].some(panel => panel.dataset.viewPanel === viewName)
    ? viewName : "dashboard";
}

function openViewFromHash() {
  const viewName = getKnownView(window.location.hash.replace("#", ""));
  openView(viewName);
  document.body.dataset.activeView = viewName;
  if (viewName === "incident") loadIncidentReports();
  if (viewName === "copilot") {
    const hasMessages = chatLog.querySelectorAll(".user-message").length > 0;
    document.querySelector("#geminiGreeting").style.display = hasMessages ? "none" : "flex";
    document.querySelector("#geminiChatArea").style.display = hasMessages ? "flex" : "none";
  }
}

function setViewHash(viewName) {
  const nextHash = `#${getKnownView(viewName)}`;
  if (window.location.hash !== nextHash) {
    window.history.pushState(null, "", nextHash);
  }
  openViewFromHash();
}

function setTheme(theme) {
  document.body.dataset.theme = theme;
  localStorage.setItem("kubepilot-theme", theme);
  const nextTheme = theme === "dark" ? "light" : "dark";
  if (themeToggle) {
    themeToggle.setAttribute("aria-label", `Switch to ${nextTheme} mode`);
    themeToggle.setAttribute("title", `Switch to ${nextTheme} mode`);
  }
}

function bootTheme() {
  const savedTheme = localStorage.getItem("kubepilot-theme");
  const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
  setTheme(savedTheme || (prefersLight ? "light" : "dark"));
}

async function apiFetch(path, options = {}) {
  const token = getIdToken();
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  if (!response.ok) {
    const detail = await safeErrorDetail(response);
    throw new Error(detail || `${response.status} ${response.statusText}`);
  }
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return response.json();
  }
  return response.text();
}

async function safeErrorDetail(response) {
  try {
    const payload = await response.json();
    return payload.detail;
  } catch {
    return response.statusText;
  }
}

async function loadOverview() {
  setConnectionStatus("Refreshing", "");
  refreshButton.disabled = true;
  try {
    if (window.KUBEPILOT_OIDC) {
      try {
        const health = await apiFetch("/api/v1/cluster/health");
        renderWorkloads(health);
        setConnectionStatus("API connected", "ok");
      } catch (error) {
        knownWorkloads = [];
        workloadList.innerHTML = `<div class="empty-state" role="alert">Could not load workloads: ${escapeHtml(error.message)}.</div>`;
        setConnectionStatus("API unavailable", "error");
      }
      return;
    }
    const [status, health, capabilities, traces, audit] = await Promise.allSettled([
      apiFetch("/api/v1/status"), apiFetch("/api/v1/cluster/health"),
      apiFetch("/api/v1/capabilities"), apiFetch("/api/v1/traces?limit=6"),
      apiFetch("/api/v1/audit/events?limit=8"),
    ]);
    if (status.status === "fulfilled") renderStatus(status.value);
    else document.querySelector("#dataMode").textContent = "Data source unavailable. Check the API connection, then select Refresh.";
    if (health.status === "fulfilled") renderWorkloads(health.value);
    else {
      knownWorkloads = [];
      workloadList.innerHTML = `<div class="empty-state" role="alert">Could not load workloads: ${escapeHtml(health.reason.message)}. Check the connection, then select Refresh.</div>`;
      document.querySelector("#workloadSelect").innerHTML = '<option value="">Workload list unavailable — enter a deployment below</option>';
    }
    if (capabilities.status === "fulfilled") renderCapabilities(capabilities.value.capabilities || []);
    else capabilityGrid.innerHTML = '<p>Capabilities unavailable. Select Refresh to retry.</p>';
    latestSpans = traces.status === "fulfilled" ? traces.value.spans || [] : [];
    latestAuditEvents = audit.status === "fulfilled" ? audit.value.events || [] : [];
    renderObservability();
    if (traces.status === "rejected") traceList.textContent = "Trace activity unavailable. Select Refresh to retry.";
    if (audit.status === "rejected") auditList.textContent = "Audit activity unavailable. Select Refresh to retry.";
    const connected = status.status === "fulfilled" && health.status === "fulfilled";
    setConnectionStatus(connected ? "API connected" : "Some data unavailable", connected ? "ok" : "error");
  } finally {
    refreshButton.disabled = false;
  }
}

function renderCapabilities(capabilities) {
  if (!capabilities.length) {
    capabilityGrid.innerHTML = `<div class="empty-state">No platform capabilities returned.</div>`;
    return;
  }
  capabilityGrid.innerHTML = capabilities
    .map(
      (capability) => `
        <article class="capability-card">
          <div>
            <strong>${escapeHtml(capability.name)}</strong>
            <span>${escapeHtml(capability.status)}</span>
          </div>
          <p>${escapeHtml(capability.description)}</p>
        </article>
      `,
    )
    .join("");
}

function renderObservability() {
  renderObservabilitySummary(latestSpans, latestAuditEvents);
  renderTraces(latestSpans);
  renderRouteGroups(latestAuditEvents);
  renderAuditEvents(latestAuditEvents);
  renderAgentActivity(latestAuditEvents);
}

function renderObservabilitySummary(spans, events) {
  const averageDuration = spans.length
    ? spans.reduce((total, span) => total + span.duration_ms, 0) / spans.length
    : 0;
  const errorCount = events.filter((event) => event.status_code >= 400).length;
  const chatCount = events.filter((event) => event.path.includes("/chat")).length;
  const cards = [
    ["Trace spans", spans.length],
    ["Avg duration", `${averageDuration.toFixed(2)} ms`],
    ["Errors", errorCount],
    ["Chat calls", chatCount],
  ];
  observabilitySummary.innerHTML = cards
    .map(
      ([label, value]) => `
        <div class="obs-card">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(String(value))}</strong>
        </div>
      `,
    )
    .join("");
}

async function checkNamespaceConnection(namespace) {
  const button = document.querySelector("#connectionForm button");
  const output = document.querySelector("#connectionResult");
  if (button.disabled) return;
  button.disabled = true;
  output.textContent = `Checking deployment access in ${namespace}…`;
  try {
    const status = await apiFetch("/api/v1/status");
    const health = await apiFetch(`/api/v1/cluster/health?namespace=${encodeURIComponent(namespace)}`);
    const source = status.kubernetes_mode === "fixture"
      ? "Demo fixture data returned. No live cluster was checked."
      : status.kubernetes_mode === "service"
        ? "Inspection service returned deployment data. Its upstream cluster identity and fixture/live mode were not verified."
        : "The configured Kubernetes connection returned deployment data for this namespace.";
    output.textContent = `${source} Configured label: ${status.cluster_display_name || "Not labelled"} (not independently verified). Mode: ${status.kubernetes_mode}. Namespace: ${namespace}. Unhealthy deployments: ${health.unhealthy_count}. Checked: ${new Date().toLocaleString()}. This is a snapshot; pod, log, and event permissions remain unchecked.`;
  } catch (error) {
    output.textContent = `Namespace check failed: ${error.message}. Confirm the API connection, namespace policy, local credential configuration, and deployments get/list RBAC. Correct the configuration and retry. No successful check is recorded by this attempt.`;
  } finally {
    button.disabled = false;
  }
}

function renderStatus(status) {
  const mode = document.querySelector("#dataMode");
  if (status.kubernetes_mode === "fixture") {
    mode.textContent = "Demo mode · Sample workloads, not a connected cluster. No cluster credentials are needed.";
  } else if (status.kubernetes_mode === "service") {
    mode.textContent = "Inspection service · Workloads come from the configured Kubernetes service, which may use demo fixtures. Check its configuration before treating this as live cluster data.";
  } else {
    mode.textContent = "Cluster mode · Workloads come from the configured Kubernetes connection.";
  }
  ragModeBadge.textContent = `RAG: ${status.rag_mode}`;
  ragModeBadge.className = `rag-mode-badge ${status.rag_mode}`;
  const cards = [
    ["Environment", status.environment],
    ["Kubernetes", status.kubernetes_mode],
    ["RAG", status.rag_mode],
    ["Agent", status.agent_mode],
    ["Auth", status.auth_enabled ? "enabled" : "off"],
    ["Rate limit", status.rate_limit_per_minute ? `${status.rate_limit_per_minute}/min` : "off"],
  ];
  statusCards.innerHTML = cards
    .map(
      ([label, value]) => `
        <div class="stat-card">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(String(value))}</strong>
        </div>
      `,
    )
    .join("");
}

function renderWorkloads(health) {
  knownWorkloads = health.workloads || [];
  const select = document.querySelector("#workloadSelect");
  const selected = JSON.stringify([namespaceInput.value, deploymentInput.value]);
  select.innerHTML = '<option value="">Choose a workload or enter one below</option>' + knownWorkloads.map((workload, index) =>
    `<option value="${index}">${escapeHtml(workload.namespace)}/${escapeHtml(workload.name)} — ${escapeHtml(workload.reason)}</option>`
  ).join("");
  const index = knownWorkloads.findIndex(workload => JSON.stringify([workload.namespace, workload.name]) === selected);
  select.value = index < 0 ? "" : String(index);
  if (!health.workloads?.length) {
    workloadList.innerHTML = `<div class="empty-state">No unhealthy workloads found.</div>`;
    return;
  }
  workloadList.innerHTML = health.workloads
    .map(
      (workload) => `
        <div class="workload-card">
          <div>
            <strong>${escapeHtml(workload.namespace)}/${escapeHtml(workload.kind.toLowerCase())}/${escapeHtml(workload.name)}</strong>
            <span>${escapeHtml(workload.reason)}</span>
          </div>
          <button
            class="workload-action"
            aria-label="Investigate ${escapeHtml(workload.namespace)}/${escapeHtml(workload.name)}"
            type="button"
            data-namespace="${escapeHtml(workload.namespace)}"
            data-deployment="${escapeHtml(workload.name)}"
          >
            <span class="button-icon"><svg><use href="#i-search"></use></svg></span>
            <span>Investigate · ${workload.ready_replicas}/${workload.desired_replicas} ready</span>
          </button>
        </div>
      `,
    )
    .join("");
}

function renderTraces(spans) {
  if (!spans.length) {
    traceList.innerHTML = `<div class="empty-state">Trace spans will appear after API calls.</div>`;
    return;
  }
  traceList.innerHTML = spans
    .map(
      (span) => {
        const width = Math.min(100, Math.max(8, span.duration_ms * 18));
        return `
        <div class="trace-row">
          <div>
            <strong>${escapeHtml(span.name)}</strong>
            <div class="trace-meter"><span style="width: ${width}%"></span></div>
          </div>
          <span>${span.duration_ms.toFixed(2)} ms</span>
        </div>
      `;
      },
    )
    .join("");
}

function renderAuditEvents(events) {
  const query = auditFilter.value.trim().toLowerCase();
  const visibleEvents = query
    ? events.filter((event) => {
        const haystack = `${event.method} ${event.path} ${event.status_code}`.toLowerCase();
        return haystack.includes(query);
      })
    : events;
  if (!visibleEvents.length) {
    auditList.innerHTML = `<div class="empty-state">Audit events will appear after API calls.</div>`;
    return;
  }
  auditList.innerHTML = visibleEvents
    .map(
      (event) => `
        <div class="audit-row">
          <div>
            <strong>${escapeHtml(event.method)} ${escapeHtml(event.path)}</strong>
            <small>${formatTime(event.timestamp)} - ${escapeHtml(event.request_id.slice(0, 8))}</small>
          </div>
          <span class="${event.status_code >= 400 ? "status-error" : ""}">${event.status_code}</span>
        </div>
      `,
    )
    .join("");
}

function renderRouteGroups(events) {
  if (!events.length) {
    auditRouteGroups.innerHTML = `<div class="empty-state compact">Route groups will appear after API calls.</div>`;
    return;
  }
  const groups = events.reduce((accumulator, event) => {
    const key = `${event.method} ${event.path}`;
    const current = accumulator.get(key) || { count: 0, failures: 0 };
    current.count += 1;
    current.failures += event.status_code >= 400 ? 1 : 0;
    accumulator.set(key, current);
    return accumulator;
  }, new Map());
  auditRouteGroups.innerHTML = [...groups.entries()]
    .slice(0, 4)
    .map(
      ([route, summary]) => `
        <div class="route-pill">
          <strong>${escapeHtml(route)}</strong>
          <span>${summary.count} call${summary.count === 1 ? "" : "s"}${summary.failures ? ` / ${summary.failures} failing` : ""}</span>
        </div>
      `,
    )
    .join("");
}

function renderAgentActivity(events) {
  const interestingEvents = events.filter(
    (event) =>
      event.path.includes("/chat") ||
      event.path.includes("/diagnose") ||
      event.path.includes("/incident-report"),
  );
  if (!interestingEvents.length) {
    agentActivity.innerHTML = `<div class="empty-state compact">Ask KubePilot or run a diagnosis to see the API trail.</div>`;
    return;
  }
  agentActivity.innerHTML = interestingEvents
    .slice(0, 5)
    .map(
      (event, index) => `
        <div class="agent-step">
          <span>${index + 1}</span>
          <div>
            <strong>${escapeHtml(activityLabel(event.path))}</strong>
            <small>${escapeHtml(event.method)} ${escapeHtml(event.path)} - ${event.status_code} - ${formatTime(event.timestamp)}</small>
          </div>
        </div>
      `,
    )
    .join("");
}

function activityLabel(path) {
  if (path.includes("/chat")) {
    return "Agent answered the operator";
  }
  if (path.includes("/diagnose")) {
    return "Kubernetes diagnosis collected evidence";
  }
  if (path.includes("/incident-report")) {
    return "Incident report generated";
  }
  return "API activity recorded";
}

function formatTime(timestamp) {
  return new Date(timestamp * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function updateChatContext() {
  document.querySelector("#chatWorkloadContext").textContent = chatWorkload
    ? `Attached workload: ${chatWorkload.namespace}/${chatWorkload.deployment}. Clear context to ask about another workload.`
    : "General questions · no workload attached. Choose a workload to ask about its failure or status.";
  document.querySelector("#clearChatContext").hidden = !chatWorkload;
  document.querySelectorAll("[data-context-question]").forEach(button => {
    button.disabled = chatBusy || (!chatWorkload && button.dataset.contextQuestion.includes("this deployment"));
  });
}

async function sendChat(message) {
  if (chatBusy) return;
  chatBusy = true;
  const workload = chatWorkload ? {...chatWorkload} : null;
  setViewHash("copilot");
  chatInput.disabled = true;
  chatForm.querySelector("button[type='submit']").disabled = true;
  updateChatContext();
  appendChatMessage(workload ? `[${workload.namespace}/${workload.deployment}] ${message}` : message, "user");

  // Hide Gemini initial greeting and show chat screen
  const geminiGreeting = document.querySelector("#geminiGreeting");
  const geminiChatArea = document.querySelector("#geminiChatArea");
  if (geminiGreeting) geminiGreeting.style.display = "none";
  if (geminiChatArea) geminiChatArea.style.display = "flex";

  appendChatMessage("", "assistant", true);
  const startedAt = performance.now();
  try {
    const response = await apiFetch("/api/v1/chat", {
      method: "POST",
      body: JSON.stringify({ message, ...(workload ? {workload} : {}) }),
    });
    const remaining = Math.max(0, 450 - (performance.now() - startedAt));
    if (remaining) {
      await new Promise((resolve) => setTimeout(resolve, remaining));
    }
    replacePendingAssistant(renderChatAnswer(response));
    await loadOverview();
  } catch (error) {
    replacePendingAssistant(`<div class="error-text">${escapeHtml(error.message)}</div>`);
  } finally {
    chatBusy = false;
    chatInput.disabled = false;
    chatForm.querySelector("button[type='submit']").disabled = false;
    updateChatContext();
    chatInput.focus();
  }
}

function renderChatAnswer(response) {
  const answer = String(response.answer || "")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const section = line.match(/^(Summary|Evidence|Next actions):\s*(.*)$/);
      if (!section) return `<p>${escapeHtml(line)}</p>`;
      const label = {Summary: "Assessment", Evidence: "Observed evidence", "Next actions": "Suggested next checks"}[section[1]];
      return `<p><strong>${label}:</strong> ${escapeHtml(section[2])}</p>`;
    })
    .join("");
  const sources = response.sources?.length
    ? `
      <div class="source-list">
        ${response.sources
          .map(
            (source) => `
              <span>
                <svg><use href="#i-book"></use></svg>
                ${escapeHtml(source)}
              </span>
            `,
          )
          .join("")}
      </div>
    `
    : "";
  const citations = response.citations?.length
    ? `
      <div class="citation-list">
        ${response.citations
          .map(
            (citation) => `
              <details>
                <summary>${escapeHtml(citation.title)}</summary>
                <p>${escapeHtml(citation.snippet)}</p>
                <small>${escapeHtml(citation.source)}</small>
              </details>
            `,
          )
          .join("")}
      </div>
    `
    : "";
  const workflow = response.workflow_steps?.length
    ? `
      <details class="workflow-panel"><summary>How this answer was prepared</summary>
        <div class="workflow-title">
          <span class="button-icon"><svg><use href="#i-command"></use></svg></span>
          <strong>Agent Steps</strong>
        </div>
        <div class="workflow-steps">
          ${response.workflow_steps
            .map(
              (step, index) => `
                <div class="workflow-step-card">
                  <span>${index + 1}</span>
                  <div>
                    <strong>${escapeHtml(step.name.replaceAll("_", " "))}</strong>
                    <p>${escapeHtml(step.description)}</p>
                  </div>
                  <small>${escapeHtml(step.status)}</small>
                </div>
              `,
            )
            .join("")}
        </div>
      </details>
    `
    : "";
  const incidentMatch = String(response.answer || "").match(
    /Deployment incident:\s*([^/\s]+)\/deployment\/([^\s.]+)/i,
  );
  const incidentAction = incidentMatch
    ? `
      <button class="chat-action" type="button" data-diagnose-namespace="${escapeHtml(incidentMatch[1])}" data-diagnose-deployment="${escapeHtml(incidentMatch[2])}">
        <span class="button-icon"><svg><use href="#i-report"></use></svg></span>
        <span>Open structured incident report</span>
      </button>
    `
    : "";
  renderRetrievedSources(response.sources || [], response.citations || []);
  return `
    <div class="chat-answer">${answer}</div>
    ${incidentAction}
    <p class="answer-guidance">Suggested explanations and next checks need operator review. Runbooks provide guidance; they do not prove the cause of a cluster failure.</p>
    ${sources ? `<h4>Referenced sources</h4>${sources}` : ""}
    ${citations || '<p class="answer-guidance">No runbook excerpts were returned for this answer.</p>'}
    ${workflow}
  `;
}

function renderRetrievedSources(sources, citations) {
  if (!sources.length && !citations.length) {
    retrievedSources.innerHTML = `<span>No retrieved sources for this answer.</span>`;
    return;
  }
  const cards = citations.length
    ? citations.map((citation) => ({
        title: citation.title,
        source: citation.source,
        snippet: citation.snippet,
      }))
    : sources.map((source) => ({
        title: source,
        source,
        snippet: "Source title supplied by the answer. No supporting excerpt was returned.",
      }));
  retrievedSources.innerHTML = cards
    .slice(0, 4)
    .map(
      (card) => `
        <article class="retrieved-source-card">
          <strong>${escapeHtml(card.title)}</strong>
          <p>${escapeHtml(card.snippet)}</p>
          <small>${escapeHtml(card.source)}</small>
        </article>
      `,
    )
    .join("");
}

function appendChatMessage(content, role, pending = false) {
  const message = document.createElement("div");
  message.className = role === "user" ? "user-message" : "assistant-message";
  if (pending) {
    message.dataset.pending = "true";
  }
  message.innerHTML = pending
    ? '<span class="chat-loading" role="status" aria-label="Loading answer"><i></i><i></i><i></i></span>'
    : escapeHtml(content);
  chatLog.append(message);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function replacePendingAssistant(html) {
  const pending = chatLog.querySelector("[data-pending='true']");
  if (!pending) {
    return;
  }
  delete pending.dataset.pending;
  pending.innerHTML = html;
  chatLog.scrollTop = chatLog.scrollHeight;
}

async function diagnoseDeployment(namespace, deployment) {
  const sequence = ++investigationSequence;
  namespaceInput.value = namespace;
  deploymentInput.value = deployment;
  investigationWorkload = {namespace, deployment};
  chatWorkload = {...investigationWorkload};
  updateChatContext();
  document.querySelector("#askAboutWorkload").disabled = false;
  document.querySelector("#selectedWorkload").textContent = `Investigating ${namespace}/${deployment}`;
  setViewHash("diagnosis");
  const submitButton = diagnosisForm.querySelector("button[type='submit']");
  submitButton.disabled = true;
  diagnosisOutput.innerHTML = `<div class="empty-state" role="status">Collecting pods, events, and logs…</div>`;

  try {
    const encodedNamespace = encodeURIComponent(namespace);
    const encodedDeployment = encodeURIComponent(deployment);
    const [diagnosis, remediation] = await Promise.all([
      apiFetch(
        `/api/v1/cluster/namespaces/${encodedNamespace}/deployments/${encodedDeployment}/diagnose`,
      ),
      apiFetch(
        `/api/v1/cluster/namespaces/${encodedNamespace}/deployments/${encodedDeployment}/remediation-plan`,
      ),
    ]);
    if (sequence !== investigationSequence) return;
    renderDiagnosis(diagnosis, remediation);
    await loadOverview();
  } catch (error) {
    if (sequence !== investigationSequence) return;
    diagnosisOutput.innerHTML = `<div class="empty-state" role="alert">Could not investigate ${escapeHtml(namespace)}/${escapeHtml(deployment)}: ${escapeHtml(error.message)}. Check the workload names and connection, then select Investigate workload to retry.</div>`;

  } finally {
    if (sequence === investigationSequence) submitButton.disabled = false;
  }
}

function setIncidentControls(markdownReady = false) {
  copyStatusButton.disabled = !selectedIncident;
  copyMarkdownButton.disabled = !markdownReady;
  document.querySelector("#downloadIncident").disabled = !markdownReady;
}

function beginIncidentLoad() {
  selectedIncident = null;
  setIncidentControls();
  document.querySelector("#incidentRoom").hidden = true;
  incidentMarkdown.textContent = "No Markdown loaded.";
  document.querySelector("#incidentFeedback").textContent = "Loading incident report…";
  return ++incidentSequence;
}

async function loadIncidentReports() {
  const sequence = ++incidentListSequence;
  const list = document.querySelector("#incidentList");
  list.innerHTML = '<p role="status">Loading saved reports…</p>';
  try {
    const response = await apiFetch("/api/v1/cluster/incident-reports?limit=100");
    if (sequence !== incidentListSequence) return;
    list.innerHTML = response.reports.length ? response.reports.map(report => `
      <button type="button" class="incident-list-item secondary-button" data-incident-id="${escapeHtml(report.report_id)}">
        <strong>${escapeHtml(report.title)}</strong>
        <span>${escapeHtml(report.severity)} · ${escapeHtml(new Date(report.generated_at).toLocaleString())}</span>
        <small>${escapeHtml(report.report_id)}</small>
      </button>`).join("") : '<p>No saved reports yet. Investigate a workload, then choose Create incident report.</p>';
  } catch (error) {
    if (sequence !== incidentListSequence) return;
    list.innerHTML = `<p role="alert">Could not load reports: ${escapeHtml(error.message)}. Select Refresh reports to retry.</p>`;
  }
}

async function showIncidentArtifact(report, sequence) {
  if (sequence !== incidentSequence) return;
  selectedIncident = report;
  if (window.KUBEPILOT_OIDC) {
    const url = new URL(location.href);
    url.searchParams.set("report", report.report_id);
    history.replaceState(null, "", url);
  }
  renderIncidentReport(report);
  document.querySelector("#incidentRoom").hidden = false;
  setIncidentControls();
  try {
    const markdown = await apiFetch(`/api/v1/cluster/incident-reports/${encodeURIComponent(report.report_id)}/markdown`);
    if (sequence !== incidentSequence) return;
    incidentMarkdown.textContent = markdown;
    setIncidentControls(true);
    document.querySelector("#incidentFeedback").textContent = `Report ${report.report_id} loaded. Ready to copy or download.`;
  } catch (error) {
    if (sequence !== incidentSequence) return;
    document.querySelector("#incidentFeedback").textContent = `Report loaded, but Markdown is unavailable: ${error.message}. Select this report again to retry the export.`;
  }
}

async function openIncidentReport(reportId) {
  const sequence = beginIncidentLoad();
  try {
    const report = await apiFetch(`/api/v1/cluster/incident-reports/${encodeURIComponent(reportId)}`);
    await showIncidentArtifact(report, sequence);
  } catch (error) {
    if (sequence !== incidentSequence) return;
    document.querySelector("#incidentFeedback").textContent = `Could not load report: ${error.message}. Select a saved report to retry.`;
  }
}

async function createIncidentReport(namespace, deployment) {
  if (incidentCreating) return;
  incidentCreating = true;
  setViewHash("incident");
  const sequence = beginIncidentLoad();
  document.querySelector("#incidentFeedback").textContent = `Creating a report for ${namespace}/${deployment}…`;
  try {
    const report = await apiFetch(`/api/v1/cluster/namespaces/${encodeURIComponent(namespace)}/deployments/${encodeURIComponent(deployment)}/incident-report`);
    await showIncidentArtifact(report, sequence);
    await loadIncidentReports();
  } catch (error) {
    if (sequence !== incidentSequence) return;
    document.querySelector("#incidentFeedback").textContent = `Could not create report: ${error.message}. Return to the investigation and select Create incident report to retry.`;
  } finally {
    incidentCreating = false;
  }
}

function downloadIncidentReport() {
  if (!selectedIncident || document.querySelector("#downloadIncident").disabled) return;
  const url = URL.createObjectURL(new Blob([incidentMarkdown.textContent], {type: "text/markdown;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = `kubepilot-incident-${selectedIncident.report_id.replace(/[^a-zA-Z0-9-]/g, "_")}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  document.querySelector("#incidentFeedback").textContent = "Markdown download requested.";
}

function renderIncidentReport(report) {
  incidentTitle.textContent = report.title;
  incidentSummary.textContent = report.summary;
  incidentSeverity.textContent = report.severity;
  incidentSeverity.className = `severity-badge ${report.severity}`;
  if (incidentArtifact) {
    const generatedAt = report.generated_at
      ? new Date(report.generated_at).toLocaleString()
      : "unknown time";
    incidentArtifact.textContent = `Artifact ${report.report_id || "untracked"} / generated ${generatedAt} / evidence ${report.evidence_status || "unknown"}: ${report.evidence_note || "Status unavailable"}`;
  }
  incidentCause.textContent = report.probable_cause;
  incidentImpact.textContent = report.operator_impact;
  incidentResource.textContent = report.impacted_resource;
  incidentStatusUpdate.textContent = report.status_update;
  incidentTimeline.innerHTML = report.timeline?.length
    ? report.timeline
        .map(
          (item) => `
            <div class="timeline-item">
              <span>${escapeHtml(item.source)} · ${escapeHtml(item.reference || "legacy reference unavailable")}</span>
              <p>${escapeHtml(item.message)}</p>
              <small>Source time: ${escapeHtml(item.source_timestamp || "unknown")} · Collected: ${escapeHtml(item.collected_at || "unknown")}</small>
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state compact">No timeline evidence returned.</div>`;
  incidentActions.innerHTML = report.next_actions?.length
    ? report.next_actions
        .map(
          (action) => `
            <label class="action-item">
              <span class="check-dot"><svg><use href="#i-check"></use></svg></span>
              <span>${escapeHtml(action)}</span>
            </label>
          `,
        )
        .join("")
    : `<div class="empty-state compact">No next actions returned.</div>`;
}

function renderIncidentError(message) {
  incidentTitle.textContent = "Incident report unavailable";
  incidentSummary.textContent = message;
  incidentSeverity.textContent = "Error";
  incidentSeverity.className = "severity-badge critical";
  if (incidentArtifact) {
    incidentArtifact.textContent = "No backend artifact generated.";
  }
  incidentCause.textContent = "KubePilot could not generate the structured incident report.";
  incidentImpact.textContent = "The diagnosis view may still contain partial evidence.";
  incidentResource.textContent = "Unavailable";
  incidentStatusUpdate.textContent = "Incident status update unavailable.";
  incidentTimeline.innerHTML = `<div class="empty-state compact">No timeline available.</div>`;
  incidentActions.innerHTML = `<div class="empty-state compact">Retry the diagnosis after the API recovers.</div>`;
}

function renderDiagnosis(diagnosis, remediation) {
  const commands = buildDiagnosisCommands(diagnosis);
  const podRows = diagnosis.pods
    .map(
      (pod) => `
        <tr>
          <td>${escapeHtml(pod.name)}</td>
          <td>${escapeHtml(pod.phase)}</td>
          <td>${pod.ready ? "Ready" : "Not ready"}</td>
          <td>${pod.restart_count}</td>
          <td>${escapeHtml(pod.reason || "-")}</td>
        </tr>
      `,
    )
    .join("");
  const eventItems = diagnosis.events
    .map((event) => `<li><strong>${escapeHtml(event.reason)}:</strong> ${escapeHtml(event.message)} <small>Source time: ${escapeHtml(event.source_timestamp || "unknown")}</small></li>`)
    .join("");
  const logItems = diagnosis.logs
    .map(
      (log) => `
        <li>
          <strong>${escapeHtml(log.pod_name)} / ${escapeHtml(log.container_name)}</strong>
          <code>${escapeHtml(log.text)}</code>
        </li>
      `,
    )
    .join("");
  const recommendations = diagnosis.recommendations
    .map((recommendation) => `<li>${escapeHtml(recommendation)}</li>`)
    .join("");
  diagnosisOutput.innerHTML = `
    <h3>1. Observed problem</h3>
    <div class="diagnosis-summary">
      <strong>${escapeHtml(diagnosis.namespace)}/deployment/${escapeHtml(diagnosis.name)}</strong>
      <span>${escapeHtml(diagnosis.health.status)}: ${escapeHtml(diagnosis.health.reason)}</span>
    </div>
    <section class="investigation-cause">
      <h3>2. Likely cause</h3>
      <p>${escapeHtml(diagnosis.pods.map(pod => pod.reason).filter(Boolean).join(", ") || diagnosis.health.reason)}</p>
      <p class="muted">These are observed failure signals, not a confirmed root cause. Use the evidence and next checks below to investigate possible causes.</p>
    </section>
    <h3>3. Evidence</h3>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Pod</th>
            <th>Phase</th>
            <th>Ready</th>
            <th>Restarts</th>
            <th>Reason</th>
          </tr>
        </thead>
        <tbody>${podRows}</tbody>
      </table>
    </div>
    <div class="diagnosis-lists">
      <section>
        <h3>Events</h3>
        <ul>${eventItems || "<li>No events found.</li>"}</ul>
      </section>
      <section>
        <h3>Logs</h3>
        <ul>${logItems || "<li>No logs captured.</li>"}</ul>
      </section>
      <section>
        <h3>4. Next checks</h3>
        <ul>${recommendations || "<li>No recommendations.</li>"}</ul>
      </section>
    </div>
    <details class="runtime-details">
      <summary>Review the proposed remediation plan</summary>
      ${renderRemediationPlan(remediation)}
    </details>
    <section class="command-palette">
      <div class="card-title-row">
        <div>
          <p class="eyebrow">Operator Commands</p>
          <h3>Safe read-only checks</h3>
        </div>
      </div>
      <div class="command-grid">
        ${commands
          .map(
            (command) => `
              <article class="command-card">
                <div>
                  <strong>${escapeHtml(command.label)}</strong>
                  <button
                    class="secondary-button icon-button"
                    type="button"
                    data-copy-dynamic="${escapeHtml(command.value)}"
                    aria-label="Copy ${escapeHtml(command.label)}"
                    title="Copy ${escapeHtml(command.label)}"
                  >
                    <span class="icon"><svg><use href="#i-copy"></use></svg></span>
                  </button>
                </div>
                <p>${escapeHtml(command.description)}</p>
                <code>${escapeHtml(command.value)}</code>
              </article>
            `,
          )
          .join("")}
      </div>
    </section>
    <section class="verification-panel">
      <h3>5. Verify the outcome</h3>
      <p>After reviewing and applying an appropriate fix outside KubePilot, investigate
        this workload again. Check that desired replicas are ready, restarts have stopped
        increasing, and recent events and logs no longer show the failure.</p>
      <p>Demo fixtures stay unhealthy by design; investigating again will not repair them.</p>
      <button type="button" data-diagnose-namespace="${escapeHtml(diagnosis.namespace)}" data-diagnose-deployment="${escapeHtml(diagnosis.name)}">Refresh investigation</button>
      <button type="button" class="secondary-button" data-create-incident-namespace="${escapeHtml(diagnosis.namespace)}" data-create-incident-deployment="${escapeHtml(diagnosis.name)}">Create incident report</button>
    </section>
  `;
}

function renderRemediationPlan(plan) {
  if (!plan) {
    return "";
  }
  return `
    <section class="remediation-panel">
      <div class="card-title-row">
        <div>
          <p class="eyebrow">Remediation</p>
          <h3>Approval-gated action plan</h3>
        </div>
        <span class="approval-badge">${plan.approval_required ? "Approval required" : "Read only"}</span>
      </div>
      <p class="remediation-summary">${escapeHtml(plan.summary)}</p>
      <div class="remediation-grid">
        ${plan.actions
          .map(
            (action) => `
              <article class="remediation-card">
                <div class="remediation-card-head">
                  <strong>${escapeHtml(action.title)}</strong>
                  <span class="risk-badge ${escapeHtml(action.risk)}">${escapeHtml(action.risk)}</span>
                </div>
                <p>${escapeHtml(action.reason)}</p>
                <div class="command-line">
                  <code>${escapeHtml(action.command)}</code>
                  <button
                    class="secondary-button icon-button"
                    type="button"
                    data-copy-dynamic="${escapeHtml(action.command)}"
                    aria-label="Copy ${escapeHtml(action.title)}"
                    title="Copy ${escapeHtml(action.title)}"
                  >
                    <span class="icon"><svg><use href="#i-copy"></use></svg></span>
                  </button>
                </div>
              </article>
            `,
          )
          .join("")}
      </div>
      <div class="rollback-row">
        <strong>Rollback</strong>
        <code>${escapeHtml(plan.rollback)}</code>
        <button
          class="secondary-button icon-button"
          type="button"
          data-copy-dynamic="${escapeHtml(plan.rollback)}"
          aria-label="Copy rollback command"
          title="Copy rollback command"
        >
          <span class="icon"><svg><use href="#i-copy"></use></svg></span>
        </button>
      </div>
    </section>
  `;
}

function buildDiagnosisCommands(diagnosis) {
  const namespace = diagnosis.namespace;
  const deployment = diagnosis.name;
  const firstPod = diagnosis.pods[0]?.name || `<pod-name>`;
  return [
    {
      label: "Rollout status",
      description: "Watch whether the deployment rollout completes. This reads status and may wait; it does not restart pods.",
      value: `kubectl rollout status deployment/${deployment} -n ${namespace}`,
    },
    {
      label: "Describe deployment",
      description: "Inspect desired replicas, conditions, configuration, and deployment events.",
      value: `kubectl describe deployment/${deployment} -n ${namespace}`,
    },
    {
      label: "List pods",
      description: "List pods using the app label convention. If no pods appear, verify the deployment selector; labels may differ.",
      value: `kubectl get pods -n ${namespace} -l app=${deployment} -o wide`,
    },
    {
      label: "Recent events",
      description: "Read namespace events ordered by time; some events may concern other workloads.",
      value: `kubectl get events -n ${namespace} --sort-by=.lastTimestamp`,
    },
    {
      label: "Pod logs",
      description: "Read recent logs from the first observed pod. For crashes, also inspect previous container logs; review container selection for multi-container pods.",
      value: `kubectl logs ${firstPod} -n ${namespace} --tail=80`,
    },
  ];
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    };
    return entities[character];
  });
}

async function boot() {
  if (window.KUBEPILOT_OIDC && authButton) {
    authButton.hidden = false;
    try {
      await initializeOidc();
    } catch (error) {
      console.error(error.message);
    }
    authButton.textContent = getIdToken() ? "Sign out" : "Sign in";
    authButton.addEventListener("click", () => {
      if (getIdToken()) signOut();
      else signIn().catch((error) => console.error(error.message));
    });
  }
  updateChatContext();
  document.querySelector("#clearChatContext").addEventListener("click", () => {
    chatWorkload = null;
    updateChatContext();
  });
  document.querySelector("#askAboutWorkload").addEventListener("click", () => {
    if (!investigationWorkload) return;
    chatWorkload = {...investigationWorkload};
    updateChatContext();
    setViewHash("copilot");
    chatInput.focus();
  });
  document.querySelector("#geminiAttachBtn").addEventListener("click", () => setViewHash("diagnosis"));
  document.querySelectorAll("[data-context-question]").forEach(button => {
    button.addEventListener("click", () => sendChat(button.dataset.contextQuestion));
  });
  document.querySelector("#connectionForm").addEventListener("submit", event => {
    event.preventDefault();
    const namespace = document.querySelector("#connectionNamespace").value.trim();
    if (namespace) checkNamespaceConnection(namespace);
  });
  bootTheme();
  if (copilotTyped) copilotTyped.textContent = "Read-only guidance";
  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      setTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
    });
  }
  collapseButton.addEventListener("click", () => {
    appShell.classList.toggle("sidebar-collapsed");
    const collapsed = appShell.classList.contains("sidebar-collapsed");
    collapseButton.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    collapseButton.setAttribute("title", collapsed ? "Expand sidebar" : "Collapse sidebar");
  });
  refreshButton.addEventListener("click", () => {
    loadOverview();
  });
  document.querySelectorAll("[data-view]").forEach(button => {
    button.addEventListener("click", () => setViewHash(button.dataset.view));
  });
  document.querySelectorAll("[data-open-view]").forEach(button => {
    button.addEventListener("click", () => setViewHash(button.dataset.openView));
  });
  window.addEventListener("hashchange", openViewFromHash);
  openViewFromHash();
  document.querySelector("#workloadSelect").addEventListener("change", (event) => {
    if (event.target.value === "") return;
    const workload = knownWorkloads[Number(event.target.value)];
    if (workload) diagnoseDeployment(workload.namespace, workload.name);
  });
  workloadList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-namespace][data-deployment]");
    if (!button) {
      return;
    }
    namespaceInput.value = button.dataset.namespace;
    deploymentInput.value = button.dataset.deployment;
    diagnoseDeployment(button.dataset.namespace, button.dataset.deployment);
  });
  document.querySelectorAll("[data-prompt]").forEach((button) => {
    button.addEventListener("click", () => {
      chatInput.value = button.dataset.prompt;
      sendChat(button.dataset.prompt);
    });
  });
  document.querySelector("#refreshIncidents").addEventListener("click", loadIncidentReports);
  document.querySelector("#downloadIncident").addEventListener("click", downloadIncidentReport);
  copyMarkdownButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(incidentMarkdown.textContent);
      setIconButtonIcon(copyMarkdownButton, "check", "Copied markdown report");
      document.querySelector("#incidentFeedback").textContent = "Markdown report copied.";
      setTimeout(() => {
        setIconButtonIcon(copyMarkdownButton, "copy", "Copy markdown report");
      }, 1600);
    } catch {
      setIconButtonIcon(copyMarkdownButton, "!", "Copy failed");
      document.querySelector("#incidentFeedback").textContent = "Clipboard unavailable. Select and copy the Markdown preview, or use Download Markdown.";
    }
  });
  copyStatusButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(incidentStatusUpdate.textContent);
      setIconButtonIcon(copyStatusButton, "check", "Copied status update");
      document.querySelector("#incidentFeedback").textContent = "Status update copied.";
      setTimeout(() => {
        setIconButtonIcon(copyStatusButton, "copy", "Copy status update");
      }, 1600);
    } catch {
      setIconButtonIcon(copyStatusButton, "!", "Copy failed");
      document.querySelector("#incidentFeedback").textContent = "Clipboard unavailable. Select and copy the status update below.";
    }
  });
  copyButtons.forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        setIconButtonIcon(button, "check", "Copied");
        setTimeout(() => {
          setIconButtonIcon(button, "copy", "Copy");
        }, 1400);
      } catch {
        setIconButtonIcon(button, "!", "Copy failed");
    }
  });
  });
  document.addEventListener("click", async (event) => {
    const createIncident = event.target.closest("[data-create-incident-namespace]");
    if (createIncident) {
      createIncidentReport(createIncident.dataset.createIncidentNamespace, createIncident.dataset.createIncidentDeployment);
      return;
    }
    const savedIncident = event.target.closest("[data-incident-id]");
    if (savedIncident) {
      openIncidentReport(savedIncident.dataset.incidentId);
      return;
    }
    const diagnosisAction = event.target.closest("[data-diagnose-namespace][data-diagnose-deployment]");
    if (diagnosisAction) {
      namespaceInput.value = diagnosisAction.dataset.diagnoseNamespace;
      deploymentInput.value = diagnosisAction.dataset.diagnoseDeployment;
      diagnoseDeployment(diagnosisAction.dataset.diagnoseNamespace, diagnosisAction.dataset.diagnoseDeployment);
      return;
    }
    const button = event.target.closest("[data-copy-dynamic]");
    if (!button) {
      return;
    }
    try {
      await navigator.clipboard.writeText(button.dataset.copyDynamic);
      setIconButtonIcon(button, "check", "Copied");
      setTimeout(() => {
        setIconButtonIcon(button, "copy", "Copy");
      }, 1400);
    } catch {
      setIconButtonIcon(button, "!", "Copy failed");
    }
  });
  auditFilter.addEventListener("input", () => {
    renderAuditEvents(latestAuditEvents);
  });
  chatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message) {
      return;
    }
    chatInput.value = "";
    sendChat(message);
  });
  diagnosisForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const namespace = namespaceInput.value.trim();
    const deployment = deploymentInput.value.trim();
    if (!namespace || !deployment) {
      return;
    }
    diagnoseDeployment(namespace, deployment);
  });
  await loadOverview();
  const savedId = new URLSearchParams(location.search).get("report");
  if (savedId && getIdToken()) {
    setViewHash("incident");
    await openIncidentReport(savedId);
  }
}

boot();

