# Interactive AI Demos — Mateo E.

Three working AI demos you can test in your browser, built as a personal portfolio
project for [my Upwork profile](https://www.upwork.com/freelancers/~01883c6ce136383e22).

**Live demo:** https://mateo762.github.io/ai-demos/

> **Honest scope:** these are personal demos, not client work. They run entirely
> in the browser — no server, no API keys, no data leaves your device. The
> algorithms are real (chunking, TF-IDF retrieval, tool orchestration, field
> extraction) but deliberately small, and **no live LLM is answering**. The
> point is to show the architecture and engineering patterns I deploy in
> production with Azure OpenAI, Azure AI Search / pgvector, evaluation and
> monitoring.

## The demos

### 1. RAG Document Q&A
Ask questions over a small document collection (three fictional sample
documents: an employee handbook, a product support guide, a security policy).
You can also paste your own text or upload `.txt` / `.md` files — they are
indexed locally and never uploaded anywhere.

- **Chunking:** documents are split by paragraph, then sentences are grouped
  into ~70-word chunks. The last sentence of each chunk is repeated at the
  start of the next one (overlap), so an answer that straddles a boundary is
  still retrievable.
- **Retrieval:** each chunk becomes a TF-IDF vector (term frequency × inverse
  document frequency, with sublinear TF scaling and L2 normalization). The
  question is vectorized the same way and ranked by cosine similarity.
- **Answering:** extractive — sentences from the top chunks are scored against
  the question and the best few are returned with citations
  (`[Document · chunk n]`). Below a similarity threshold the demo refuses
  instead of guessing, mirroring the groundedness behaviour you want from a
  production RAG system.
- **Transparency:** the retrieved-chunks panel shows the exact passages and
  cosine scores behind every answer, plus index stats (documents, chunks,
  vocabulary).
- **Evaluation:** a built-in hit-rate check runs preset questions with known
  source documents and reports whether the top-1 chunk comes from the right
  document — a miniature version of retrieval evaluation.

### 2. AI Agent with Tool Use
A support/operations agent over a mock orders database (6 orders, shown on the
page so you can verify its answers).

- **Tools:** `search_order`, `get_customer`, `calculate_refund`,
  `create_ticket`, `check_inventory` — small, single-purpose, validated
  functions, which is how agent tools should be designed.
- **Planning:** a deterministic intent parser turns a request into an ordered
  tool plan. Example: *"The headphones in order ORD-1001 arrived damaged, I
  want a refund"* plans `search_order → get_customer → calculate_refund →
  create_ticket`. In production an LLM with function calling produces the
  same plan; the tools, validation and trace stay identical.
- **Trace:** every tool call is displayed with its arguments and result, so
  the agent's behaviour is fully auditable. Errors (unknown order, cancelled
  order refund) stop the plan and are reported, not hidden.
- **Business rules:** damaged/defective refunds include shipping;
  change-of-mind refunds do not; cancelled orders cannot be refunded.

### 3. Document Intelligence
Paste an invoice, contract or any business document (two samples included).

- **Classification** by keyword scoring (invoice / contract / report / email).
- **Field extraction** with patterns: invoice number, dates, amounts with
  currency (including the largest amount), emails, parties, payment terms,
  VAT rate.
- **Extractive summary:** sentences scored by document term frequency, top 3
  kept in original order.
- **Clause flagging:** termination, liability, penalties, late-payment
  interest, confidentiality, IP, auto-renewal, indemnification, suspension.
- **Structured output:** clean JSON with a copy button — ready to feed a
  downstream system.

## Run locally

No build step and no dependencies. Either open `index.html` directly in a
browser, or serve the folder:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Tech stack

- Vanilla HTML, CSS and JavaScript (ES2020), no frameworks, no CDNs
- Accessible tabs (arrow-key navigation), `aria-live` chat regions, focus states
- Responsive layout, dark theme, inline SVG icons
- Deployable as-is on GitHub Pages (`.nojekyll` included)

## What the production Azure version changes

| Concern | This demo | Production |
|---|---|---|
| Retrieval | TF-IDF cosine in-browser | Embeddings + hybrid search (Azure AI Search or PostgreSQL/pgvector), reranking, per-document ACLs |
| Generation | Extractive sentence selection | Azure OpenAI / AWS Bedrock with citations, guardrails, structured outputs |
| Agent planning | Deterministic intent rules | LLM function calling with schema validation and human approval for sensitive actions |
| Document extraction | Regex + keyword scoring | Azure AI Document Intelligence + LLM extraction with schema validation |
| Quality | Preset hit-rate check | Evaluation sets, groundedness/faithfulness scoring, regression tests in CI |
| Operations | Static page | CI/CD, tracing, cost controls, monitoring, private networking, secrets in Key Vault |

## Limitations (by design)

- TF-IDF matches words, not meaning — paraphrases with no shared vocabulary
  can miss. That is exactly what embeddings fix in production.
- Extractive answers quote the documents; they do not synthesize like an LLM.
- The agent understands the intents it was built for and asks for
  clarification otherwise, rather than improvising.
- Extraction patterns cover common invoice/contract formats, not every layout.
- Sample data (documents, orders, invoice, contract) is fictional.

## About me

AI Engineer and Cloud Solution Architect at Microsoft (~3 years), MSc in Data
Science from EPFL. I build production LLM systems — RAG, AI agents and AI
integrations — on Azure and AWS, for enterprise and public-sector clients.
Fluent in English, native in Spanish and French.

- Upwork: https://www.upwork.com/freelancers/~01883c6ce136383e22
- GitHub: https://github.com/mateo762

Available 15–20 hrs/week for part-time or project-based work. Happy to start
with a small paid pilot — for example a RAG proof-of-concept over your documents.
