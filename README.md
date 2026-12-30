# PlainDraft

A minimal, single-page static website demonstrating generative AI concepts (tokenization, prompt conditioning, and temperature-based softmax sampling) completely in the browser.

- **No backend or API key required**
- **No build step** (`index.html`, `styles.css`, `script.js`, `favicon.svg`)
- **Free to host** for personal/non-commercial use on Vercel's Hobby plan

## Local preview

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

## Deploy to Vercel

### Option 1: Vercel CLI (fastest)

From inside this folder:

```bash
npx vercel login
npx vercel
npx vercel --prod
```

When prompted for framework/build settings, Vercel will automatically use `vercel.json` (zero-build static site, output directory `.`).

### Option 2: GitHub + Vercel Dashboard

1. Push the contents of this folder to a new GitHub repository.
2. Go to [vercel.com/new](https://vercel.com/new) and import that repository.
3. Keep the detected settings (`Framework Preset: Other`, no build command, output directory `.`). No environment variables are needed.
4. Click **Deploy**.

## Vercel configuration

- [vercel.json](vercel.json) — disables framework builds, sets `cleanUrls`, adds standard security headers, and configures cache headers for static assets.
- [.vercelignore](.vercelignore) — excludes local metadata and docs from uploads.
- [.gitignore](.gitignore) — excludes `.vercel/` and local env files if you push to Git.
