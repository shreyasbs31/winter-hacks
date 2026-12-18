# KOHRA — getting started (Muhir)

Welcome. This guide is for **you only**: AWS login, laptop setup, and the repo. Region for everything is **Mumbai (`ap-south-1`)**. You do **not** need AWS access keys.

Shreyas will send you separately:

- **AWS access portal URL** (bookmark it)
- **GitHub** invite to `shreyasbs31/winter-hacks`

---

## What you are getting

- A login **`muhir`** on the team AWS account with permission **`KohraDeveloper`** (build and deploy cloud pieces; not billing or account admin).
- **GitHub** access to the KOHRA monorepo.
- **CLI profile name `kohra`** on your laptop (same name as Shreyas uses; your login is still your own user).

You can deploy to **`sbx-muhir`** (your sandbox), **`dev`** (shared), and **`demo`** when we use it. Use PRs on **`main`** and get the other person to approve before merge.

---

## Step 1 — Accept AWS invite (email, ~10 min)

1. Open the email from **AWS IAM Identity Center** (invitation to join).
2. **Accept** → choose a **password** (use a password manager).
3. Set up **MFA** (required): install **Google Authenticator** or **Authy** on your phone, scan the **QR code**, enter the 6-digit code.
4. Finish until you see the **AWS access portal** page with an account tile.

**No email?** Ask Shreyas to **Resend invitation** (Identity Center → Users → `muhir`).

---

## Step 2 — Sign in to the AWS website (browser)

1. Open the **portal URL** Shreyas sent.
2. Sign in: **`muhir`**, password, MFA.
3. On the account card, click **`KohraDeveloper`** (not AdministratorAccess).
4. Click **Management console** (new tab = normal AWS UI).
5. Top-right region → **Asia Pacific (Mumbai)**.

Sessions last about **8 hours**; sign in again from the portal when things stop working.

You will use this to debug (Lambda, IoT Core, CloudWatch, etc.). If you see “access denied” on IAM/billing, that is expected.

---

## Step 3 — Laptop: tools

Install (Mac examples; adapt for Windows/Linux):

| Tool | Check |
| --- | --- |
| **Node 22** | `node -v` → `v22.x` |
| **pnpm** | `corepack enable` then `pnpm -v` |
| **Git** | `git --version` |
| **AWS CLI v2** | `aws --version` → `aws-cli/2.x` (if not: `brew install awscli`) |
| **cloudflared** | for phone HTTPS tunnel later (BP / Shreyas will point you) |

Optional: `npm i -g aws-cdk` — the repo also has CDK.

---

## Step 4 — Laptop: AWS CLI (one time)

```sh
aws configure sso
```

| Prompt | Your answer |
| --- | --- |
| SSO session name | `kohra` |
| SSO start URL | portal URL from Shreyas |
| SSO region | `ap-south-1` |
| SSO registration scopes | press **Enter** |
| Browser | log in as **muhir**, approve |
| Account | the only KOHRA account shown |
| Role | **`KohraDeveloper`** |
| Default client Region | `ap-south-1` |
| Default output format | `json` |
| Profile name | **`kohra`** |

**Test:**

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra
```

You want `"Account": "546238497519"` and **`KohraDeveloper`** / **`muhir`** in the `Arn`.

**Before every deploy session** (or if you see expired token):

```sh
aws sso login --profile kohra
```

---

## Step 5 — Clone the repo

Accept the **GitHub** invite, then:

```sh
git clone git@github.com:shreyasbs31/winter-hacks.git
cd winter-hacks
corepack enable
pnpm install
```

Use a **branch** for work; open a **PR** to `main` — do not force-push `main`.

---

## Step 6 — Prove AWS deploy (Gate 0)

When the **Incident** stack exists in `infra` (or your first owned stack):

```sh
cd winter-hacks
pnpm --filter @kohra/infra exec cdk list -c stage=sbx-muhir --profile kohra
pnpm --filter @kohra/infra exec cdk deploy Incident -c stage=sbx-muhir --profile kohra
```

If **`Incident`** is not in the app yet, run `cdk list` and agree with Shreyas which stack to deploy first.

**Local app before shared cloud is wired:**

```sh
pnpm mock          # local MQTT + fake hazards (from repo root when S-02 lands)
pnpm --filter drive dev
pnpm tunnel        # HTTPS URL for iPhone Safari
```

Gate 0 also needs the **iPhone platform test** (location, motion, audio with silent switch, wake lock) — follow **BUILD_PLAN.md** §3 Muhir steps in the repo.

---

## Step 7 — Day-to-day commands

| Task | Command |
| --- | --- |
| Refresh AWS login | `aws sso login --profile kohra` |
| Lint / test (before PR) | `pnpm lint && pnpm typecheck && pnpm test` |
| Deploy your sandbox | `pnpm --filter @kohra/infra exec cdk deploy <Stack> -c stage=sbx-muhir --profile kohra` |
| Deploy shared dev | same with `-c stage=dev` (coordinate with Shreyas) |
| Driver app | `pnpm --filter drive dev` |

---

## Habits (keep us out of trouble)

- Prefer **`sbx-muhir`** for experiments.
- **`cdk destroy`** on **`dev`** or **`demo`** — message Shreyas first.
- Never create **IAM users**, **access keys**, or a **second AWS account**.
- Never share your password or MFA codes.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| No AWS invite email | Shreyas resends from Identity Center |
| CLI shows **AdministratorAccess** | Run `aws configure sso` again; pick **KohraDeveloper** |
| `ExpiredToken` | `aws sso login --profile kohra` |
| Wrong/empty console | Region **Mumbai** top-right |
| `cdk` auth errors | Login + always `--profile kohra` |
| Vite rejects tunnel host | `server.allowedHosts: ['.trycloudflare.com']` in `vite.config.ts` (see BP) |

---

## When you are done with Steps 1–4

Message Shreyas: **“AWS invite done, MFA done, get-caller-identity works.”**  
If anything is stuck, a 15-minute screen share on `aws configure sso` is enough.