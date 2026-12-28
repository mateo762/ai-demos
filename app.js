"use strict";
/* =====================================================================
   Mateo E. — Interactive AI Demos
   Three client-side demos. No server, no API keys, no data leaves the
   browser. The algorithms are real (chunking, TF-IDF retrieval, tool
   orchestration, field extraction) but deliberately small and honest:
   no live LLM is answering. See README.md for the production version.
   ===================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

$("#year").textContent = new Date().getFullYear();

/* ---------------- Tabs (with arrow-key navigation) ---------------- */
const tabs = $$(".tab");
function activateTab(tab, focus = false) {
  tabs.forEach((t) => {
    const active = t === tab;
    t.classList.toggle("is-active", active);
    t.setAttribute("aria-selected", String(active));
    t.tabIndex = active ? 0 : -1;
    const panel = $(`[data-panel="${t.dataset.tab}"]`);
    panel.hidden = !active;
    panel.classList.toggle("is-active", active);
  });
  if (focus) tab.focus();
}
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => {
    activateTab(tab);
    history.replaceState(null, "", `#${tab.dataset.tab}`);
  });
  tab.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const dir = e.key === "ArrowRight" ? 1 : -1;
    activateTab(tabs[(i + dir + tabs.length) % tabs.length], true);
  });
});
/* Deep links: /ai-demos/#rag, #agent and #doc open the matching demo. */
const initialTab = tabs.find((t) => `#${t.dataset.tab}` === location.hash);
if (initialTab) activateTab(initialTab);

/* =====================================================================
   DEMO 1 — RAG Document Q&A
   Pipeline: documents -> chunks (with overlap) -> TF-IDF index ->
   cosine retrieval -> extractive answer with citations.
   ===================================================================== */

/* Fictional sample corpus. Clearly sample data, written for this demo. */
const SAMPLE_DOCS = [
  {
    title: "Northwind Employee Handbook (sample)",
    text: `Annual leave. Full-time employees receive 25 days of paid annual leave per year, plus public holidays. Leave requests should be submitted at least two weeks in advance through the HR portal. Unused leave of up to five days may be carried into the next year if approved by a manager.

Remote work. Employees may work remotely up to three days per week. Core collaboration hours are 10:00 to 16:00 local time, and everyone is expected to be reachable on chat during those hours. A home-office stipend of 400 euros per year covers equipment and internet costs.

Expenses. Business expenses under 75 euros do not need prior approval. Larger expenses require manager approval before purchase. Receipts must be uploaded within 30 days, and approved expenses are reimbursed in the next payroll cycle.

Performance reviews. Formal reviews happen twice a year, in June and December. Each review covers goals, feedback from peers, and a development plan. Salary adjustments are decided after the December review.`,
  },
  {
    title: "Aurora Cloud Support Guide (sample)",
    text: `Getting started. Create a workspace, invite your team, and connect a data source. Most teams import their first documents within fifteen minutes. The free plan includes one workspace and up to 100 documents.

Billing and plans. The Starter plan costs 19 euros per user per month. The Growth plan costs 49 euros per user per month and adds single sign-on, audit logs and priority support. Annual billing saves 20 percent compared with monthly billing. You can cancel at any time and keep access until the end of the billing period.

Support hours. Standard support answers within one business day. Priority support on the Growth plan answers within four hours during business days. For critical outages, phone support is available 24 hours a day, 7 days a week.

Data export. Workspace admins can export all documents and chat history as a ZIP archive from Settings. Exports are generated within one hour and download links expire after 48 hours for security reasons.`,
  },
  {
    title: "Information Security Policy (sample)",
    text: `Passwords and access. All accounts must use multi-factor authentication. Passwords must be at least 14 characters and are rotated every 12 months. Access to production systems follows least privilege and is reviewed every quarter.

Data classification. Customer data is classified as confidential and must be encrypted in transit and at rest. Confidential data may never be copied to personal devices or personal cloud storage. Backups of production databases run daily and are retained for 35 days.

Incident response. Suspected security incidents must be reported to the security team within one hour of discovery. The security team acknowledges reports within 30 minutes and leads the investigation. A post-incident review is published internally within five business days.

Vendor requirements. Vendors that process customer data must sign a data processing agreement and provide evidence of annual penetration testing. New vendors are reviewed by the security team before contracts are signed.`,
  },
];

const STOPWORDS = new Set(
  ("a an the and or of to in for on with is are was were be been being do does did how what when where who whom which why can could should would may might must shall will i you he she it we they me him her us them my your his its our their this that these those am as at by from into about over under per via if then than so such no not only own same too very just").split(" ")
);

function tokenize(text) {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) || [])
    .map((t) => t.replace(/'s$/, ""))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function splitSentences(text) {
  /* Protect decimals (10,018.80) and abbreviations (S.L., e.g.) from
     being mistaken for sentence boundaries. */
  const protectedText = text
    .replace(/(\d)\.(\d)/g, "$1<dot>$2")
    .replace(/\b(?:[A-Za-z]\.){2,}/g, (m) => m.replace(/\./g, "<dot>"))
    .replace(/\s+/g, " ");
  return (protectedText.match(/[^.!?]+[.!?]+["')\]]*|\S[^.!?]*$/g) || [])
    .map((s) => s.replace(/<dot>/g, ".").trim())
    .filter(Boolean);
}

/* Chunking: group sentences into ~70-word chunks; the last sentence of a
   chunk is repeated at the start of the next (overlap), so an answer that
   straddles a boundary is still retrievable. */
function chunkDocument(doc) {
  const chunks = [];
  for (const paragraph of doc.text.split(/\n\s*\n/)) {
    const sentences = splitSentences(paragraph);
    let current = [];
    let words = 0;
    const flush = () => {
      if (!current.length) return;
      chunks.push({
        docId: doc.id,
        docTitle: doc.title,
        index: chunks.length + 1,
        text: current.join(" "),
      });
      const overlap = current[current.length - 1];
      current = overlap ? [overlap] : [];
      words = overlap ? overlap.split(/\s+/).length : 0;
    };
    for (const sentence of sentences) {
      const n = sentence.split(/\s+/).length;
      if (words + n > 70 && current.length > 1) flush();
      current.push(sentence);
      words += n;
    }
    if (current.length > 1 || (current.length === 1 && chunks.length === 0)) {
      chunks.push({ docId: doc.id, docTitle: doc.title, index: chunks.length + 1, text: current.join(" ") });
    }
  }
  return chunks;
}

/* TF-IDF index: each chunk becomes a sparse vector of term weights
   (term frequency x inverse document frequency), L2-normalized so that
   cosine similarity is a simple dot product. */
const rag = { docs: [], chunks: [], idf: new Map(), nextId: 1 };

function rebuildIndex() {
  rag.chunks = rag.docs.flatMap(chunkDocument);
  const df = new Map();
  for (const chunk of rag.chunks) {
    chunk.tokens = tokenize(chunk.text);
    for (const term of new Set(chunk.tokens)) df.set(term, (df.get(term) || 0) + 1);
  }
  const n = rag.chunks.length || 1;
  rag.idf = new Map([...df].map(([term, count]) => [term, Math.log(1 + n / count)]));
  for (const chunk of rag.chunks) chunk.vector = tfidfVector(chunk.tokens);
}

function tfidfVector(tokens) {
  const tf = new Map();
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
  const vec = new Map();
  let norm = 0;
  for (const [term, count] of tf) {
    const weight = (1 + Math.log(count)) * (rag.idf.get(term) || 0);
    if (weight > 0) { vec.set(term, weight); norm += weight * weight; }
  }
  norm = Math.sqrt(norm) || 1;
  for (const [term, weight] of vec) vec.set(term, weight / norm);
  return vec;
}

function retrieve(query, topK = 4) {
  const qVec = tfidfVector(tokenize(query));
  return rag.chunks
    .map((chunk) => {
      let score = 0;
      for (const [term, weight] of qVec) score += weight * (chunk.vector.get(term) || 0);
      return { chunk, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/* Extractive answering: score every sentence in the retrieved chunks
   against the question, keep the best few, and cite their sources.
   Below a similarity threshold we refuse rather than hallucinate. */
function answerQuestion(query) {
  const results = retrieve(query);
  const best = results[0];
  if (!best || best.score < 0.08) return { results, sentences: [] };

  const qTerms = new Set(tokenize(query));
  const wantsNumber = /how (much|many|long|quickly|often|far)|cost|price|when|within/.test(query.toLowerCase());
  const candidates = [];
  for (const { chunk, score } of results) {
    if (score < 0.05) continue;
    for (const sentence of splitSentences(chunk.text)) {
      if (sentence.split(/\s+/).length < 5) continue; // skip headings like "Annual leave."
      const sTerms = tokenize(sentence);
      /* IDF-weighted overlap: rare query terms count more than common ones. */
      const overlap = sTerms.filter((t) => qTerms.has(t))
        .reduce((s, t) => s + (rag.idf.get(t) || 1), 0);
      if (overlap === 0) continue;
      const numericBonus = wantsNumber && /\d/.test(sentence) ? 1.2 : 0;
      candidates.push({ sentence, chunk, score: overlap / Math.sqrt(sTerms.length || 1) + score + numericBonus });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  const seen = new Set();
  for (const c of candidates) {
    const key = c.sentence.toLowerCase().slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(c);
    if (picked.length === 3) break;
  }
  return { results, sentences: picked };
}

/* ---- RAG UI ---- */
const ragChat = $("#rag-chat");

function addMessage(log, role, html) {
  const div = document.createElement("div");
  div.className = `msg msg-${role}`;
  div.innerHTML = html;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

function renderRagDocs() {
  $("#rag-docs").innerHTML = rag.docs.map((doc) => {
    const count = rag.chunks.filter((c) => c.docId === doc.id).length;
    return `<li><span>${escapeHtml(doc.title)}</span>
      <span class="doc-meta">${count} chunks
      <button class="doc-remove" type="button" data-remove="${doc.id}" aria-label="Remove ${escapeHtml(doc.title)}" title="Remove document">✕</button></span></li>`;
  }).join("") || `<li class="hint">No documents yet — add one below.</li>`;
  $("#stat-docs").textContent = rag.docs.length;
  $("#stat-chunks").textContent = rag.chunks.length;
  $("#stat-vocab").textContent = rag.idf.size;
  $$("[data-remove]").forEach((btn) =>
    btn.addEventListener("click", () => {
      rag.docs = rag.docs.filter((d) => d.id !== Number(btn.dataset.remove));
      rebuildIndex();
      renderRagDocs();
    })
  );
}

function renderRetrieved(results) {
  $("#rag-chunks").innerHTML = results.length
    ? results.map(({ chunk, score }) => `
        <div class="chunk">
          <div class="chunk-head"><strong>${escapeHtml(chunk.docTitle)} · chunk ${chunk.index}</strong>
          <span class="chunk-score">cosine ${score.toFixed(3)}</span></div>
          <p>${escapeHtml(chunk.text)}</p>
        </div>`).join("")
    : `<p class="hint">No chunks retrieved.</p>`;
}

function askRag(question) {
  addMessage(ragChat, "user", `<p>${escapeHtml(question)}</p>`);
  const { results, sentences } = answerQuestion(question);
  renderRetrieved(results.filter((r) => r.score > 0));
  if (!sentences.length) {
    addMessage(ragChat, "bot",
      `<p>I could not find that in the documents. This demo only answers from its knowledge base — try rephrasing, or add a document that covers it.</p>`);
    return;
  }
  const citations = [...new Map(sentences.map((s) => [`${s.chunk.docTitle}·${s.chunk.index}`, s.chunk])).values()]
    .map((c) => `<span class="citation">[${escapeHtml(c.docTitle)} · chunk ${c.index}]</span>`).join("");
  addMessage(ragChat, "bot",
    sentences.map((s) => `<p>${escapeHtml(s.sentence)}</p>`).join("") +
    `<div class="citations">${citations}</div>`);
}

const RAG_SUGGESTIONS = [
  "How many days of annual leave do employees get?",
  "How much does the Growth plan cost?",
  "How quickly must security incidents be reported?",
  "What is the remote work policy?",
  "How long are database backups retained?",
];
$("#rag-suggestions").innerHTML = RAG_SUGGESTIONS
  .map((q) => `<button class="chip" type="button">${escapeHtml(q)}</button>`).join("");
$$("#rag-suggestions .chip").forEach((chip) =>
  chip.addEventListener("click", () => askRag(chip.textContent))
);

$("#rag-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#rag-input");
  const q = input.value.trim();
  if (!q) return;
  input.value = "";
  askRag(q);
});

function addRagDocument(title, text) {
  rag.docs.push({ id: rag.nextId++, title: title || "Untitled document", text });
  rebuildIndex();
  renderRagDocs();
}

$("#rag-add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const title = $("#rag-add-title").value.trim();
  const text = $("#rag-add-text").value.trim();
  const status = $("#rag-add-status");
  if (text.length < 40) { status.textContent = "Please paste at least a few sentences so chunking and retrieval have something to work with."; return; }
  addRagDocument(title || "My document", text);
  $("#rag-add-title").value = "";
  $("#rag-add-text").value = "";
  status.textContent = "Document added and indexed. Ask a question about it above.";
});

$("#rag-upload").addEventListener("change", async (e) => {
  const status = $("#rag-add-status");
  const files = [...e.target.files];
  let added = 0;
  for (const file of files) {
    const text = await file.text();
    if (text.trim().length >= 40) { addRagDocument(file.name, text); added++; }
  }
  status.textContent = added
    ? `Added ${added} document${added > 1 ? "s" : ""} from upload. Nothing was sent anywhere.`
    : "Those files were too short or empty to index.";
  e.target.value = "";
});

/* Retrieval evaluation: preset questions with a known source document.
   Hit = the top-1 retrieved chunk belongs to the expected document. */
const RAG_EVAL = [
  { q: "How many days of paid annual leave are there?", expect: "Handbook" },
  { q: "What does the Growth plan cost per user?", expect: "Support Guide" },
  { q: "Within what time must incidents be reported?", expect: "Security Policy" },
  { q: "How are expenses reimbursed?", expect: "Handbook" },
  { q: "How long do export download links stay valid?", expect: "Support Guide" },
  { q: "How often are production access rights reviewed?", expect: "Security Policy" },
];
$("#rag-eval-btn").addEventListener("click", () => {
  const rows = RAG_EVAL.map(({ q, expect }) => {
    const top = retrieve(q, 1)[0];
    const hit = Boolean(top && top.chunk.docTitle.includes(expect));
    return { q, expect, got: top ? top.chunk.docTitle : "—", score: top ? top.score : 0, hit };
  });
  const hits = rows.filter((r) => r.hit).length;
  $("#rag-eval-results").innerHTML = `
    <table class="eval-table"><thead><tr><th>Question</th><th>Expected source</th><th>Top chunk from</th><th>Result</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${escapeHtml(r.q)}</td><td>${escapeHtml(r.expect)}</td>
      <td>${escapeHtml(r.got)}<br><span class="hint">cosine ${r.score.toFixed(3)}</span></td>
      <td class="${r.hit ? "hit" : "miss"}">${r.hit ? "Hit" : "Miss"}</td></tr>`).join("")}</tbody></table>
    <p class="eval-score">Hit rate: ${hits}/${rows.length} (${Math.round((hits / rows.length) * 100)}%)</p>
    <p class="hint">Note: if you removed a sample document, its questions will miss — that is the evaluation doing its job.</p>`;
});

SAMPLE_DOCS.forEach((doc) => rag.docs.push({ id: rag.nextId++, ...doc }));
rebuildIndex();
renderRagDocs();

/* =====================================================================
   DEMO 2 — AI Agent with Tool Use
   A deterministic planner + tool registry over mock data. In production
   the planner is an LLM with function calling; the tools, validation and
   trace look exactly like this.
   ===================================================================== */

const ORDERS = [
  { id: "ORD-1001", customer: "Lena Fischer", email: "lena.fischer@example.com", item: "Aurora Wireless Headphones", qty: 1, status: "Delivered", total: 129.0, shipping: 0, placed: "2026-12-02", delivered: "2026-12-05" },
  { id: "ORD-1002", customer: "Marc Dubois", email: "marc.dubois@example.com", item: "Ergonomic Desk Chair", qty: 1, status: "Shipped", total: 349.0, shipping: 19.0, placed: "2026-12-18", eta: "2026-12-30" },
  { id: "ORD-1003", customer: "Sofia Rossi", email: "sofia.rossi@example.com", item: "Aurora Wireless Headphones", qty: 2, status: "Processing", total: 258.0, shipping: 0, placed: "2026-12-26", eta: "2027-01-04" },
  { id: "ORD-1004", customer: "Jonas Weber", email: "jonas.weber@example.com", item: "Mechanical Keyboard K87", qty: 1, status: "Delivered", total: 89.5, shipping: 4.9, placed: "2026-11-20", delivered: "2026-11-24" },
  { id: "ORD-1005", customer: "Amelia Chen", email: "amelia.chen@example.com", item: "4K USB-C Monitor 27\"", qty: 1, status: "Delivered", total: 429.0, shipping: 0, placed: "2026-12-10", delivered: "2026-12-14" },
  { id: "ORD-1006", customer: "Lucas Martin", email: "lucas.martin@example.com", item: "Mechanical Keyboard K87", qty: 3, status: "Cancelled", total: 268.5, shipping: 4.9, placed: "2026-12-15" },
];
const INVENTORY = {
  "Aurora Wireless Headphones": 42,
  "Ergonomic Desk Chair": 7,
  "Mechanical Keyboard K87": 0,
  "4K USB-C Monitor 27\"": 13,
};
let ticketCounter = 5000;
const eur = (n) => `€${n.toFixed(2)}`;

/* Tools: small, single-purpose, validated — the unit of agent design. */
const TOOLS = {
  search_order({ order_id }) {
    const order = ORDERS.find((o) => o.id === order_id);
    if (!order) throw new Error(`Order ${order_id} not found in the mock database.`);
    return order;
  },
  get_customer({ order_id }) {
    const order = TOOLS.search_order({ order_id });
    const history = ORDERS.filter((o) => o.email === order.email);
    return { name: order.customer, email: order.email, orders_on_record: history.length, lifetime_spend: history.reduce((s, o) => s + o.total, 0) };
  },
  calculate_refund({ order_id, reason }) {
    const order = TOOLS.search_order({ order_id });
    if (order.status === "Cancelled") throw new Error("Cancelled orders were never charged, so there is nothing to refund.");
    /* Policy: damaged items refund item + shipping; change-of-mind refunds the item only. */
    const refundShipping = reason === "damaged" || reason === "defective";
    const amount = order.total + (refundShipping ? order.shipping : 0);
    return { order_id, reason, item_total: order.total, shipping_refunded: refundShipping ? order.shipping : 0, refund_amount: amount, method: "original payment method", eta_business_days: "5-10" };
  },
  create_ticket({ order_id, category, summary }) {
    ticketCounter += 1;
    return { ticket_id: `TKT-${ticketCounter}`, order_id, category, summary, priority: category === "refund" ? "high" : "normal", status: "open" };
  },
  check_inventory({ product }) {
    const key = Object.keys(INVENTORY).find((k) => k.toLowerCase().includes(product.toLowerCase()) || product.toLowerCase().includes(k.toLowerCase().split(" ").slice(-1)[0]));
    if (!key) throw new Error(`No inventory record matching "${product}". Try: ${Object.keys(INVENTORY).join(", ")}.`);
    return { product: key, units_in_stock: INVENTORY[key], in_stock: INVENTORY[key] > 0 };
  },
};

/* Planner: intent parsing -> ordered tool plan. An LLM would produce the
   same plan from the same request; here rules keep it offline and exact. */
function planAgent(request) {
  const text = request.toLowerCase();
  const orderMatch = text.match(/ord[-\s]?(\d{4})/i);
  const orderId = orderMatch ? `ORD-${orderMatch[1]}` : null;
  const damaged = /damag|broken|defect|faulty|arrived.*(crack|smash)/.test(text);
  const wantsRefund = /refund|money back|return/.test(text);
  const wantsTicket = /ticket|complaint|escalat|support case/.test(text);
  const wantsStock = /stock|inventory|available|in store|left/.test(text);
  const wantsCustomer = /customer|who (ordered|bought)|contact/.test(text);

  if (wantsRefund && orderId) {
    const reason = damaged ? "damaged" : "change_of_mind";
    return {
      intent: "refund",
      steps: [
        ["search_order", { order_id: orderId }],
        ["get_customer", { order_id: orderId }],
        ["calculate_refund", { order_id: orderId, reason }],
        ["create_ticket", { order_id: orderId, category: "refund", summary: `Refund requested (${reason.replace("_", " ")})` }],
      ],
    };
  }
  if (wantsStock) {
    const product = /headphone/.test(text) ? "headphones" : /chair/.test(text) ? "chair"
      : /keyboard/.test(text) ? "keyboard" : /monitor/.test(text) ? "monitor" : request;
    return { intent: "inventory", steps: [["check_inventory", { product }]] };
  }
  if (orderId && wantsTicket) {
    return { intent: "ticket", steps: [
      ["search_order", { order_id: orderId }],
      ["create_ticket", { order_id: orderId, category: "support", summary: request.slice(0, 90) }],
    ] };
  }
  if (orderId && wantsCustomer) {
    return { intent: "customer", steps: [["search_order", { order_id: orderId }], ["get_customer", { order_id: orderId }]] };
  }
  if (orderId) return { intent: "status", steps: [["search_order", { order_id: orderId }]] };
  return { intent: "unknown", steps: [] };
}

function describeToolResult(name, result) {
  switch (name) {
    case "search_order": return `${result.id}: ${result.item} ×${result.qty}, ${result.status}, total ${eur(result.total)}`;
    case "get_customer": return `${result.name} <${result.email}>, ${result.orders_on_record} order(s), lifetime spend ${eur(result.lifetime_spend)}`;
    case "calculate_refund": return `Refund ${eur(result.refund_amount)} (item ${eur(result.item_total)} + shipping ${eur(result.shipping_refunded)}), ${result.eta_business_days} business days`;
    case "create_ticket": return `${result.ticket_id} opened (${result.category}, priority ${result.priority})`;
    case "check_inventory": return `${result.product}: ${result.units_in_stock} unit(s) in stock`;
    default: return JSON.stringify(result);
  }
}

function composeAgentAnswer(intent, results) {
  const byTool = Object.fromEntries(results.map((r) => [r.tool, r.result]));
  const order = byTool.search_order;
  switch (intent) {
    case "refund": {
      const r = byTool.calculate_refund, t = byTool.create_ticket, c = byTool.get_customer;
      return `Done. For order ${order.id} (${order.item}), I calculated a refund of <strong>${eur(r.refund_amount)}</strong> to the original payment method (${r.eta_business_days} business days) and opened ticket <strong>${t.ticket_id}</strong> so support can follow up with ${c.name}.`;
    }
    case "status": {
      const when = order.status === "Delivered" ? `Delivered on ${order.delivered}.`
        : order.eta ? `Estimated delivery ${order.eta}.` : "";
      return `Order ${order.id} (${order.item} ×${order.qty}) is <strong>${order.status}</strong>. Placed ${order.placed}. ${when} Total ${eur(order.total)}.`;
    }
    case "customer": {
      const c = byTool.get_customer;
      return `Order ${order.id} belongs to <strong>${escapeHtml(c.name)}</strong> (${escapeHtml(c.email)}), with ${c.orders_on_record} order(s) on record and ${eur(c.lifetime_spend)} lifetime spend.`;
    }
    case "ticket":
      return `Ticket <strong>${byTool.create_ticket.ticket_id}</strong> created for order ${order.id} (${order.item}, currently ${order.status}). Support will pick it up from here.`;
    case "inventory": {
      const inv = byTool.check_inventory;
      return inv.in_stock
        ? `<strong>${escapeHtml(inv.product)}</strong>: ${inv.units_in_stock} unit(s) in stock.`
        : `<strong>${escapeHtml(inv.product)}</strong> is currently out of stock. I can suggest setting a restock alert.`;
    }
    default:
      return `I could not map that to a tool plan. Try mentioning an order ID (e.g. ORD-1003), a refund, a ticket, or stock for a product.`;
  }
}

const agentChat = $("#agent-chat");
const agentTrace = $("#agent-trace");
let agentRunning = false;

async function runAgent(request) {
  if (agentRunning) return;
  agentRunning = true;
  addMessage(agentChat, "user", `<p>${escapeHtml(request)}</p>`);
  const plan = planAgent(request);
  agentTrace.innerHTML = plan.steps.length
    ? ""
    : `<li class="hint">No tool plan matched this request — the agent asked for clarification instead of guessing.</li>`;

  const results = [];
  try {
    for (const [tool, args] of plan.steps) {
      const li = document.createElement("li");
      li.className = "trace-step";
      li.innerHTML = `<span class="tool">${tool}</span> <span class="args">${escapeHtml(JSON.stringify(args))}</span>
                      <div class="result">Running…</div>`;
      agentTrace.appendChild(li);
      await new Promise((r) => setTimeout(r, 420)); // let the trace be readable
      const result = TOOLS[tool](args);
      results.push({ tool, result });
      li.querySelector(".result").textContent = "→ " + describeToolResult(tool, result);
    }
    addMessage(agentChat, "bot", `<p>${composeAgentAnswer(plan.intent, results)}</p>`);
  } catch (err) {
    addMessage(agentChat, "bot", `<p>I hit a problem: ${escapeHtml(err.message)} No further tools were called.</p>`);
  } finally {
    agentRunning = false;
  }
}

const AGENT_EXAMPLES = [
  "The headphones in order ORD-1001 arrived damaged, I want a refund",
  "What is the status of order ORD-1003?",
  "Who ordered ORD-1005?",
  "Do we have the Mechanical Keyboard K87 in stock?",
  "Open a support ticket for order ORD-1002, delivery is late",
];
$("#agent-suggestions").innerHTML = AGENT_EXAMPLES
  .map((q) => `<button class="chip" type="button">${escapeHtml(q)}</button>`).join("");
$$("#agent-suggestions .chip").forEach((chip) =>
  chip.addEventListener("click", () => runAgent(chip.textContent))
);
$("#agent-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#agent-input");
  const q = input.value.trim();
  if (!q) return;
  input.value = "";
  runAgent(q);
});

/* Render the mock database so visitors can verify the agent's answers. */
$("#orders-table tbody").innerHTML = ORDERS.map((o) =>
  `<tr><td>${o.id}</td><td>${escapeHtml(o.customer)}</td><td>${escapeHtml(o.item)}</td><td>${o.status}</td><td>${eur(o.total)}</td></tr>`
).join("");
$("#inventory-line").textContent =
  "Inventory: " + Object.entries(INVENTORY).map(([k, v]) => `${k} — ${v}`).join(" · ");

/* =====================================================================
   DEMO 3 — Document Intelligence
   Classification by keyword scoring, field extraction with patterns,
   extractive summary by sentence scoring, clause flagging.
   ===================================================================== */

const SAMPLE_INVOICE = `INVOICE

Invoice number: INV-2026-0847
Issue date: 12 December 2026
Due date: 11 January 2027

From: Brightstack Consulting S.L.
Calle de Alcalá 120, 28009 Madrid, Spain
billing@brightstack.example

Bill to: Northwind Retail Group
Attn: Accounts Payable
ap@northwind.example

Description                          Qty    Unit price     Amount
AI architecture consulting (days)      6        €950.00   €5,700.00
RAG proof-of-concept delivery          1      €2,400.00   €2,400.00
Cloud hosting pass-through             1        €180.00     €180.00

Subtotal: €8,280.00
VAT (21%): €1,738.80
Total due: €10,018.80

Payment terms: Net 30. Please reference the invoice number on your transfer.
Late payments accrue interest of 1.5% per month.`;

const SAMPLE_CONTRACT = `SERVICES AGREEMENT

This Services Agreement is entered into on 5 January 2027 between Brightstack Consulting S.L. ("Provider") and Northwind Retail Group ("Client").

1. Services. The Provider will design and deliver a retrieval-augmented generation assistant over the Client's support documentation, including evaluation and handover documentation.

2. Fees. The Client will pay €18,000 in three milestones of €6,000. Invoices are payable within 30 days of issue.

3. Term and termination. This agreement runs for six months. Either party may terminate with 30 days' written notice. The Provider may suspend services if invoices are more than 15 days overdue.

4. Confidentiality. Both parties will keep confidential information secret for three years after disclosure.

5. Liability. The Provider's total liability is capped at the fees paid in the preceding three months. Neither party is liable for indirect or consequential damages.

6. Intellectual property. Deliverables created specifically for the Client become the Client's property on full payment. The Provider retains rights to its pre-existing tools and libraries.

Contact: legal@brightstack.example`;

const DOC_TYPES = {
  invoice: ["invoice", "bill to", "subtotal", "vat", "total due", "payment terms", "qty", "unit price"],
  contract: ["agreement", "party", "parties", "termination", "liability", "confidentiality", "clause", "hereby", "term"],
  report: ["executive summary", "findings", "methodology", "conclusion", "recommendations", "appendix"],
  email: ["dear", "regards", "subject:", "hi ", "thanks,", "best,"],
};
const RISK_KEYWORDS = [
  ["termination", "Termination clause — check notice period and exit costs."],
  ["liability", "Liability clause — check the cap and exclusions."],
  ["penalty", "Penalty mentioned — verify amount and trigger."],
  ["late payment", "Late-payment terms — check interest rate."],
  ["interest of", "Interest charges mentioned."],
  ["confidential", "Confidentiality obligations present."],
  ["intellectual property", "IP ownership clause — verify who owns deliverables."],
  ["auto-renew", "Auto-renewal — diarise the cancellation window."],
  ["indemnif", "Indemnification clause — legal review advised."],
  ["suspend", "Suspension rights mentioned."],
];

function classifyDocument(text) {
  const lower = text.toLowerCase();
  const scores = Object.entries(DOC_TYPES).map(([type, keywords]) => ({
    type,
    score: keywords.reduce((s, k) => s + (lower.split(k).length - 1), 0),
  })).sort((a, b) => b.score - a.score);
  return scores[0].score > 0 ? scores[0] : { type: "general document", score: 0 };
}

function extractFields(text) {
  const fields = {};
  const invoiceNo = text.match(/invoice\s*(?:number|no\.?|#)\s*:?\s*([A-Z0-9][A-Z0-9-]*)/i);
  if (invoiceNo) fields.invoice_number = invoiceNo[1];

  const dates = text.match(/\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{4}\b/gi);
  if (dates) fields.dates = [...new Set(dates)];

  const amounts = text.match(/[€$£]\s?[\d.,]+|\b[\d.,]+\s?(?:EUR|USD|GBP|euros?|dollars?)\b/gi);
  if (amounts) {
    fields.amounts = [...new Set(amounts.map((a) => a.trim().replace(/[.,]$/, "")))];
    const numeric = fields.amounts
      .map((a) => parseFloat(a.replace(/[€$£\s]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".")))
      .filter((n) => Number.isFinite(n));
    if (numeric.length) fields.largest_amount = Math.max(...numeric);
  }

  const emails = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g);
  if (emails) fields.emails = [...new Set(emails)];

  const from = text.match(/^From:\s*(.+)$/im);
  if (from) fields.from = from[1].trim();
  const billTo = text.match(/^Bill to:\s*(.+)$/im);
  if (billTo) fields.bill_to = billTo[1].trim();
  const between = text.match(/between\s+(.+?)\s*\(".*?"\)\s+and\s+(.+?)\s*\("/i);
  if (between) fields.parties = [between[1].trim(), between[2].trim()];

  const terms = text.match(/\b(net\s*\d+)\b/i) || text.match(/payable within\s+(\d+\s+days)/i) || text.match(/payment terms:\s*([^.\n]+)/i);
  if (terms) fields.payment_terms = terms[1].trim().replace(/\.$/, "");

  const vat = text.match(/VAT\s*\((\d+(?:\.\d+)?%)\)/i);
  if (vat) fields.vat_rate = vat[1];

  return fields;
}

/* Extractive summary: score sentences by how often their content words
   appear in the whole document, keep the top 3 in original order. */
function summarize(text, maxSentences = 3) {
  /* Split line-by-line first so headers, addresses and table rows do not
     merge into one giant pseudo-sentence. */
  const sentences = text.split(/\n+/)
    .flatMap((line) => splitSentences(line))
    .filter((s) => (s.match(/[A-Za-z]{3,}/g) || []).length >= 6
      && (s.match(/[€$£]/g) || []).length < 2 && !/^[A-Z\s]{6,}$/.test(s));
  if (sentences.length <= maxSentences) return sentences;
  const freq = new Map();
  for (const t of tokenize(text)) freq.set(t, (freq.get(t) || 0) + 1);
  return sentences
    .map((sentence, i) => ({
      sentence, i,
      score: tokenize(sentence).reduce((s, t) => s + (freq.get(t) || 0), 0) / Math.sqrt(sentence.split(/\s+/).length),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.i - b.i)
    .map((s) => s.sentence);
}

function flagClauses(text) {
  const lower = text.toLowerCase();
  return RISK_KEYWORDS.filter(([keyword]) => lower.includes(keyword)).map(([, note]) => note);
}

let lastDocJson = {};
function analyzeDocument() {
  const text = $("#doc-input").value.trim();
  const summaryEl = $("#doc-summary");
  if (text.length < 40) {
    summaryEl.innerHTML = `<p class="hint">Paste a longer document (a few sentences at least) and analyze again.</p>`;
    $("#doc-json").textContent = "{}";
    lastDocJson = {};
    return;
  }
  const classification = classifyDocument(text);
  const fields = extractFields(text);
  const summary = summarize(text);
  const flags = flagClauses(text);
  const words = text.split(/\s+/).length;

  lastDocJson = {
    document_type: classification.type,
    classification_score: classification.score,
    word_count: words,
    fields,
    summary,
    flagged_clauses: flags,
  };

  const fieldRows = Object.entries(fields).map(([key, value]) =>
    `<div><dt>${escapeHtml(key.replace(/_/g, " "))}</dt><dd>${escapeHtml(Array.isArray(value) ? value.join(", ") : String(value))}</dd></div>`
  ).join("");

  summaryEl.innerHTML = `
    <p>Classified as <strong>${escapeHtml(classification.type)}</strong>
       <span class="hint">(keyword score ${classification.score} · ${words} words)</span></p>
    ${fieldRows ? `<dl class="field-list">${fieldRows}</dl>` : `<p class="hint">No structured fields detected.</p>`}
    <h4>Summary</h4>
    ${summary.map((s) => `<p>${escapeHtml(s)}</p>`).join("")}
    ${flags.length ? `<h4>Clauses to review</h4><ul class="flag-list">${flags.map((f) => `<li><strong>Review:</strong> ${escapeHtml(f)}</li>`).join("")}</ul>` : ""}`;
  $("#doc-json").textContent = JSON.stringify(lastDocJson, null, 2);
}

$("#doc-sample-invoice").addEventListener("click", () => { $("#doc-input").value = SAMPLE_INVOICE; analyzeDocument(); });
$("#doc-sample-contract").addEventListener("click", () => { $("#doc-input").value = SAMPLE_CONTRACT; analyzeDocument(); });
$("#doc-analyze").addEventListener("click", analyzeDocument);
$("#doc-copy").addEventListener("click", async () => {
  const status = $("#doc-copy-status");
  try {
    await navigator.clipboard.writeText(JSON.stringify(lastDocJson, null, 2));
    status.textContent = "JSON copied to clipboard.";
  } catch {
    status.textContent = "Clipboard unavailable in this browser — select the JSON and copy manually.";
  }
});

/* Start with the invoice loaded so the demo shows results immediately. */
$("#doc-input").value = SAMPLE_INVOICE;
analyzeDocument();
