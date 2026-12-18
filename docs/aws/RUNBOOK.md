# KOHRA AWS runbook

Every AWS step for KOHRA, in the order Shreyas runs them. The agent writes these steps and never runs them. Everything KOHRA runs in **Asia Pacific (Mumbai), `ap-south-1`**: the stage schema accepts no other region, and in the AWS console check the region menu (top right) says Mumbai before any step, because the console remembers the last region you used. All commands use profile `kohra` and region `ap-south-1`; run them from the repo root on Node 22 unless a step says otherwise. CDK commands use the repo's own CDK (`pnpm --filter @kohra/infra exec cdk ...`), so a global `aws-cdk` is not needed.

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

---

## S-03 Identity and access

Creates the per-stage stack `Kohra-<stage>-Identity` (construct id `Identity`): Cognito user pool, identity pool, the driver, responder and admin roles, IoT policies `kohra-console-<stage>` and `kohra-admin-<stage>`, and on dev (and demo) the simulator role. TD 15.1, TD 16.2, TD 16.3. This stack does not create the IoT endpoint. Copy that from the command in S-01 step 1 (`aws iot describe-endpoint`).

A browser that connects and publishes is the AWS mode of `@kohra/iot-client` (S-05). This section cannot check that. It checks that the pools exist and that the driver role matches TD 16.2.

### 0. Sign in

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
```

Expected: JSON with your `Account` and an `Arn` containing `AWSReservedSSO_AdministratorAccess`.

### 1. Deploy `Identity` on dev

From the repo root, on Node 22. Do this before you merge: merging to `main` also deploys the stack, because `deploy-dev` runs `cdk deploy --all`. The workflow does not edit `stages/dev.json`. Deploying locally first is how you read the IAM prompt.

```sh
pnpm --filter @kohra/infra exec cdk deploy Identity -c stage=dev --profile kohra
```

CDK prints an IAM change summary and asks `Do you wish to deploy these changes (y/n)?`. Before you answer `y`, the summary should list these roles and nothing that grants a driver publish on `hz` or subscribe on `ops`:

- `kohra-driver-dev`: `iot:Connect` only on `client/${cognito-identity.amazonaws.com:sub}`; `iot:Publish` only on `topic/kohra/v1/dev/evt/*`, `topic/$aws/rules/kohra_evt_state_dev` and `topic/$aws/rules/kohra_ack_dev`; `iot:Subscribe` and `iot:Receive` only on `kohra/v1/dev/hz/*` and `kohra/v1/dev/state/*`.
- `kohra-responder-dev`: connect as its own identity; publish only `$aws/rules/kohra_revt_dev`; subscribe and receive `hz/*`, `state/*`, `ops/*` and `sim/*`.
- `kohra-admin-dev`: the responder rights, plus publish on `kohra/v1/dev/simctl`.
- `kohra-simulator-dev`: connect as `client/sim-*`; publish `evt/*`, the state rule, the ack rule and `sim/*`; subscribe and receive `hz/*`, `state/*` and `simctl`. No `ops`.

Also created, not IAM roles: user pool `kohra-users-dev` (groups `responders` and `admins`, self-sign-up off), app client `kohra-console-dev` (no secret), identity pool `kohra-identities-dev`, IoT policies `kohra-console-dev` and `kohra-admin-dev`. No IAM users and no access keys.

Answer `y` only if that matches. If a statement publishes `hz`, `state` or `ops` for the driver, answer `n` and tell the agent.

Expected output ends with:

```
 ✅  Identity (Kohra-dev-Identity)

Outputs:
Identity.IdentityPoolId = ap-south-1:<guid>
Identity.UserPoolId = ap-south-1_<id>
Identity.UserPoolClientId = <client id>
Identity.ConsoleIotPolicyName = kohra-console-dev
Identity.AdminIotPolicyName = kohra-admin-dev
```

### 2. Verify

```sh
aws cognito-identity describe-identity-pool --identity-pool-id <IdentityPoolId> \
  --profile kohra --region ap-south-1 --query 'AllowUnauthenticatedIdentities' --output text
aws cognito-idp describe-user-pool --user-pool-id <UserPoolId> \
  --profile kohra --region ap-south-1 \
  --query 'UserPool.{Name:Name,AdminOnly:AdminCreateUserConfig.AllowAdminCreateUserOnly}' --output json
aws cognito-idp list-groups --user-pool-id <UserPoolId> \
  --profile kohra --region ap-south-1 --query 'Groups[].GroupName' --output text
POLICY=$(aws iam list-role-policies --role-name kohra-driver-dev --profile kohra --query 'PolicyNames[0]' --output text)
aws iam get-role-policy --role-name kohra-driver-dev --policy-name "$POLICY" --profile kohra --region ap-south-1
aws iot get-policy --policy-name kohra-console-dev --profile kohra --region ap-south-1 --query 'policyDocument' --output text
aws iam get-role --role-name kohra-simulator-dev --profile kohra --region ap-south-1 --query 'Role.RoleName' --output text
```

Expected:

- Identity pool: `True`.
- User pool name `kohra-users-dev`, `AdminOnly` true.
- Groups `admins` and `responders`.
- Driver policy: one `iot:Connect` resource ending in `client/${cognito-identity.amazonaws.com:sub}`; three `iot:Publish` resources (the `evt/*` topic and the two `$aws/rules/...` topics); no `hz` in a publish resource; no `ops` in a subscribe resource.
- IoT policy `kohra-console-dev` exists. `kohra-admin-dev` is the same plus `simctl` (check it the same way with `--policy-name kohra-admin-dev`).
- `kohra-simulator-dev` exists.

### 3. Paste public ids into `stages/dev.json`

Replace the three nulls. Leave every other key as it is. Do not add the IoT policy names: the stage schema rejects unknown keys. Those names are `kohra-console-dev` and `kohra-admin-dev`; Muhir's iot-attach uses them as written.

```sh
aws iot describe-endpoint --endpoint-type iot:Data-ATS --profile kohra --region ap-south-1
```

| JSON key | Output |
| --- | --- |
| `identityPoolId` | `Identity.IdentityPoolId` |
| `userPoolId` | `Identity.UserPoolId` |
| `userPoolClientId` | `Identity.UserPoolClientId` |
| `iotEndpoint` | `endpointAddress` from describe-endpoint (the host only, no `https://`) |

Commit that file yourself when you want it on `main`. Until `userPoolId` is filled in, `create-responder` refuses to run.

### 4. Create one admin and check the group

Use a real inbox. The tool never prints the password. Cognito emails a temporary one. The word `run` is required: pnpm treats a bare `create` as `pnpm create`, which scaffolds an unrelated package and never calls Cognito.

```sh
AWS_PROFILE=kohra pnpm --filter @kohra/create-responder run create -- dev <email> admins
aws cognito-idp admin-list-groups-for-user --user-pool-id <UserPoolId> --username <email> \
  --profile kohra --region ap-south-1 --query 'Groups[].GroupName' --output text
```

Expected: the command prints `Created <email> in admins on dev. Cognito emailed a temporary password.` The query prints `admins`. A group other than `responders` or `admins` fails before any AWS call.

For a responder, the same command with `responders` as the last argument.

### Cost

Cognito identity pools, IAM roles and IoT policies have no charge. The user pool is the Lite plan; a handful of responder accounts sits inside the Lite free tier. Monthly: US$0. Hackathon: US$0. Confirm the current Lite free tier on the Cognito pricing page if you need a figure you can quote; this line is not a Pricing API quote. Mumbai prices can differ from US East, and US$0 does not depend on that.

### Teardown (dev)

This deletes the dev user pool, including every account `create-responder` made. Demo is different: the user pool and the identity pool are retained, and `cdk destroy` leaves them in the account. Delete those two in the Cognito console if you want them gone.

```sh
pnpm --filter @kohra/infra exec cdk destroy Identity -c stage=dev --profile kohra
```

### Values to paste back to the agent

- Whether `cdk deploy Identity` succeeded (last lines if not).
- The four values you put in `stages/dev.json` (`identityPoolId`, `userPoolId`, `userPoolClientId`, `iotEndpoint`). They are public ids.
- Whether `create-responder` created the user and `admin-list-groups-for-user` showed `admins`.
- Not needed: the temporary password. Do not paste it.

---

## S-04 Messaging

Creates the per-stage stack `Kohra-<stage>-Messaging` (construct id `Messaging`): the Kinesis stream `kohra-events-<stage>` and the five IoT rules of TD 5, each with its own role. TD 4 (S1), TD 5, TD 15.1, TD 16.3, decided Q4 and Q44. Every name carries the stage (TD 15.2). The TD 5 tables show them without it. `<suffix>` is the stage with `-` written as `_` (`dev` stays `dev`, `sbx-muhir` becomes `sbx_muhir`).

| Rule | Reads | Adds | Actions |
| --- | --- | --- | --- |
| `kohra_evt_fast_<suffix>` | `kohra/v1/<stage>/evt/+` | `sts` | Republish to `kohra/v1/<stage>/hz/${topic(5)}`, QoS 1 |
| `kohra_evt_stream_<suffix>` | `kohra/v1/<stage>/evt/+` | `did` = `clientid()`, `sts` | Kinesis, partition key `${home}` |
| `kohra_evt_state_<suffix>` | `$aws/rules/kohra_evt_state_<suffix>` | `did`, `sts` | Kinesis, partition key `${home}` |
| `kohra_ack_<suffix>` | `$aws/rules/kohra_ack_<suffix>` | `did`, `sts` | Kinesis, partition key `${home}` |
| `kohra_revt_<suffix>` | `$aws/rules/kohra_revt_<suffix>` | `sts` only | Republish to `kohra/v1/<stage>/hz/${gh5}`, QoS 1; Kinesis, partition key `${home}` |

There is no Lambda, no consumer and no queue (those come with S-07), no rule error action and no CloudWatch Logs action (Q17). Choices the TD leaves open are OPEN_QUESTIONS Q47.

Smoke test: there is deliberately no `tools/smoke/package.json`. `deploy-dev` runs `pnpm --filter @kohra/smoke run smoke` whenever that file exists, but the GitHub deploy role cannot publish or subscribe, and `@kohra/iot-client` has no AWS mode until S-05, so a smoke package would fail the next merge's deploy after a successful `cdk deploy`. The live check below is manual, in the IoT console.

Placeholders in this section are in angle brackets. In zsh a raw `<` is a redirect, so type the real value (for example `dev`) in place of the whole placeholder.

### 0. Sign in

```sh
aws sso login --profile kohra
aws sts get-caller-identity --profile kohra --region ap-south-1
```

### 1. Deploy `Messaging` on dev

From the repo root, on Node 22, before you merge (merging runs `deploy-dev`, which is `cdk deploy --all`, so local first is how you read the IAM prompt).

```sh
pnpm --filter @kohra/infra exec cdk deploy Messaging -c stage=dev --profile kohra
```

CDK prints an IAM change summary and asks `Do you wish to deploy these changes (y/n)?`. Answer `y` only if it lists exactly these five roles, each trusting `iot.amazonaws.com`, and nothing else:

- `kohra-rule-fast-dev`: `iot:Publish` on `arn:aws:iot:ap-south-1:<ACCOUNT_ID>:topic/kohra/v1/dev/hz/*` only.
- `kohra-rule-stream-dev`, `kohra-rule-state-dev`, `kohra-rule-ack-dev`: `kinesis:ListShards`, `kinesis:PutRecord`, `kinesis:PutRecords` on the `kohra-events-dev` stream ARN only.
- `kohra-rule-revt-dev`: the same three Kinesis actions on `kohra-events-dev`, plus `iot:Publish` on `topic/kohra/v1/dev/hz/*`.

No new IAM users, no access keys, no KMS key, no `iot:Subscribe`, no `iot:RetainPublish`, no publish on `evt`, `state`, `ops` or `simctl`, and no change to `kohra-driver-dev` or any Identity role. If anything else appears, answer `n` and tell the agent.

Expected output ends with:

```
 ✅  Messaging (Kohra-dev-Messaging)

Outputs:
Messaging.StreamArn = arn:aws:kinesis:ap-south-1:<ACCOUNT_ID>:stream/kohra-events-dev
Messaging.StreamName = kohra-events-dev
```

These outputs are not stage-file keys. Do not paste them into `stages/dev.json`.

### 2. Verify

```sh
aws kinesis describe-stream-summary --stream-name kohra-events-dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_evt_fast_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_evt_stream_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_evt_state_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_ack_dev --profile kohra --region ap-south-1
aws iot get-topic-rule --rule-name kohra_revt_dev --profile kohra --region ap-south-1
```

Expected:

- Stream: `StreamStatus` `ACTIVE`, `StreamModeDetails.StreamMode` `PROVISIONED`, `OpenShardCount` 2, `RetentionPeriodHours` 24, `EncryptionType` `KMS` with `KeyId` `alias/aws/kinesis`, `ConsumerCount` 0.
- Every rule: `awsIotSqlVersion` `2016-03-23`, `ruleDisabled` false, no `errorAction`.
- `kohra_evt_fast_dev`: `sql` is `SELECT *, timestamp() as sts FROM 'kohra/v1/dev/evt/+'`; one `republish` action to `kohra/v1/dev/hz/${topic(5)}` with `qos` 1; no `kinesis` action.
- `kohra_evt_stream_dev`: `SELECT *, clientid() as did, timestamp() as sts FROM 'kohra/v1/dev/evt/+'`; one `kinesis` action, `streamName` `kohra-events-dev`, `partitionKey` `${home}`.
- `kohra_evt_state_dev` and `kohra_ack_dev`: the same SELECT, FROM `'$aws/rules/kohra_evt_state_dev'` and `'$aws/rules/kohra_ack_dev'`; one `kinesis` action each.
- `kohra_revt_dev`: `SELECT *, timestamp() as sts FROM '$aws/rules/kohra_revt_dev'` (no `clientid`); a `republish` to `kohra/v1/dev/hz/${gh5}` with `qos` 1 and a `kinesis` action with `partitionKey` `${home}`.

### 3. Live check (manual, IoT console)

Until S-05 no phone can connect to dev, so nothing listens on these tiles except you. The tile is `ttnfv` from the TD 5 example. The fixed smoke tile of Q25 is not chosen yet.

1. AWS IoT console with the region menu on **Asia Pacific (Mumbai) ap-south-1** (the MQTT test client connects to the selected region's broker; in any other region you see nothing), **MQTT test client**, **Subscribe to a topic**: `kohra/v1/dev/hz/#`.
2. **Publish to a topic** `kohra/v1/dev/evt/ttnfv` with this payload (the TD 5 STOPPED example with `flags.sim` true):

```json
{"v":1,"hz":"01JFX7Q8M3K2W9V4T6R1Y5Z0AB","seq":1,"ref":null,"home":"ttnfv","type":"STOPPED","t":1766030400123,"gh5":"ttnfv","pos":{"lat":28.07121,"lon":77.03452,"acc":6.5},"spd":0.4,"spdBefore":22.1,"hdg":184.0,"road":{"way":123456789,"dir":1,"cls":"motorway","layer":0,"s":1534.2,"name":"Delhi-Mumbai Expressway"},"prof":"HEAVY","decel":4.2,"flags":{"noMotion":false,"noMount":false,"gradual":false,"fog":true,"sim":true,"test":false},"app":"1.1.0"}
```

   Expected within 3 s: one message on `kohra/v1/dev/hz/ttnfv`, the same payload plus `sts`, and no `did`.

3. **Publish to a topic** `$aws/rules/kohra_revt_dev` with this TEAM_ON (the contracts test sample):

```json
{"v":1,"id":"01JFX9A1B2C3D4E5F6G7H8J9K0","type":"TEAM_ON","t":1766030400123,"gh5":"ttnfv","home":"ttnfv","pos":{"lat":28.07,"lon":77.03},"road":{"way":123456789,"dir":1,"cls":"motorway","layer":0,"s":1500,"name":null},"note":"Ambulance on site","until":1766037600123}
```

   Expected: one message on `kohra/v1/dev/hz/ttnfv`, the payload plus `sts`, and no `did`.

4. Both records in the stream. Run in a terminal (the record sits on whichever shard `ttnfv` hashes to; if a shard prints nothing on the first try, run the loop again):

```sh
for s in shardId-000000000000 shardId-000000000001; do
  IT=$(aws kinesis get-shard-iterator --stream-name kohra-events-dev --shard-id $s \
    --shard-iterator-type TRIM_HORIZON --profile kohra --region ap-south-1 \
    --query ShardIterator --output text)
  for d in $(aws kinesis get-records --shard-iterator "$IT" --profile kohra --region ap-south-1 \
    --query 'Records[].Data' --output text); do echo "$d" | base64 -d; echo; done
done
```

   Expected: the STOPPED with `sts` and a `did` (the MQTT test client's client id), and the TEAM_ON with `sts` and no `did`.

### Cost

TD 19.2 figure, not a Pricing API quote: 2 provisioned shards at about US$0.015 per shard-hour, about US$2.90 for 96 hours (about US$22 for a full month if left running). TD 19.1 marks the Kinesis price as approximate for ap-south-1. IoT rules and republishes for a handful of test messages sit in the free tier.

### Teardown (dev)

```sh
pnpm --filter @kohra/infra exec cdk destroy Messaging -c stage=dev --profile kohra
```

This deletes the stream (with any records in it), the five rules and their roles, on every stage including demo. It does not touch the Identity stack or the user pool.

### Values to paste back to the agent

- Whether `cdk deploy Messaging` succeeded (last lines if not), and whether the IAM summary matched.
- Whether the stream summary and the five rules matched step 2.
- Whether steps 3 and 4 of the live check showed what was expected (paste the `hz` messages; they hold no device id).
