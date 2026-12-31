# 2 — Turso database (browser only, ~3 minutes)

Turso hosts the SQLite database that stores your API keys, encrypted settings and task log.

## Create the database

1. Go to **[turso.tech](https://turso.tech)** → **Login** → **Sign in with GitHub** (use the same
   GitHub account as before).
2. On the dashboard, **Databases → Create Database**.
3. Name it `captcha` → **Create**.
4. On the database page, find the **URL** (looks like `libsql://captcha-<your-org>.turso.io`).
   Copy it — this is your `TURSO_DATABASE_URL`.

## Create an auth token

1. Still on the database page, open the **Tokens** tab.
2. **Create token** → name it `captcha-service` → create.
3. Copy the long token — this is your `TURSO_AUTH_TOKEN`.

That's it. You never need to run SQL yourself:

- The deploy notebook creates all tables for you (Phase 2), and
- the app also creates/updates tables automatically on first use, so even if the notebook step
  is skipped nothing breaks.

## Cost note

Turso's free plan (500 databases, plenty of reads/writes) is far more than this service will ever
need for personal testing.
