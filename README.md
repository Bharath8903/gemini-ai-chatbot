# Gemini AI Chatbot — GitHub Pages + Cloudflare Workers

A modern, responsive AI chatbot built strictly with **HTML5, CSS3, and Vanilla JavaScript (ES6+)** for the frontend (hosted on **GitHub Pages**), backed by a serverless **Cloudflare Worker** that securely proxies streaming requests through **Cloudflare AI Gateway** to **Google AI Studio (`gemini-3.5-flash-lite`)**.

Zero Node.js runtime or Express server is required in production.

---

## Architecture

```text
GitHub Repository
  └── GitHub Pages (HTML5 / CSS3 / Vanilla ES6+)
        │  POST /api/chat  (SSE streaming)
        │  GET  /api/health (connection test)
        ▼
Cloudflare Worker (cloudflare-worker/src/index.js)
        │  cf-aig-authorization: Bearer <CF_AIG_TOKEN secret>
        ▼
Cloudflare AI Gateway (gemini-chatbot)
        │
        ▼
Google AI Studio (gemini-3.5-flash-lite)
```

---

## Project Folder Structure

```text
gemini-ai-chatbot/
├── index.html                        # Static frontend (relative paths for GitHub Pages)
├── .nojekyll                         # Disables Jekyll processing on GitHub Pages
├── .gitignore                        # Ignores .env, .dev.vars, .wrangler/, _site/
├── README.md                         # Setup, deployment & troubleshooting guide
├── .github/
│   └── workflows/
│       └── pages.yml                 # Automated GitHub Pages deploy (frontend only)
├── css/
│   ├── style.css                     # Dark (default) & light theme styles
│   └── responsive.css                # Tablet & mobile responsive drawer layout
├── js/
│   ├── config.js                     # Configurable workerBaseUrl, model list, limits & retry config
│   ├── gemini.js                     # Worker API client (SSE streaming, 503 retries, health check)
│   ├── chat.js                       # Multi-conversation state & LocalStorage persistence
│   ├── ui.js                         # Safe DOM Markdown renderer, highlighter, modals & toasts
│   └── app.js                        # Initialization, events & streaming lifecycle
├── assets/
│   └── logo.svg                      # Vector logo and favicon
└── cloudflare-worker/
    ├── src/
    │   └── index.js                  # Serverless proxy (/api/chat, /api/health, strict CORS)
    ├── wrangler.toml                 # Worker variables (non-secret config)
    ├── .dev.vars.example             # Local secret template for wrangler dev
    └── .gitignore                    # Protects .dev.vars & .wrangler/
```

---

## Step 1: Configure & Deploy the Cloudflare Worker (macOS)

> **Note:** Your existing local `.env` file was intentionally left untouched so you do not lose your token. Copy `CF_AIG_TOKEN` into Cloudflare Worker secrets using the command below, then you may delete `.env` once verified.

### 1. Navigate to the Worker directory
```bash
cd ~/Desktop/chatbott/gemini-ai-chatbot/cloudflare-worker
```

### 2. Log in to Cloudflare with Wrangler
```bash
npx wrangler login
```

### 3. Update `ALLOWED_ORIGINS` in `wrangler.toml`
Open `cloudflare-worker/wrangler.toml` and replace `YOUR-GITHUB-USERNAME` with your real GitHub username (exact origin, **no trailing slash**):
```toml
ALLOWED_ORIGINS = "https://YOUR-GITHUB-USERNAME.github.io,http://localhost:5500,http://127.0.0.1:5500"
```

Non-secret Worker variables already configured in `wrangler.toml`:
- `CF_ACCOUNT_ID = "036de4f82f6c830d3583e70f63428f4a"`
- `CF_GATEWAY_NAME = "gemini-chatbot"`
- `CF_PROVIDER = "google-ai-studio"`
- `GEMINI_MODEL = "gemini-3.5-flash-lite"`

### 4. Add `CF_AIG_TOKEN` as an encrypted Worker secret
```bash
npx wrangler secret put CF_AIG_TOKEN
```
Paste your Cloudflare AI Gateway token when prompted and press Enter.

*(Optional: Only if your Google AI Studio key is **not** saved inside Cloudflare AI Gateway BYOK, also add it as a secret:)*
```bash
npx wrangler secret put GEMINI_API_KEY
```

### 5. Deploy the Worker
```bash
npx wrangler deploy
```
Copy the deployed Worker URL printed by Wrangler, for example:
```text
https://gemini-ai-chatbot-worker.your-subdomain.workers.dev
```

### 6. Verify the deployed health endpoint
```bash
curl https://gemini-ai-chatbot-worker.your-subdomain.workers.dev/api/health
```
Expected response (contains **no** secrets):
```json
{"ok":true,"gatewayConfigured":true,"defaultModel":"gemini-3.5-flash-lite","provider":"google-ai-studio","hasServerGeminiKey":false}
```

### Optional: Test the Worker locally with `wrangler dev`
```bash
cp .dev.vars.example .dev.vars
# Put your real CF_AIG_TOKEN in .dev.vars
npx wrangler dev
```
Then temporarily set `workerBaseUrl: 'http://127.0.0.1:8787'` in `js/config.js` and serve the frontend with `python3 -m http.server 5500`.

---

## Step 2: Connect the Frontend to Your Worker

Open `js/config.js` and replace the placeholder `workerBaseUrl` with your deployed Worker URL (no trailing slash):

```js
workerBaseUrl: 'https://gemini-ai-chatbot-worker.your-subdomain.workers.dev',
```

Do **not** put `CF_AIG_TOKEN`, your Cloudflare Account ID, or any secret inside `js/config.js` or any frontend file.

---

## Step 3: Publish the Frontend to GitHub Pages

### 1. Double-check `.env` and `.dev.vars` are ignored before committing
```bash
cd ~/Desktop/chatbott/gemini-ai-chatbot
git init
git status
```
Confirm `.env` and `cloudflare-worker/.dev.vars` do **NOT** appear in `git status`.

### 2. Commit and push to GitHub
```bash
git add .
git commit -m "Migrate Gemini AI Chatbot to GitHub Pages + Cloudflare Workers"
git branch -M main
git remote add origin https://github.com/YOUR-GITHUB-USERNAME/YOUR-REPO-NAME.git
git push -u origin main
```

### 3. Enable GitHub Pages (GitHub Actions)
1. Open your repository on GitHub → **Settings** → **Pages**.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Wait for the **Deploy Frontend to GitHub Pages** workflow (`.github/workflows/pages.yml`) to complete under the **Actions** tab.
   - Note: The workflow publishes **only** `index.html`, `.nojekyll`, `css/`, `js/`, and `assets/` — `cloudflare-worker/` and any dotfiles are excluded automatically.
4. Open your live site:
   ```text
   https://YOUR-GITHUB-USERNAME.github.io/YOUR-REPO-NAME/
   ```

---

## Step 4: Test the Live Chatbot

1. Open your GitHub Pages URL in Chrome.
2. Confirm the top-bar status pill turns green (**Worker Ready**).
3. Open **Settings → Test Connection** to verify `GET /api/health`.
4. Send `Reply with exactly: OK` and check DevTools → **Network**:
   - Confirm the browser calls **`POST https://<your-worker>.workers.dev/api/chat`**.
   - Confirm **no** `cf-aig-authorization` header, `CF_AIG_TOKEN`, or direct call to Google/Cloudflare appears in the browser.
5. Send a longer prompt and confirm:
   - Progressive SSE streaming works.
   - **Stop** cancels generation immediately.
   - **Copy**, **Regenerate**, **New Chat**, **Search**, **Delete**, **Dark/Light theme**, keyboard shortcuts, and refresh persistence all work.

---

## Security Controls

- `CF_AIG_TOKEN` exists **only** as an encrypted Cloudflare Worker secret (`env.CF_AIG_TOKEN`).
- Strict exact-match CORS allowlist (`ALLOWED_ORIGINS`); wildcard `*` is explicitly ignored.
- Strict `256 KB` request body limit (`413`), `Content-Type` validation (`415`), JSON validation (`400`), `contents` structure validation (`400`), and model ID sanitization (`/^[a-zA-Z0-9._-]+$/`).
- Safe allowlist for `generationConfig` fields (`maxOutputTokens`, `temperature`, `topP`, `thinkingConfig.thinkingLevel`).
- Client-side Markdown renderer builds pure DOM nodes with zero unsafe `innerHTML` and strictly allows only `http:` / `https:` links.
- No internal stack traces or secret values are returned in error responses or console logs.

---

## Troubleshooting

| Issue | Cause & Fix |
|-------|-------------|
| Status pill shows **Set Worker URL** | Replace `https://YOUR-WORKER-NAME.YOUR-SUBDOMAIN.workers.dev` in `js/config.js` with your deployed Worker URL and push to GitHub. |
| **403 CORS policy** error in Console | Your GitHub Pages origin (e.g., `https://username.github.io` — **without** `/repo-name`) is missing from `ALLOWED_ORIGINS` in `cloudflare-worker/wrangler.toml`. Update it and run `npx wrangler deploy`. |
| Status pill shows **Set CF_AIG_TOKEN** / HTTP `500 MISCONFIGURED` | Run `npx wrangler secret put CF_AIG_TOKEN` inside `cloudflare-worker/` and redeploy. |
| HTTP `503` from Gemini | Temporary Google API overload. The client automatically retries up to 2 times with `Retry-After` / exponential backoff + jitter. |
| Assets 404 on GitHub Pages | Ensure you committed `.nojekyll` and all paths in `index.html` remain relative (`./css/...`, `./js/...`, `./assets/...`). |
| Live Worker logs needed | Run `npx wrangler tail` inside `cloudflare-worker/`. |
