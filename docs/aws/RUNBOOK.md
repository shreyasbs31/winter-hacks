# KOHRA AWS runbook

Every AWS step for KOHRA, in the order Shreyas runs them. The agent writes these steps and never runs them. All commands use profile `kohra` and region `ap-south-1`; run them from the repo root on Node 22 unless a step says otherwise. CDK commands use the repo's own CDK (`pnpm --filter @kohra/infra exec cdk ...`), so a global `aws-cdk` is not needed.

Placeholders: `<ACCOUNT_ID>` is the 12-digit account ID. Type the digits in place of the whole placeholder, angle brackets included (zsh reads `<` as a file redirect). Never commit it; `stages/*.json` holds public IDs only. Paste commands without trailing `# comments`; zsh passes them as arguments unless `setopt interactivecomments` is on.

---

## S-00 Laptop access (BP 3 steps 1 to 3), once

Gives the laptop short-lived credentials through IAM Identity Center (single sign-on) under the profile name `kohra`. No access keys are created or stored.

0. **Root, once.** If only the root login exists: sign in as root, add MFA to root (account menu, Security credentials, Assign MFA device), and turn on IAM access to billing (account menu, Account, "IAM user and role access to Billing information", Edit, Activate). Never create root access keys. Do steps 1 to 5 as root; from step 6 on use the Identity Center user and leave root alone.
1. **Console, Mumbai region.** Top-right region menu: Asia Pacific (Mumbai) `ap-south-1`. Billing and Cost Management, Credits: confirm the credits are there. Budgets, Create budget, monthly cost budget, alerts at US$10 and US$25, credits excluded from the calculation (BP 3 step 1).
2. **Enable IAM Identity Center** (in ap-south-1): search "IAM Identity Center", Enable (with AWS Organizations; it creates an organization with this account as the management account). Settings: note the **AWS access portal URL** (`https://d-xxxxxxxxxx.awsapps.com/start` or similar).
3. **Your user:** Users, Add user: username `shreyas`, your email. Accept the email invitation, set a password, register MFA.
4. **Permission set:** Permission sets, Create, Predefined, `AdministratorAccess`; session duration 8 hours.
5. **Assign:** AWS accounts, select the account, Assign users or groups: `shreyas` with `AdministratorAccess`.
6. **Laptop:** `aws --version` (must be `aws-cli/2.x`; otherwise `brew install awscli`). Then `aws configure sso` with: SSO session name `kohra`; SSO start URL = the portal URL; SSO region `ap-south-1`; registration scopes: press Enter for the default; approve in the browser; pick the account and `AdministratorAccess`; default client region `ap-south-1`; output format `json`; profile name `kohra`.
7. **Verify:** `aws sts get-caller-identity --profile kohra`. Expected: JSON with `"Account": "<12 digits>"` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`. That `Account` value is the `<ACCOUNT_ID>` used below.

Daily use: when credentials expire (after the session duration), run `aws sso login --profile kohra`.

Cost: Identity Center and Organizations are free. Teardown: delete the assignment, permission set and user in Identity Center.

---

## S-01 Repo and CI: bootstrap, CI stack, GitHub variable

Covers BP 3 steps 4 to 6 and TD 15.1 (CI stack), TD 15.3, TD 15.4.

### 0. Sign in

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
```

Expected: JSON with your `Account` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`.

### 1. Bootstrap CDK (once per account and region)

```sh
pnpm --filter @kohra/infra exec cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1 \
  --profile kohra -c stage=dev --tags project=kohra --tags stage=shared
```

Expected output ends with: `✅  Environment aws://<ACCOUNT_ID>/ap-south-1 bootstrapped.`

Verify:

```sh
aws cloudformation describe-stacks --stack-name CDKToolkit \
  --profile kohra --region ap-south-1 --query 'Stacks[0].StackStatus' --output text
```

Expected: `CREATE_COMPLETE` (or `UPDATE_COMPLETE`).

While here (BP 3 step 4), check the IoT endpoint is the ATS one; the value goes into `stages/dev.json` later (S-03/S-04), not now:

```sh
aws iot describe-endpoint --endpoint-type iot:Data-ATS --profile kohra --region ap-south-1
```

Expected: `{"endpointAddress": "<prefix>-ats.iot.ap-south-1.amazonaws.com"}`.

Cost: the bootstrap stack creates an S3 staging bucket, an empty ECR repository, an SSM parameter and IAM roles. Monthly: under US$0.01 (a few MB of templates and assets in S3; empty ECR and IAM are free). Hackathon (3 days): about US$0.00.

### 2. Deploy the CI stack (`KohraCi`)

```sh
pnpm --filter @kohra/infra exec cdk deploy Ci -c stage=dev --profile kohra
```

CDK shows the IAM changes (an OIDC provider for `token.actions.githubusercontent.com` and the role `kohra-github-deploy`) and asks `Do you wish to deploy these changes (y/n)?`. Check that the role's `sub` condition uses GitHub's ID-based form, for example `repo:shreyasbs31@*/winter-hacks@*:*` (tokens look like `repo:owner@ownerId/repo@repoId:ref:refs/heads/main`, not `repo:owner/repo:...`), then answer `y`.

Expected output ends with:

```
 ✅  Ci (KohraCi)
Outputs:
Ci.DeployRoleArn = arn:aws:iam::<ACCOUNT_ID>:role/kohra-github-deploy
```

If it fails with `Provider with url https://token.actions.githubusercontent.com already exists`, the account already has a GitHub OIDC provider. Stop and tell the agent; the stack must then import the existing provider instead of creating one.

Verify:

```sh
aws iam get-role --role-name kohra-github-deploy --profile kohra \
  --query 'Role.AssumeRolePolicyDocument.Statement[0].Condition' --output json
aws iam list-role-policies --role-name kohra-github-deploy --profile kohra
```

Expected: the condition holds exactly `"token.actions.githubusercontent.com:aud": "sts.amazonaws.com"` and `"token.actions.githubusercontent.com:sub": "repo:shreyasbs31/winter-hacks:ref:refs/heads/main"`; one inline policy whose only action is `sts:AssumeRole` on `cdk-hnb659fds-*` roles.

Cost: IAM roles and OIDC providers are free. Monthly US$0.00; hackathon US$0.00.

The stack is account-level (one GitHub OIDC provider per account), tagged `project=kohra`, `stage=shared`. `deploy-dev` and `deploy-demo` re-deploy it unchanged with `--all`.

### 3. Give GitHub the role ARN (a repository variable, not a secret)

```sh
gh variable set KOHRA_DEPLOY_ROLE_ARN --repo shreyasbs31/winter-hacks \
  --body "arn:aws:iam::<ACCOUNT_ID>:role/kohra-github-deploy"
gh variable list --repo shreyasbs31/winter-hacks
```

Expected: `KOHRA_DEPLOY_ROLE_ARN` listed. Use a repository variable, not a GitHub environment: an environment changes the OIDC subject to `repo:...:environment:<name>` and the role would refuse it. Until this variable exists, the deploy workflows skip their deploy job, so merges before this step stay green.

### 4. First automatic deploy

Merge the S-01 pull request to `main`. In GitHub Actions, `deploy-dev` runs `cdk deploy --all -c stage=dev`; with only the CI stack in the app it reports `KohraCi (no changes)`.

Verify: the `deploy-dev` run is green and its log shows `Assuming role arn:aws:iam::<ACCOUNT_ID>:role/kohra-github-deploy`.

### Teardown (after the hackathon, once every other KOHRA stack is destroyed)

```sh
gh variable delete KOHRA_DEPLOY_ROLE_ARN --repo shreyasbs31/winter-hacks
pnpm --filter @kohra/infra exec cdk destroy Ci -c stage=dev --profile kohra
# Bootstrap last; its staging bucket is retained by design and must be emptied first
aws s3 rb s3://cdk-hnb659fds-assets-<ACCOUNT_ID>-ap-south-1 --force --profile kohra --region ap-south-1
aws cloudformation delete-stack --stack-name CDKToolkit --profile kohra --region ap-south-1
```

### Values to paste back to the agent

- Whether `cdk bootstrap` and `cdk deploy Ci` succeeded (paste the last lines if not).
- The IoT ATS endpoint host (public; goes into `stages/dev.json` in S-03/S-04).
- Not needed: the role ARN and account ID stay out of the repo (the ARN lives only in the GitHub variable).

---

## Muhir: Identity Center, GitHub, sandbox (BP 3 step 2)

**Muhir-facing guide:** share [MUHIR_ONBOARDING.md](./MUHIR_ONBOARDING.md) with him directly (no Shreyas steps in that file).

**Safety model:** **`KohraDeveloper`** = **PowerUserAccess** + boundary [`kohra-developer-permission-boundary.json`](./kohra-developer-permission-boundary.json) + inline CDK/IoT/Logs. Any-stage CDK deploy; not admin, not **`kohra-github-deploy`**. PR + one approval on **`main`**.

### Shreyas console checklist (in order)

1. **IAM** → Policies → create **`KohraDeveloperBoundary`** from `kohra-developer-permission-boundary.json`.
2. **Identity Center** → Permission sets → **`KohraDeveloper`**: attach **PowerUserAccess**, boundary **KohraDeveloperBoundary**, session 8 h.
3. **Inline policy on that permission set** (`KohraDeveloperInline`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CdkBootstrapDeploy",
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": "arn:aws:iam::<ACCOUNT_ID>:role/cdk-hnb659fds-*"
    },
    {
      "Sid": "IotMqttTestClient",
      "Effect": "Allow",
      "Action": ["iot:Connect", "iot:Subscribe", "iot:Receive", "iot:Publish"],
      "Resource": "*"
    },
    {
      "Sid": "LogsInsights",
      "Effect": "Allow",
      "Action": ["logs:StartQuery", "logs:GetQueryResults"],
      "Resource": "*"
    }
  ]
}
```

4. **Users** → **`muhir`** + email (invitation sent).
5. **After user exists — assign (do not skip):** **AWS accounts** → account `<ACCOUNT_ID>` → **Assign users** → **`muhir`** → permission set **`KohraDeveloper`** → **Submit** → wait **Provisioned**.
6. **Identity Center** → **Settings** → copy **access portal URL** for Muhir.
7. **GitHub:** `gh api -X PUT repos/shreyasbs31/winter-hacks/collaborators/MUHIR_GITHUB_USERNAME -f permission=push`
8. **Branches:** protect **`main`** (PR required, 1 approval, no force-push).
9. Send Muhir: portal URL, GitHub invite, file **MUHIR_ONBOARDING.md** (or PDF/export).

### Verify

- Users → `muhir` → assignments show **KohraDeveloper** only.
- (Optional) Muhir confirms `aws sts get-caller-identity --profile kohra` after his laptop setup.

### After code has `Ci` termination protection

Local deploy (session must be fresh):

```sh
aws sso login --profile kohra
export AWS_PROFILE=kohra
pnpm --filter @kohra/infra exec cdk deploy Ci -c stage=dev --profile kohra
```

CloudFormation stack **KohraCi** → **Termination protection: On**. If CDK still cannot resolve the account, also run `export CDK_DEFAULT_ACCOUNT=$(aws sts get-caller-identity --profile kohra --query Account --output text)` before deploy.
