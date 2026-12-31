# 1 — GitHub (browser only, ~3 minutes)

The deploy notebook uploads the project to a **private GitHub repo** for you. You only need a token.

## Create the token

1. Go to **github.com** and sign in (create a free account if you don't have one).
2. Click your avatar (top-right) → **Settings**.
3. Left sidebar, all the way down: **Developer settings**.
4. **Personal access tokens → Tokens (classic)** → **Generate new token (classic)**.
5. Fill in:
   - **Note**: `captcha-service-deploy`
   - **Expiration**: 30 days is fine
   - **Select scopes**: tick **`repo`** (full control of private repositories) — that's the only one needed
6. **Generate token** → copy the token (`ghp_…`). You will not be able to see it again after leaving the page.

## Paste it into the notebook

Open `colab-deploy.ipynb` (Google Colab — double-click it in Google Drive, or upload it to
[colab.research.google.com](https://colab.research.google.com) via **File → Upload notebook**) and paste the
token into **Step 1**. The notebook creates the repo (private) and pushes everything in a single commit.

## Where things live afterwards

- Repo URL: `https://github.com/<you>/captcha-service`
- If you want to edit a file later: open it on github.com, click the ✏️ pencil icon, edit, **Commit changes**.
  Vercel redeploys automatically on every push.
